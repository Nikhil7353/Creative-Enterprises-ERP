from decimal import Decimal
from io import BytesIO

from django.db import transaction
from django.http import FileResponse
from django.utils import timezone
from rest_framework import status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response

from core.models import Notification, ROLE_OWNER, ROLE_PRODUCTION, ROLE_SALES, get_effective_today
from core.permissions import RoleRequiredPermission, get_users_for_role, user_has_any_role
from core.services import log_audit, notify_user
from masters.models import Item, Unit
from projects.models import Project
from design.services import link_order

from .models import BOM, BOMLine, BOMOperation, Quotation, SalesOrder
from .quotation_document import quotation_document
from .quotation_pdf import PdfNotPossible, pdf_file_name, quotation_pdf
from .scoping import orders_for, quotations_for
from .serializers import BOMSerializer, QuotationSerializer, SalesOrderDetailSerializer, SalesOrderListSerializer


def _next_quote_number() -> str:
    year = get_effective_today().year
    prefix = f"QTN-{year}-"
    idx = Quotation.objects.values("quote_number").distinct().count() + 1
    while Quotation.objects.filter(quote_number=f"{prefix}{idx:03d}").exists():
        idx += 1
    return f"{prefix}{idx:03d}"


def _next_order_number() -> str:
    year = get_effective_today().year
    prefix = f"SO-{year}-"
    idx = SalesOrder.objects.filter(order_number__startswith=prefix).count() + 1
    while SalesOrder.objects.filter(order_number=f"{prefix}{idx:03d}").exists():
        idx += 1
    return f"{prefix}{idx:03d}"


def _next_bom_code() -> str:
    idx = BOM.objects.values("bom_code").distinct().count() + 1
    while BOM.objects.filter(bom_code=f"BOM-{idx:03d}").exists():
        idx += 1
    return f"BOM-{idx:03d}"


def _approvers():
    """Everyone who can approve quotations: Owner-role users and active superusers."""
    from django.contrib.auth.models import User

    users = {u.pk: u for u in get_users_for_role(ROLE_OWNER)}
    users.update({u.pk: u for u in User.objects.filter(is_superuser=True, is_active=True)})
    return list(users.values())


