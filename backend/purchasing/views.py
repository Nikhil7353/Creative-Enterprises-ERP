from decimal import Decimal
from django.db import transaction
from django.utils import timezone
from rest_framework import status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response

from core.models import ROLE_OWNER, ROLE_PURCHASE, ROLE_STORES, get_effective_today
from core.permissions import RoleRequiredPermission, user_has_any_role
from core.services import check_idempotency, log_audit, save_idempotency
from inventory.models import MaterialAlert, StockMovement
from inventory.services import allocate_stock_to_order, post_stock_movement
from masters.models import Item, StoreLocation, Vendor
from projects.models import Project
from sales.models import SalesOrder
from .models import GoodsReceipt, GoodsReceiptLine, PurchaseOrder, PurchaseOrderLine, PurchaseRequest
from .serializers import GoodsReceiptSerializer, PurchaseOrderSerializer, PurchaseRequestSerializer


def _next_pr_number() -> str:
    year = get_effective_today().year
    prefix = f"PR-{year}-"
    idx = PurchaseRequest.objects.filter(pr_number__startswith=prefix).count() + 1
    while PurchaseRequest.objects.filter(pr_number=f"{prefix}{idx:03d}").exists():
        idx += 1
    return f"{prefix}{idx:03d}"


def _next_po_number() -> str:
    year = get_effective_today().year
    prefix = f"PO-{year}-"
    idx = PurchaseOrder.objects.filter(po_number__startswith=prefix).count() + 1
    while PurchaseOrder.objects.filter(po_number=f"{prefix}{idx:03d}").exists():
        idx += 1
    return f"{prefix}{idx:03d}"


def _next_grn_number() -> str:
    year = get_effective_today().year
    prefix = f"GRN-{year}-"
    idx = GoodsReceipt.objects.filter(grn_number__startswith=prefix).count() + 1
    while GoodsReceipt.objects.filter(grn_number=f"{prefix}{idx:03d}").exists():
        idx += 1
    return f"{prefix}{idx:03d}"


