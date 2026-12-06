from decimal import Decimal, InvalidOperation
from django.db import transaction
from django.utils import timezone
from rest_framework import status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response

from core.models import ROLE_OWNER, ROLE_PRODUCTION, ROLE_PURCHASE, ROLE_STORES
from core.permissions import RoleRequiredPermission, user_has_any_role
from core.services import check_idempotency, log_audit, save_idempotency
from masters.models import Item, StoreLocation
from production.models import WorkOrder
from sales.models import SalesOrder
from .models import MaterialAlert, StockAdjustmentRequest, StockBalance, StockMovement, StockReservation
from .serializers import (
    MaterialAlertSerializer,
    StockAdjustmentRequestSerializer,
    StockBalanceSerializer,
    StockMovementSerializer,
    StockReservationSerializer,
)
from .services import allocate_stock_to_order, post_stock_movement


def _parse_decimal(val, field_name="quantity") -> Decimal:
    try:
        d = Decimal(str(val))
    except (InvalidOperation, TypeError, ValueError) as exc:
        raise ValidationError({field_name: f"Invalid numeric value for {field_name}."}) from exc
    if d <= 0:
        raise ValidationError({field_name: f"{field_name} must be greater than zero."})
    return d


class StockBalanceViewSet(viewsets.ReadOnlyModelViewSet):
    queryset = StockBalance.objects.select_related("item", "item__unit", "store_location").all()
    serializer_class = StockBalanceSerializer
    permission_classes = [RoleRequiredPermission]
    filterset_fields = ["item", "store_location"]
    search_fields = ["item__code", "item__name", "store_location__name"]


class StockReservationViewSet(viewsets.ModelViewSet):
    queryset = StockReservation.objects.select_related("sales_order", "item", "item__unit", "store_location").all()
    serializer_class = StockReservationSerializer
    permission_classes = [RoleRequiredPermission]
    allowed_roles = [ROLE_OWNER, ROLE_STORES, ROLE_PURCHASE]
    filterset_fields = ["sales_order", "item", "status"]

    def create(self, request, *args, **kwargs):
        sales_order = SalesOrder.objects.filter(pk=request.data.get("sales_order")).first()
        item = Item.objects.filter(pk=request.data.get("item")).first()
        if not sales_order:
            raise ValidationError({"sales_order": "Sales order not found."})
        if not item:
            raise ValidationError({"item": "Item not found."})
        qty = _parse_decimal(request.data.get("quantity"), "quantity")
        loc = StoreLocation.objects.filter(pk=request.data.get("store_location")).first() if request.data.get("store_location") else item.default_location
        res = allocate_stock_to_order(
            sales_order=sales_order,
            item=item,
            quantity=qty,
            store_location=loc,
            actor=request.user,
        )
        return Response(StockReservationSerializer(res).data, status=status.HTTP_201_CREATED)


class StockMovementViewSet(viewsets.ModelViewSet):
    queryset = StockMovement.objects.select_related(
        "item", "unit", "from_location", "to_location", "work_order", "sales_order", "created_by", "approved_by"
    ).all()
    serializer_class = StockMovementSerializer
    permission_classes = [RoleRequiredPermission]
    allowed_roles = [ROLE_OWNER, ROLE_STORES, ROLE_PRODUCTION]
    filterset_fields = ["movement_type", "item", "work_order", "sales_order"]
    search_fields = ["item__code", "item__name", "reference_number", "reason", "work_order__wo_number", "sales_order__order_number"]

    def create(self, request, *args, **kwargs):
        idem_key, cached = check_idempotency(request)
        if cached is not None:
            return Response(cached[1], status=cached[0])

        m_type = request.data.get("movement_type")
        # Role-level enforcement per movement type
        if m_type in (StockMovement.TYPE_RECEIPT, StockMovement.TYPE_ISSUE, StockMovement.TYPE_RETURN):
            if not user_has_any_role(request.user, [ROLE_OWNER, ROLE_STORES]):
                raise PermissionDenied("Only Stores or Owner can post Receipts, Issues, or Returns.")
        elif m_type in (StockMovement.TYPE_CONSUMPTION, StockMovement.TYPE_SCRAP):
            if not user_has_any_role(request.user, [ROLE_OWNER, ROLE_PRODUCTION, ROLE_STORES]):
                raise PermissionDenied("Only Production, Stores, or Owner can record shop-floor consumption or scrap.")
        elif m_type == StockMovement.TYPE_ADJUSTMENT:
            if not user_has_any_role(request.user, [ROLE_OWNER]):
                raise PermissionDenied("Physical count adjustments require Owner authorization or an approved Adjustment Request.")

        item = Item.objects.select_related("unit", "default_location").filter(pk=request.data.get("item")).first()
        if not item:
            raise ValidationError({"item": "Item not found."})
        qty = _parse_decimal(request.data.get("quantity"), "quantity")
        wo = WorkOrder.objects.filter(pk=request.data.get("work_order")).first() if request.data.get("work_order") else None
        so = SalesOrder.objects.filter(pk=request.data.get("sales_order")).first() if request.data.get("sales_order") else None
        loc = StoreLocation.objects.filter(pk=request.data.get("store_location")).first() if request.data.get("store_location") else item.default_location

        mv = post_stock_movement(
            movement_type=m_type,
            item=item,
            quantity=qty,
            unit_id=request.data.get("unit"),
            store_location=loc,
            work_order=wo,
            sales_order=so,
            reference_number=request.data.get("reference_number", ""),
            reason=request.data.get("reason", ""),
            adjustment_direction=request.data.get("adjustment_direction", ""),
            approved_by=request.user if m_type == StockMovement.TYPE_ADJUSTMENT else None,
            actor=request.user,
            idempotency_key=idem_key,
        )
        data = StockMovementSerializer(mv).data
        save_idempotency(idem_key, request.path, request.user, status.HTTP_201_CREATED, data)
        return Response(data, status=status.HTTP_201_CREATED)