class QuotationViewSet(viewsets.ModelViewSet):
    queryset = Quotation.objects.select_related("lead", "project", "customer", "product", "unit", "requirement").all()
    serializer_class = QuotationSerializer
    permission_classes = [RoleRequiredPermission]
    allowed_roles = [ROLE_OWNER, ROLE_SALES]
    action_roles = {
        "approve": [ROLE_OWNER],
        "reject": [ROLE_OWNER],
        "convert_to_order": [ROLE_OWNER, ROLE_SALES],
    }
    filterset_fields = ["project", "customer", "status", "lead"]

    def get_queryset(self):
        return quotations_for(self.request.user, super().get_queryset())
    search_fields = ["quote_number", "title", "customer__name", "project__project_code"]
    REVISION_FIELDS = (
        "title", "quantity", "dimensions", "load_capacity", "finish", "wheel_details", "estimated_material_cost_inr",
        "estimated_labor_cost_inr", "estimated_outside_processing_cost_inr", "selling_price_inr", "promised_delivery_date", "notes",
    )

    def perform_update(self, serializer):
        # Once submitted, a quote is locked: the Owner approves exactly what Sales sent.
        if serializer.instance.status != Quotation.STATUS_DRAFT:
            raise ValidationError({"detail": f"A {serializer.instance.status} quotation cannot be edited. Create a revision instead."})
        serializer.save()

    def perform_destroy(self, instance):
        if instance.status != Quotation.STATUS_DRAFT:
            raise ValidationError({"detail": f"A {instance.status} quotation cannot be deleted."})
        if not user_has_any_role(self.request.user, [ROLE_OWNER]):
            # Sales may only throw away their own drafts that the Owner has never seen.
            if instance.created_by_id != self.request.user.id:
                raise PermissionDenied("Only the person who made this draft can delete it.")
            if instance.submitted_at is not None:
                raise ValidationError({"detail": "This draft was already sent for approval once, so it cannot be deleted. Ask the Owner."})
        label = f"{instance.quote_number} v{instance.version}"
        entity_id, project_id = instance.id, instance.project_id
        with transaction.atomic():
            instance.delete()
            log_audit(
                actor=self.request.user,
                module="sales",
                entity_type="Quotation",
                entity_id=entity_id,
                entity_label=label,
                action="DELETE_QUOTATION",
                previous_state=Quotation.STATUS_DRAFT,
                project_id=project_id,
            )

    def perform_create(self, serializer):
        with transaction.atomic():
            quote = serializer.save(
                quote_number=_next_quote_number(),
                version=1,
                created_by=self.request.user,
                is_demo=False,
            )
            log_audit(
                actor=self.request.user,
                module="sales",
                entity_type="Quotation",
                entity_id=quote.id,
                entity_label=f"{quote.quote_number} v{quote.version}",
                action="CREATE_QUOTATION",
                new_state=quote.status,
                project_id=quote.project_id,
            )

    @action(detail=True, methods=["post"])
    def create_revision(self, request, pk=None):
        orig = self.get_object()
        if orig.status not in (Quotation.STATUS_APPROVED, Quotation.STATUS_ACCEPTED):
            raise ValidationError({"detail": f"Only an Approved or Accepted quotation can be revised (this one is {orig.status})."})
        if getattr(orig, "converted_order", None) is not None:
            raise ValidationError({"detail": f"{orig.quote_number} v{orig.version} is already a Sales Order, so it cannot be revised."})
        # The new values go through the same checks as the quotation form.
        sent = {f: request.data[f] for f in self.REVISION_FIELDS if request.data.get(f) not in (None, "")}
        checked = QuotationSerializer(orig, data=sent, partial=True, context=self.get_serializer_context())
        checked.is_valid(raise_exception=True)
        new = checked.validated_data
        with transaction.atomic():
            latest_ver = Quotation.objects.filter(quote_number=orig.quote_number).order_by("-version").first().version
            if latest_ver != orig.version:
                raise ValidationError({"detail": f"{orig.quote_number} already has a newer version (v{latest_ver}). Revise that one."})
            orig_prev_status = orig.status
            if orig.status not in (Quotation.STATUS_SUPERSEDED, Quotation.STATUS_REJECTED):
                orig.status = Quotation.STATUS_SUPERSEDED
                orig.save()
            rev = Quotation.objects.create(
                quote_number=orig.quote_number,
                version=latest_ver + 1,
                lead=orig.lead,
                project=orig.project,
                requirement=orig.requirement,
                customer=orig.customer,
                product=orig.product,
                unit=orig.unit,
                **{f: new.get(f, getattr(orig, f)) for f in self.REVISION_FIELDS},
                **{f: getattr(orig, f) for f in Quotation.PRINT_FIELDS},
                created_by=request.user,
                is_demo=orig.is_demo,
            )
            log_audit(
                actor=request.user,
                module="sales",
                entity_type="Quotation",
                entity_id=rev.id,
                entity_label=f"{rev.quote_number} v{rev.version}",
                action="CREATE_QUOTATION_REVISION",
                previous_state=orig_prev_status,
                new_state=rev.status,
                project_id=rev.project_id,
            )
        return Response(QuotationSerializer(rev).data, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=["get"])
    def document(self, request, pk=None):
        """Everything the printable quotation shows. Scoped like the list: colleagues' quotes are 404."""
        return Response(quotation_document(self.get_object()))

    @action(detail=True, methods=["get"], url_path="document/pdf")
    def document_pdf(self, request, pk=None):
        """The same quotation as a PDF file."""
        doc = quotation_document(self.get_object())
        try:
            content = quotation_pdf(doc)
        except PdfNotPossible as exc:
            return Response({"detail": str(exc)}, status=status.HTTP_422_UNPROCESSABLE_ENTITY)
        return FileResponse(BytesIO(content), as_attachment=True, filename=pdf_file_name(doc), content_type="application/pdf")

    @action(detail=True, methods=["post"])
    def submit(self, request, pk=None):
        quote = self.get_object()
        if quote.status != Quotation.STATUS_DRAFT:
            raise ValidationError({"detail": "Only Draft quotations can be submitted."})
        quote.status = Quotation.STATUS_SUBMITTED
        quote.submitted_at = timezone.now()
        quote.save()
        log_audit(
            actor=request.user,
            module="sales",
            entity_type="Quotation",
            entity_id=quote.id,
            entity_label=f"{quote.quote_number} v{quote.version}",
            action="SUBMIT_QUOTATION",
            previous_state=Quotation.STATUS_DRAFT,
            new_state=Quotation.STATUS_SUBMITTED,
            project_id=quote.project_id,
        )
        submitter = request.user.get_full_name() or request.user.username
        for owner in _approvers():
            notify_user(
                recipient=owner,
                title=f"Quotation Approval Needed: {quote.quote_number} v{quote.version}",
                message=f"{submitter} submitted {quote.title} for {quote.customer.name} (INR {quote.selling_price_inr}).",
                severity=Notification.SEVERITY_WARNING,
                link_path="/admin/approvals",
                entity_type="Quotation",
                entity_id=quote.id,
                target_role=ROLE_OWNER,
                is_demo=False,
            )
        return Response(QuotationSerializer(quote).data)

    @action(detail=True, methods=["post"])
    def approve(self, request, pk=None):
        if not user_has_any_role(request.user, [ROLE_OWNER]):
            raise PermissionDenied("Only Owner can approve quotations.")
        quote = self.get_object()
        if quote.status not in (Quotation.STATUS_DRAFT, Quotation.STATUS_SUBMITTED):
            raise ValidationError({"detail": f"Cannot approve quotation in {quote.status} state."})
        old_status = quote.status
        quote.status = Quotation.STATUS_APPROVED
        quote.approved_by = request.user
        quote.approved_at = timezone.now()
        quote.rejection_reason = ""
        quote.save()
        log_audit(
            actor=request.user,
            module="sales",
            entity_type="Quotation",
            entity_id=quote.id,
            entity_label=f"{quote.quote_number} v{quote.version}",
            action="APPROVE_QUOTATION",
            previous_state=old_status,
            new_state=quote.status,
            project_id=quote.project_id,
        )
        if quote.created_by and quote.created_by != request.user:
            notify_user(
                recipient=quote.created_by,
                title=f"Quotation Approved: {quote.quote_number} v{quote.version}",
                message=f"{quote.title} is approved and can be sent to {quote.customer.name}.",
                severity=Notification.SEVERITY_INFO,
                link_path=f"/sales/quotations?quote={quote.id}",
                entity_type="Quotation",
                entity_id=quote.id,
                is_demo=False,
            )
        return Response(QuotationSerializer(quote).data)

    @action(detail=True, methods=["post"])
    def reject(self, request, pk=None):
        """Owner sends a submitted quotation back to Sales with a reason; it returns to Draft for editing."""
        if not user_has_any_role(request.user, [ROLE_OWNER]):
            raise PermissionDenied("Only Owner can reject quotations.")
        quote = self.get_object()
        if quote.status != Quotation.STATUS_SUBMITTED:
            raise ValidationError({"detail": f"Only submitted quotations can be sent back (this one is {quote.status})."})
        reason = (request.data.get("reason") or "").strip()
        if len(reason) < 5:
            raise ValidationError({"reason": "Tell Sales what to change (at least 5 characters)."})
        quote.status = Quotation.STATUS_DRAFT
        quote.rejection_reason = reason
        quote.rejected_by = request.user
        quote.rejected_at = timezone.now()
        quote.save()
        log_audit(
            actor=request.user,
            module="sales",
            entity_type="Quotation",
            entity_id=quote.id,
            entity_label=f"{quote.quote_number} v{quote.version}",
            action="REJECT_QUOTATION",
            previous_state=Quotation.STATUS_SUBMITTED,
            new_state=Quotation.STATUS_DRAFT,
            reason=reason,
            project_id=quote.project_id,
        )
        if quote.created_by:
            notify_user(
                recipient=quote.created_by,
                title=f"Quotation Sent Back: {quote.quote_number} v{quote.version}",
                message=f"Changes needed: {reason}",
                severity=Notification.SEVERITY_WARNING,
                link_path=f"/sales/quotations?quote={quote.id}",
                entity_type="Quotation",
                entity_id=quote.id,
                is_demo=False,
            )
        return Response(QuotationSerializer(quote).data)

    @action(detail=True, methods=["post"])
    def accept(self, request, pk=None):
        quote = self.get_object()
        if quote.status != Quotation.STATUS_APPROVED:
            raise ValidationError({"detail": "Quotation must be Approved before marking customer Accepted."})
        quote.status = Quotation.STATUS_ACCEPTED
        quote.save()
        log_audit(
            actor=request.user,
            module="sales",
            entity_type="Quotation",
            entity_id=quote.id,
            entity_label=f"{quote.quote_number} v{quote.version}",
            action="ACCEPT_QUOTATION",
            previous_state=Quotation.STATUS_APPROVED,
            new_state=Quotation.STATUS_ACCEPTED,
            project_id=quote.project_id,
        )
        return Response(QuotationSerializer(quote).data)

    @action(detail=True, methods=["post"])
    def convert_to_order(self, request, pk=None):
        self.get_object()  # 404 for a colleague's quotation
        with transaction.atomic():
            quote = Quotation.objects.select_for_update(of=("self",)).select_related("project", "customer", "product", "unit", "requirement").get(pk=pk)
            if quote.status != Quotation.STATUS_ACCEPTED:
                raise ValidationError({"detail": f"Only Accepted quotations can convert to a Sales Order (current status: {quote.status})."})
            if hasattr(quote, "converted_order") and quote.converted_order is not None:
                raise ValidationError({"detail": f"Quotation {quote.quote_number} v{quote.version} was already converted to {quote.converted_order.order_number}."})
            if quote.requirement and quote.requirement.status != "Approved":
                raise ValidationError({"detail": "Linked project requirement must be Approved before converting quotation to Sales Order."})

            order = SalesOrder.objects.create(
                order_number=_next_order_number(),
                source_quotation=quote,
                project=quote.project,
                customer=quote.customer,
                product=quote.product,
                title=quote.title,
                quantity=quote.quantity,
                unit=quote.unit,
                committed_delivery_date=quote.promised_delivery_date or quote.project.committed_delivery_date,
                selling_price_inr=quote.selling_price_inr,
                specs_snapshot={
                    "quote_number": f"{quote.quote_number} v{quote.version}",
                    "dimensions": quote.dimensions,
                    "load_capacity": quote.load_capacity,
                    "finish": quote.finish,
                    "wheel_details": quote.wheel_details,
                    "requirement_baseline_version": quote.requirement.baseline_version if quote.requirement else None,
                    "requirement_snapshot": quote.requirement.signed_off_baseline if quote.requirement else None,
                },
                cost_estimate_snapshot={
                    "material_inr": str(quote.estimated_material_cost_inr),
                    "labor_inr": str(quote.estimated_labor_cost_inr),
                    "outside_processing_inr": str(quote.estimated_outside_processing_cost_inr),
                    "total_estimated_cost_inr": str(quote.total_estimated_cost_inr),
                },
                created_by=request.user,
            )
            if quote.project.status in (Project.STATUS_NEW, Project.STATUS_IN_REVIEW):
                quote.project.status = Project.STATUS_ACTIVE
            quote.project.latest_update = f"Sales Order {order.order_number} confirmed from {quote.quote_number} v{quote.version}"
            quote.project.next_action = "Approve BOM and release Work Order"
            quote.project.save()

            log_audit(
                actor=request.user,
                module="sales",
                entity_type="SalesOrder",
                entity_id=order.id,
                entity_label=order.order_number,
                action="CONVERT_QUOTATION_TO_ORDER",
                previous_state=quote.status,
                new_state=order.status,
                project_id=order.project_id,
                sales_order_id=order.id,
            )
            link_order(order)
        return Response(SalesOrderDetailSerializer(order).data, status=status.HTTP_201_CREATED)