class PurchaseRequestViewSet(viewsets.ModelViewSet):
    queryset = PurchaseRequest.objects.select_related(
        "item", "unit", "project", "sales_order", "preferred_vendor", "requested_by", "approved_by"
    ).all()
    serializer_class = PurchaseRequestSerializer
    permission_classes = [RoleRequiredPermission]
    allowed_roles = [ROLE_OWNER, ROLE_PURCHASE]
    action_roles = {"approve": [ROLE_OWNER, ROLE_PURCHASE]}
    filterset_fields = ["status", "item", "project", "sales_order"]
    search_fields = ["pr_number", "item__code", "item__name", "project__project_code", "project__title", "sales_order__order_number"]

    def create(self, request, *args, **kwargs):
        alert_id = request.data.get("alert_id")
        if alert_id:
            alert = MaterialAlert.objects.select_related("item", "sales_order", "sales_order__project", "item__preferred_vendor").filter(pk=alert_id).first()
            if not alert:
                raise ValidationError({"alert_id": "Material alert not found."})
            item = alert.item
            qty = Decimal(str(request.data.get("requested_qty") or alert.quantity_needed))
            so = alert.sales_order
            prj = so.project if so else None
            vendor = Vendor.objects.filter(pk=request.data.get("preferred_vendor")).first() or item.preferred_vendor
            reason = request.data.get("reason") or alert.next_action
        else:
            item = Item.objects.select_related("unit", "preferred_vendor").filter(pk=request.data.get("item")).first()
            if not item:
                raise ValidationError({"item": "Item not found."})
            qty = Decimal(str(request.data.get("requested_qty") or "0"))
            so = SalesOrder.objects.select_related("project").filter(pk=request.data.get("sales_order")).first() if request.data.get("sales_order") else None
            prj = Project.objects.filter(pk=request.data.get("project")).first() if request.data.get("project") else (so.project if so else None)
            vendor = Vendor.objects.filter(pk=request.data.get("preferred_vendor")).first() or item.preferred_vendor
            reason = request.data.get("reason", "")
            alert = None

        if qty <= 0:
            raise ValidationError({"requested_qty": "Requested quantity must be greater than zero."})

        pr = PurchaseRequest.objects.create(
            pr_number=_next_pr_number(),
            item=item,
            unit=item.unit,
            requested_qty=qty,
            project=prj,
            sales_order=so,
            source_alert=alert,
            preferred_vendor=vendor,
            needed_by_date=request.data.get("needed_by_date") or None,
            reason=reason,
            requested_by=request.user,
        )
        log_audit(
            actor=request.user,
            module="purchasing",
            entity_type="PurchaseRequest",
            entity_id=pr.id,
            entity_label=pr.pr_number,
            action="CREATE_PURCHASE_REQUEST",
            new_state=pr.status,
            project_id=prj.id if prj else None,
            sales_order_id=so.id if so else None,
            details={"item": item.code, "qty": str(qty)},
        )
        return Response(PurchaseRequestSerializer(pr).data, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=["post"])
    def approve(self, request, pk=None):
        pr = self.get_object()
        if pr.status != PurchaseRequest.STATUS_DRAFT:
            raise ValidationError({"detail": f"Cannot approve PR in {pr.status} state."})
        pr.status = PurchaseRequest.STATUS_APPROVED
        pr.approved_by = request.user
        pr.approved_at = timezone.now()
        pr.save()
        log_audit(
            actor=request.user,
            module="purchasing",
            entity_type="PurchaseRequest",
            entity_id=pr.id,
            entity_label=pr.pr_number,
            action="APPROVE_PURCHASE_REQUEST",
            previous_state=PurchaseRequest.STATUS_DRAFT,
            new_state=PurchaseRequest.STATUS_APPROVED,
            sales_order_id=pr.sales_order_id,
        )
        return Response(PurchaseRequestSerializer(pr).data)

    @action(detail=True, methods=["post"])
    def convert_to_po(self, request, pk=None):
        with transaction.atomic():
            pr = PurchaseRequest.objects.select_for_update(of=("self",)).select_related("item", "preferred_vendor", "project", "sales_order", "sales_order__project").get(pk=pk)
            if pr.status != PurchaseRequest.STATUS_APPROVED:
                raise ValidationError({"detail": "Purchase Request must be Approved before converting to a PO."})
            vendor = Vendor.objects.filter(pk=request.data.get("vendor")).first() or pr.preferred_vendor
            if not vendor:
                raise ValidationError({"vendor": "Select a vendor for the Purchase Order."})
            prj = Project.objects.filter(pk=request.data.get("project")).first() if request.data.get("project") else (pr.project or (pr.sales_order.project if pr.sales_order else None))
            promised_date = request.data.get("promised_date") or pr.needed_by_date
            unit_price = Decimal(str(request.data.get("unit_price_inr") or pr.item.standard_cost_inr))

            po = PurchaseOrder.objects.create(
                po_number=_next_po_number(),
                vendor=vendor,
                project=prj,
                source_pr=pr,
                promised_date=promised_date,
                status=PurchaseOrder.STATUS_ISSUED,
                notes=request.data.get("notes", pr.reason),
                created_by=request.user,
            )
            PurchaseOrderLine.objects.create(
                purchase_order=po,
                item=pr.item,
                unit=pr.unit,
                ordered_qty=pr.requested_qty,
                unit_price_inr=unit_price,
                sales_order=pr.sales_order,
            )
            pr.status = PurchaseRequest.STATUS_CONVERTED
            pr.save()
            log_audit(
                actor=request.user,
                module="purchasing",
                entity_type="PurchaseOrder",
                entity_id=po.id,
                entity_label=po.po_number,
                action="CONVERT_PR_TO_PO",
                previous_state=pr.pr_number,
                new_state=po.status,
                project_id=prj.id if prj else None,
                sales_order_id=pr.sales_order_id,
            )
        return Response(PurchaseOrderSerializer(po).data, status=status.HTTP_201_CREATED)