class StockAdjustmentRequestViewSet(viewsets.ModelViewSet):
    queryset = StockAdjustmentRequest.objects.select_related(
        "item", "item__unit", "store_location", "requested_by", "approved_by"
    ).all()
    serializer_class = StockAdjustmentRequestSerializer
    permission_classes = [RoleRequiredPermission]
    allowed_roles = [ROLE_OWNER, ROLE_STORES]
    action_roles = {"approve": [ROLE_OWNER], "reject": [ROLE_OWNER]}

    def create(self, request, *args, **kwargs):
        item = Item.objects.filter(pk=request.data.get("item")).first()
        if not item:
            raise ValidationError({"item": "Item not found."})
        loc = StoreLocation.objects.filter(pk=request.data.get("store_location")).first() or item.default_location
        direction = request.data.get("direction")
        if direction not in (StockAdjustmentRequest.DIR_INCREASE, StockAdjustmentRequest.DIR_DECREASE):
            raise ValidationError({"direction": "Direction must be INCREASE or DECREASE."})
        qty = _parse_decimal(request.data.get("quantity"), "quantity")
        reason = (request.data.get("reason") or "").strip()
        if not reason:
            raise ValidationError({"reason": "A reason is required for physical count adjustment requests."})

        req_obj = StockAdjustmentRequest.objects.create(
            item=item,
            store_location=loc,
            direction=direction,
            quantity=qty,
            reason=reason,
            requested_by=request.user,
        )
        log_audit(
            actor=request.user,
            module="inventory",
            entity_type="StockAdjustmentRequest",
            entity_id=req_obj.id,
            entity_label=f"{item.code} ({direction} {qty})",
            action="REQUEST_STOCK_ADJUSTMENT",
            new_state=StockAdjustmentRequest.STATUS_PENDING,
            reason=reason,
        )
        return Response(StockAdjustmentRequestSerializer(req_obj).data, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=["post"])
    def approve(self, request, pk=None):
        if not user_has_any_role(request.user, [ROLE_OWNER]):
            raise PermissionDenied("Only Owner can approve physical count adjustments.")
        with transaction.atomic():
            adj = StockAdjustmentRequest.objects.select_for_update(of=("self",)).select_related("item", "store_location").get(pk=pk)
            if adj.status != StockAdjustmentRequest.STATUS_PENDING:
                raise ValidationError({"detail": f"Adjustment already {adj.status}."})
            mv = post_stock_movement(
                movement_type=StockMovement.TYPE_ADJUSTMENT,
                item=adj.item,
                quantity=adj.quantity,
                store_location=adj.store_location,
                reason=adj.reason,
                adjustment_direction=adj.direction,
                approved_by=request.user,
                actor=request.user,
                reference_number=f"ADJ-{adj.id:04d}",
            )
            adj.status = StockAdjustmentRequest.STATUS_APPROVED
            adj.approved_by = request.user
            adj.approved_at = timezone.now()
            adj.posted_movement = mv
            adj.save()
        return Response(StockAdjustmentRequestSerializer(adj).data)

    @action(detail=True, methods=["post"])
    def reject(self, request, pk=None):
        if not user_has_any_role(request.user, [ROLE_OWNER]):
            raise PermissionDenied("Only Owner can reject physical count adjustments.")
        adj = self.get_object()
        if adj.status != StockAdjustmentRequest.STATUS_PENDING:
            raise ValidationError({"detail": f"Adjustment already {adj.status}."})
        adj.status = StockAdjustmentRequest.STATUS_REJECTED
        adj.approved_by = request.user
        adj.approved_at = timezone.now()
        adj.save()
        return Response(StockAdjustmentRequestSerializer(adj).data)


class MaterialAlertViewSet(viewsets.ReadOnlyModelViewSet):
    queryset = MaterialAlert.objects.select_related(
        "item", "item__preferred_vendor", "unit", "sales_order", "work_order"
    ).all()
    serializer_class = MaterialAlertSerializer
    permission_classes = [RoleRequiredPermission]
    filterset_fields = ["alert_type", "status", "owner_role", "sales_order", "work_order", "item"]
    search_fields = ["item__code", "item__name", "sales_order__order_number", "work_order__wo_number", "next_action"]