class SalesOrderViewSet(viewsets.ModelViewSet):
    queryset = SalesOrder.objects.select_related("project", "customer", "product", "unit", "source_quotation").all()
    permission_classes = [RoleRequiredPermission]
    # Orders come from an accepted quotation (convert_to_order). Only the Owner may change or delete one.
    allowed_roles = [ROLE_OWNER]
    filterset_fields = ["project", "customer", "status"]
    search_fields = ["order_number", "title", "customer__name", "project__project_code"]

    def get_queryset(self):
        return orders_for(self.request.user, super().get_queryset())

    def get_serializer_class(self):
        if self.action == "retrieve":
            return SalesOrderDetailSerializer
        return SalesOrderListSerializer


class BOMViewSet(viewsets.ModelViewSet):
    queryset = BOM.objects.select_related("product", "sales_order").prefetch_related("lines__item", "lines__unit", "operations").all()
    serializer_class = BOMSerializer
    permission_classes = [RoleRequiredPermission]
    allowed_roles = [ROLE_OWNER, ROLE_PRODUCTION, ROLE_SALES]
    action_roles = {
        "approve": [ROLE_OWNER, ROLE_PRODUCTION],
        "add_line": [ROLE_OWNER, ROLE_PRODUCTION],
        "add_operation": [ROLE_OWNER, ROLE_PRODUCTION],
    }
    filterset_fields = ["product", "sales_order", "status"]

    def get_object(self):
        bom = super().get_object()
        if bom.design_job_id and self.request.method not in ("GET", "HEAD", "OPTIONS"):
            raise ValidationError({"detail": f"{bom.bom_code} belongs to the Design department. Change it from its design job."})
        return bom

    def perform_create(self, serializer):
        with transaction.atomic():
            lines_data = self.request.data.get("lines") or []
            ops_data = self.request.data.get("operations") or []
            sales_order = serializer.validated_data.get("sales_order")
            product = serializer.validated_data.get("product")
            existing_code = None
            next_ver = 1
            if sales_order:
                prev = BOM.objects.filter(sales_order=sales_order).order_by("-version").first()
                if prev:
                    existing_code = prev.bom_code
                    next_ver = prev.version + 1
            elif product:
                prev = BOM.objects.filter(product=product, sales_order__isnull=True).order_by("-version").first()
                if prev:
                    existing_code = prev.bom_code
                    next_ver = prev.version + 1

            bom = serializer.save(bom_code=existing_code or _next_bom_code(), version=next_ver)
            for ld in lines_data:
                item = Item.objects.get(pk=ld["item"])
                unit = Unit.objects.get(pk=ld.get("unit") or item.unit_id)
                if unit.id != item.unit_id:
                    raise ValidationError({"lines": f"Unit mismatch for {item.code}: expected {item.unit.code}."})
                BOMLine.objects.create(
                    bom=bom,
                    item=item,
                    qty_per_unit=Decimal(str(ld["qty_per_unit"])),
                    unit=unit,
                    operation_step=ld.get("operation_step", "Cutting"),
                    notes=ld.get("notes", ""),
                )
            for od in ops_data:
                BOMOperation.objects.create(
                    bom=bom,
                    sequence=int(od.get("sequence", 10)),
                    name=od["name"],
                    estimated_hours=Decimal(str(od.get("estimated_hours", "1.00"))),
                    labor_rate_inr=Decimal(str(od.get("labor_rate_inr", "450.00"))),
                    is_outside_processing=bool(od.get("is_outside_processing", False)),
                    estimated_outside_cost_inr=Decimal(str(od.get("estimated_outside_cost_inr", "0.00"))),
                    instructions=od.get("instructions", ""),
                )
            log_audit(
                actor=self.request.user,
                module="sales",
                entity_type="BOM",
                entity_id=bom.id,
                entity_label=f"{bom.bom_code} v{bom.version}",
                action="CREATE_BOM",
                new_state=bom.status,
                sales_order_id=bom.sales_order_id,
            )

    @action(detail=True, methods=["post"])
    def approve(self, request, pk=None):
        bom = self.get_object()
        if bom.status == BOM.STATUS_APPROVED:
            raise ValidationError({"detail": "BOM is already approved."})
        if not bom.lines.exists():
            raise ValidationError({"detail": "Cannot approve a BOM with no material lines."})
        with transaction.atomic():
            old_status = bom.status
            if bom.sales_order_id:
                BOM.objects.filter(sales_order=bom.sales_order, status=BOM.STATUS_APPROVED).exclude(pk=bom.pk).update(status=BOM.STATUS_ARCHIVED)
            elif bom.product_id:
                BOM.objects.filter(product=bom.product, sales_order__isnull=True, status=BOM.STATUS_APPROVED).exclude(pk=bom.pk).update(status=BOM.STATUS_ARCHIVED)
            bom.status = BOM.STATUS_APPROVED
            bom.approved_by = request.user
            bom.approved_at = timezone.now()
            bom.save()
            log_audit(
                actor=request.user,
                module="sales",
                entity_type="BOM",
                entity_id=bom.id,
                entity_label=f"{bom.bom_code} v{bom.version}",
                action="APPROVE_BOM",
                previous_state=old_status,
                new_state=BOM.STATUS_APPROVED,
                sales_order_id=bom.sales_order_id,
            )
        return Response(BOMSerializer(bom).data)

    @action(detail=True, methods=["post"])
    def clone_for_order(self, request, pk=None):
        src = self.get_object()
        so_id = request.data.get("sales_order")
        so = SalesOrder.objects.filter(pk=so_id).first()
        if not so:
            raise ValidationError({"sales_order": "Sales order not found."})
        with transaction.atomic():
            prev = BOM.objects.filter(sales_order=so).order_by("-version").first()
            bom_code = prev.bom_code if prev else f"BOM-{so.order_number}"
            next_ver = (prev.version + 1) if prev else 1
            bom = BOM.objects.create(
                bom_code=bom_code,
                version=next_ver,
                product=so.product or src.product,
                sales_order=so,
                title=f"{so.title} (Order BOM v{next_ver})",
                status=BOM.STATUS_DRAFT,
                notes=src.notes,
            )
            for ln in src.lines.all():
                BOMLine.objects.create(
                    bom=bom,
                    item=ln.item,
                    qty_per_unit=ln.qty_per_unit,
                    unit=ln.unit,
                    operation_step=ln.operation_step,
                    notes=ln.notes,
                )
            for op in src.operations.all():
                BOMOperation.objects.create(
                    bom=bom,
                    sequence=op.sequence,
                    name=op.name,
                    estimated_hours=op.estimated_hours,
                    labor_rate_inr=op.labor_rate_inr,
                    is_outside_processing=op.is_outside_processing,
                    estimated_outside_cost_inr=op.estimated_outside_cost_inr,
                    instructions=op.instructions,
                )
        return Response(BOMSerializer(bom).data, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=["post"])
    def add_line(self, request, pk=None):
        bom = self.get_object()
        if bom.status != BOM.STATUS_DRAFT:
            raise ValidationError({"detail": "Only Draft BOMs can be edited; create a new BOM version instead."})
        item = Item.objects.filter(pk=request.data.get("item")).first()
        if not item:
            raise ValidationError({"item": "Item not found."})
        qty = Decimal(str(request.data.get("qty_per_unit", "0")))
        if qty <= 0:
            raise ValidationError({"qty_per_unit": "Quantity per unit must be greater than zero."})
        line = BOMLine.objects.create(
            bom=bom,
            item=item,
            qty_per_unit=qty,
            unit=item.unit,
            operation_step=request.data.get("operation_step", "Cutting"),
            notes=request.data.get("notes", ""),
        )
        return Response(BOMSerializer(bom).data, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=["post"])
    def add_operation(self, request, pk=None):
        bom = self.get_object()
        if bom.status != BOM.STATUS_DRAFT:
            raise ValidationError({"detail": "Only Draft BOMs can be edited."})
        BOMOperation.objects.create(
            bom=bom,
            sequence=int(request.data.get("sequence", (bom.operations.count() + 1) * 10)),
            name=request.data.get("name", "Fabrication"),
            estimated_hours=Decimal(str(request.data.get("estimated_hours", "1.00"))),
            labor_rate_inr=Decimal(str(request.data.get("labor_rate_inr", "450.00"))),
            is_outside_processing=bool(request.data.get("is_outside_processing", False)),
            estimated_outside_cost_inr=Decimal(str(request.data.get("estimated_outside_cost_inr", "0.00"))),
            instructions=request.data.get("instructions", ""),
        )
        return Response(BOMSerializer(bom).data, status=status.HTTP_201_CREATED)