class PurchaseOrderViewSet(viewsets.ModelViewSet):
    queryset = PurchaseOrder.objects.select_related("vendor", "project", "source_pr").prefetch_related(
        "lines__item", "lines__unit", "lines__sales_order", "receipts__lines__item"
    ).all()
    serializer_class = PurchaseOrderSerializer
    permission_classes = [RoleRequiredPermission]
    allowed_roles = [ROLE_OWNER, ROLE_PURCHASE]
    action_roles = {"receive_goods": [ROLE_OWNER, ROLE_PURCHASE, ROLE_STORES]}
    filterset_fields = ["status", "vendor", "project"]
    search_fields = ["po_number", "vendor__name", "vendor__code", "project__project_code", "project__title"]

    def create(self, request, *args, **kwargs):
        vendor = Vendor.objects.filter(pk=request.data.get("vendor")).first()
        if not vendor:
            raise ValidationError({"vendor": "Vendor is required."})
        lines = request.data.get("lines") or []
        if not lines:
            raise ValidationError({"lines": "Add at least one line item to the Purchase Order."})

        explicit_prj = Project.objects.filter(pk=request.data.get("project")).first() if request.data.get("project") else None

        with transaction.atomic():
            derived_prj = explicit_prj
            line_records = []
            for ld in lines:
                item = Item.objects.select_related("unit").filter(pk=ld.get("item")).first()
                if not item:
                    raise ValidationError({"lines": "Line item not found."})
                qty = Decimal(str(ld.get("ordered_qty", "0")))
                if qty <= 0:
                    raise ValidationError({"lines": "Ordered quantity must be greater than zero."})
                so = SalesOrder.objects.select_related("project").filter(pk=ld.get("sales_order")).first() if ld.get("sales_order") else None
                if not derived_prj and so:
                    derived_prj = so.project
                line_records.append((item, qty, Decimal(str(ld.get("unit_price_inr") or item.standard_cost_inr)), so))

            po = PurchaseOrder.objects.create(
                po_number=_next_po_number(),
                vendor=vendor,
                project=derived_prj,
                promised_date=request.data.get("promised_date") or None,
                status=PurchaseOrder.STATUS_ISSUED,
                notes=request.data.get("notes", ""),
                created_by=request.user,
            )
            for item, qty, price, so in line_records:
                PurchaseOrderLine.objects.create(
                    purchase_order=po,
                    item=item,
                    unit=item.unit,
                    ordered_qty=qty,
                    unit_price_inr=price,
                    sales_order=so,
                )
            log_audit(
                actor=request.user,
                module="purchasing",
                entity_type="PurchaseOrder",
                entity_id=po.id,
                entity_label=po.po_number,
                action="CREATE_PURCHASE_ORDER",
                new_state=po.status,
                project_id=derived_prj.id if derived_prj else None,
            )
        return Response(PurchaseOrderSerializer(po).data, status=status.HTTP_201_CREATED)

    def perform_update(self, serializer):
        with transaction.atomic():
            old_prj_id = serializer.instance.project_id
            po = serializer.save()
            log_audit(
                actor=self.request.user,
                module="purchasing",
                entity_type="PurchaseOrder",
                entity_id=po.id,
                entity_label=po.po_number,
                action="UPDATE_PURCHASE_ORDER",
                previous_state=str(old_prj_id or ""),
                new_state=str(po.project_id or ""),
                project_id=po.project_id,
            )

    @action(detail=True, methods=["post"])
    def receive_goods(self, request, pk=None):
        if not user_has_any_role(request.user, [ROLE_OWNER, ROLE_PURCHASE, ROLE_STORES]):
            raise PermissionDenied("Only Stores, Purchasing, or Owner can post goods receipts.")

        idem_key, cached = check_idempotency(request)
        if cached is not None:
            return Response(cached[1], status=cached[0])

        lines_input = request.data.get("lines") or []
        if not lines_input:
            raise ValidationError({"lines": "Provide at least one receipt line."})
        auto_reserve = bool(request.data.get("auto_reserve", False))

        with transaction.atomic():
            po = PurchaseOrder.objects.select_for_update().get(pk=pk)
            if po.status in (PurchaseOrder.STATUS_RECEIVED, PurchaseOrder.STATUS_CANCELLED):
                raise ValidationError({"detail": f"Cannot receive goods against PO in {po.status} state."})

            first_item = po.lines.first().item if po.lines.exists() else None
            loc = StoreLocation.objects.filter(pk=request.data.get("store_location")).first() or (
                first_item.default_location if first_item else StoreLocation.objects.filter(location_type=StoreLocation.TYPE_STORES).first()
            )
            if not loc or loc.location_type != StoreLocation.TYPE_STORES:
                raise ValidationError({"store_location": "Valid Stores location is required for goods receipt."})

            grn = GoodsReceipt.objects.create(
                grn_number=_next_grn_number(),
                purchase_order=po,
                store_location=loc,
                received_by=request.user,
                notes=request.data.get("notes", ""),
            )
            for ld in lines_input:
                po_line = PurchaseOrderLine.objects.select_for_update(of=("self",)).select_related("item", "sales_order").filter(
                    pk=ld.get("po_line"), purchase_order=po
                ).first()
                if not po_line:
                    raise ValidationError({"lines": "PO line not found on this purchase order."})
                accepted_qty = Decimal(str(ld.get("accepted_qty", "0")))
                rejected_qty = Decimal(str(ld.get("rejected_qty", "0")))
                if accepted_qty <= 0 or rejected_qty < 0:
                    raise ValidationError({"lines": "Accepted quantity must be > 0 and rejected quantity >= 0."})
                if accepted_qty > po_line.open_qty:
                    raise ValidationError({
                        "lines": f"Over-receipt blocked for {po_line.item.code}: tried {accepted_qty}, open qty is {po_line.open_qty} {po_line.unit.code}."
                    })

                GoodsReceiptLine.objects.create(
                    goods_receipt=grn,
                    po_line=po_line,
                    item=po_line.item,
                    accepted_qty=accepted_qty,
                    rejected_qty=rejected_qty,
                )
                po_line.received_qty += accepted_qty
                po_line.save()

                post_stock_movement(
                    movement_type=StockMovement.TYPE_RECEIPT,
                    item=po_line.item,
                    quantity=accepted_qty,
                    store_location=loc,
                    sales_order=po_line.sales_order,
                    reference_number=f"{grn.grn_number} / {po.po_number}",
                    reason=f"Goods Receipt from {po.vendor.name}",
                    actor=request.user,
                )
                if auto_reserve and po_line.sales_order_id:
                    allocate_stock_to_order(
                        sales_order=po_line.sales_order,
                        item=po_line.item,
                        quantity=accepted_qty,
                        store_location=loc,
                        actor=request.user,
                    )

            all_lines = list(po.lines.all())
            if all(l.open_qty == 0 for l in all_lines):
                po.status = PurchaseOrder.STATUS_RECEIVED
            else:
                po.status = PurchaseOrder.STATUS_PARTIALLY_RECEIVED
            po.save()

            log_audit(
                actor=request.user,
                module="purchasing",
                entity_type="GoodsReceipt",
                entity_id=grn.id,
                entity_label=grn.grn_number,
                action="RECEIVE_GOODS",
                new_state=po.status,
                project_id=po.project_id,
                details={"po_number": po.po_number, "auto_reserve": auto_reserve},
            )
        data = GoodsReceiptSerializer(grn).data
        save_idempotency(idem_key, request.path, request.user, status.HTTP_201_CREATED, data)
        return Response(data, status=status.HTTP_201_CREATED)


class GoodsReceiptViewSet(viewsets.ReadOnlyModelViewSet):
    queryset = GoodsReceipt.objects.select_related("purchase_order", "store_location", "received_by").prefetch_related("lines__item").all()
    serializer_class = GoodsReceiptSerializer
    permission_classes = [RoleRequiredPermission]
