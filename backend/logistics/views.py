from decimal import Decimal
from django.db import transaction
from django.db.models import Sum
from rest_framework import status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response

from core.models import ROLE_DISPATCH, ROLE_OWNER, get_effective_today
from core.permissions import RoleRequiredPermission
from core.services import check_idempotency, log_audit, save_idempotency
from quality.models import QCInspection
from sales.models import SalesOrder
from .models import Shipment
from .serializers import ShipmentSerializer


def _next_shipment_number() -> str:
    year = get_effective_today().year
    prefix = f"SHP-{year}-"
    idx = Shipment.objects.filter(shipment_number__startswith=prefix).count() + 1
    while Shipment.objects.filter(shipment_number=f"{prefix}{idx:03d}").exists():
        idx += 1
    return f"{prefix}{idx:03d}"


class ShipmentViewSet(viewsets.ModelViewSet):
    queryset = Shipment.objects.select_related("sales_order", "sales_order__customer", "sales_order__unit", "project", "dispatched_by").all()
    serializer_class = ShipmentSerializer
    permission_classes = [RoleRequiredPermission]
    allowed_roles = [ROLE_OWNER, ROLE_DISPATCH]
    filterset_fields = ["sales_order", "project", "status"]
    search_fields = ["shipment_number", "sales_order__order_number", "vehicle_no", "lr_number"]

    def create(self, request, *args, **kwargs):
        idem_key, cached = check_idempotency(request)
        if cached is not None:
            return Response(cached[1], status=cached[0])

        with transaction.atomic():
            order = SalesOrder.objects.select_for_update().filter(pk=request.data.get("sales_order")).first()
            if not order:
                raise ValidationError({"sales_order": "Sales order not found."})
            try:
                qty = Decimal(str(request.data.get("shipped_qty", "0")))
            except Exception as exc:
                raise ValidationError({"shipped_qty": "Invalid shipment quantity."}) from exc
            if qty <= 0:
                raise ValidationError({"shipped_qty": "Shipped quantity must be greater than zero."})

            qc_accepted = (
                QCInspection.objects.filter(sales_order=order).aggregate(s=Sum("accepted_qty"))["s"]
                or Decimal("0.000")
            )
            already_shipped = (
                Shipment.objects.filter(sales_order=order).aggregate(s=Sum("shipped_qty"))["s"]
                or Decimal("0.000")
            )
            ready_to_ship = max(Decimal("0.000"), qc_accepted - already_shipped)
            if qty > ready_to_ship:
                raise ValidationError({
                    "shipped_qty": f"Overshipment blocked: attempted {qty} {order.unit.code}, but only {ready_to_ship} {order.unit.code} QC-cleared units remain unshipped (QC accepted: {qc_accepted}, already shipped: {already_shipped})."
                })

            shp = Shipment.objects.create(
                shipment_number=_next_shipment_number(),
                sales_order=order,
                project=order.project,
                shipped_qty=qty,
                vehicle_no=request.data.get("vehicle_no", ""),
                lr_number=request.data.get("lr_number", ""),
                carrier_name=request.data.get("carrier_name", ""),
                notes=request.data.get("notes", ""),
                dispatched_by=request.user,
            )

            new_shipped_total = already_shipped + qty
            if new_shipped_total >= order.quantity:
                order.status = SalesOrder.STATUS_DISPATCHED
            else:
                order.status = SalesOrder.STATUS_PARTIALLY_SHIPPED
            order.save()

            order.project.latest_update = f"{shp.shipment_number} dispatched ({qty} {order.unit.code}; {order.quantity - new_shipped_total} open)"
            order.project.save()

            log_audit(
                actor=request.user,
                module="logistics",
                entity_type="Shipment",
                entity_id=shp.id,
                entity_label=shp.shipment_number,
                action="DISPATCH_SHIPMENT",
                new_state=f"{qty} {order.unit.code} shipped ({new_shipped_total}/{order.quantity})",
                project_id=order.project_id,
                sales_order_id=order.id,
            )
        data = ShipmentSerializer(shp).data
        save_idempotency(idem_key, request.path, request.user, status.HTTP_201_CREATED, data)
        return Response(data, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=["post"])
    def mark_delivered(self, request, pk=None):
        shp = self.get_object()
        shp.status = Shipment.STATUS_DELIVERED
        shp.save()
        log_audit(
            actor=request.user,
            module="logistics",
            entity_type="Shipment",
            entity_id=shp.id,
            entity_label=shp.shipment_number,
            action="MARK_DELIVERED",
            previous_state=Shipment.STATUS_DISPATCHED,
            new_state=Shipment.STATUS_DELIVERED,
            project_id=shp.project_id,
            sales_order_id=shp.sales_order_id,
        )
        return Response(ShipmentSerializer(shp).data)
