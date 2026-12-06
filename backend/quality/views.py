from decimal import Decimal
from django.db import transaction
from django.db.models import Sum
from django.utils import timezone
from rest_framework import status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response

from core.models import ROLE_OWNER, ROLE_PRODUCTION, ROLE_QC, get_effective_today
from core.permissions import RoleRequiredPermission
from core.services import log_audit
from production.models import WorkOrder
from sales.models import SalesOrder
from .models import QCInspection, ReworkItem
from .serializers import QCInspectionSerializer, ReworkItemSerializer


def _next_qc_number() -> str:
    year = get_effective_today().year
    prefix = f"QC-{year}-"
    idx = QCInspection.objects.filter(qc_number__startswith=prefix).count() + 1
    while QCInspection.objects.filter(qc_number=f"{prefix}{idx:03d}").exists():
        idx += 1
    return f"{prefix}{idx:03d}"


def _next_rework_number() -> str:
    year = get_effective_today().year
    prefix = f"RWK-{year}-"
    idx = ReworkItem.objects.filter(rework_number__startswith=prefix).count() + 1
    while ReworkItem.objects.filter(rework_number=f"{prefix}{idx:03d}").exists():
        idx += 1
    return f"{prefix}{idx:03d}"


class QCInspectionViewSet(viewsets.ModelViewSet):
    queryset = QCInspection.objects.select_related("work_order", "sales_order", "inspector", "parent_rework").all()
    serializer_class = QCInspectionSerializer
    permission_classes = [RoleRequiredPermission]
    allowed_roles = [ROLE_OWNER, ROLE_QC]
    filterset_fields = ["work_order", "sales_order", "is_reinspection"]

    def create(self, request, *args, **kwargs):
        with transaction.atomic():
            wo = WorkOrder.objects.select_for_update(of=("self",)).select_related("sales_order").filter(pk=request.data.get("work_order")).first()
            if not wo:
                raise ValidationError({"work_order": "Work order not found."})

            inspected_qty = Decimal(str(request.data.get("inspected_qty", "0")))
            accepted_qty = Decimal(str(request.data.get("accepted_qty", "0")))
            rejected_qty = Decimal(str(request.data.get("rejected_qty", "0")))

            if inspected_qty <= 0 or accepted_qty < 0 or rejected_qty < 0:
                raise ValidationError({"detail": "Quantities must be valid non-negative decimals and inspected_qty > 0."})
            if accepted_qty + rejected_qty != inspected_qty:
                raise ValidationError({"detail": "accepted_qty + rejected_qty must equal inspected_qty."})
            if rejected_qty > 0 and not (request.data.get("defect_notes") or "").strip():
                raise ValidationError({"defect_notes": "Defect notes are required when rejecting units."})

            already_inspected = (
                QCInspection.objects.filter(work_order=wo, is_reinspection=False).aggregate(s=Sum("inspected_qty"))["s"]
                or Decimal("0.000")
            )
            available_for_initial_qc = max(Decimal("0.000"), wo.completed_qty - already_inspected)
            if inspected_qty > available_for_initial_qc:
                raise ValidationError({
                    "inspected_qty": f"Cannot inspect {inspected_qty} units; only {available_for_initial_qc} produced units remain uninspected on {wo.wo_number}."
                })

            qc = QCInspection.objects.create(
                qc_number=_next_qc_number(),
                work_order=wo,
                sales_order=wo.sales_order,
                inspected_qty=inspected_qty,
                accepted_qty=accepted_qty,
                rejected_qty=rejected_qty,
                dimensions_ok=bool(request.data.get("dimensions_ok", True)),
                finish_ok=bool(request.data.get("finish_ok", True)),
                wheel_fitment_ok=bool(request.data.get("wheel_fitment_ok", True)),
                defect_notes=request.data.get("defect_notes", ""),
                is_reinspection=False,
                inspector=request.user,
            )

            if rejected_qty > 0:
                ReworkItem.objects.create(
                    rework_number=_next_rework_number(),
                    work_order=wo,
                    sales_order=wo.sales_order,
                    source_qc=qc,
                    rework_qty=rejected_qty,
                    defect_notes=qc.defect_notes,
                )

            if accepted_qty > 0 and wo.sales_order.status in (SalesOrder.STATUS_CONFIRMED, SalesOrder.STATUS_IN_PRODUCTION):
                wo.sales_order.status = SalesOrder.STATUS_READY
                wo.sales_order.save()

            log_audit(
                actor=request.user,
                module="quality",
                entity_type="QCInspection",
                entity_id=qc.id,
                entity_label=qc.qc_number,
                action="RECORD_QC_INSPECTION",
                new_state=f"{accepted_qty} accepted, {rejected_qty} rejected",
                reason=qc.defect_notes,
                project_id=wo.project_id,
                sales_order_id=wo.sales_order_id,
            )
        return Response(QCInspectionSerializer(qc).data, status=status.HTTP_201_CREATED)


class ReworkItemViewSet(viewsets.ModelViewSet):
    queryset = ReworkItem.objects.select_related("work_order", "sales_order", "source_qc").all()
    serializer_class = ReworkItemSerializer
    permission_classes = [RoleRequiredPermission]
    allowed_roles = [ROLE_OWNER, ROLE_PRODUCTION, ROLE_QC]
    action_roles = {
        "complete_rework": [ROLE_OWNER, ROLE_PRODUCTION],
        "reinspect": [ROLE_OWNER, ROLE_QC],
    }
    filterset_fields = ["work_order", "sales_order", "status"]

    @action(detail=True, methods=["post"])
    def complete_rework(self, request, pk=None):
        with transaction.atomic():
            rw = ReworkItem.objects.select_for_update().get(pk=pk)
            if rw.status not in (ReworkItem.STATUS_PENDING, ReworkItem.STATUS_IN_REWORK):
                raise ValidationError({"detail": f"Cannot mark rework ready from {rw.status} state."})
            prev = rw.status
            rw.status = ReworkItem.STATUS_READY
            rw.rework_notes = request.data.get("rework_notes", rw.rework_notes)
            rw.completed_at = timezone.now()
            rw.save()
            log_audit(
                actor=request.user,
                module="quality",
                entity_type="ReworkItem",
                entity_id=rw.id,
                entity_label=rw.rework_number,
                action="COMPLETE_REWORK",
                previous_state=prev,
                new_state=rw.status,
                reason=rw.rework_notes,
                project_id=rw.work_order.project_id,
                sales_order_id=rw.sales_order_id,
            )
        return Response(ReworkItemSerializer(rw).data)

    @action(detail=True, methods=["post"])
    def reinspect(self, request, pk=None):
        with transaction.atomic():
            rw = ReworkItem.objects.select_for_update(of=("self",)).select_related("work_order", "sales_order").get(pk=pk)
            if rw.status == ReworkItem.STATUS_CLOSED:
                raise ValidationError({"detail": "Rework item is already closed."})
            if rw.status != ReworkItem.STATUS_READY:
                raise ValidationError({"detail": "Rework must be completed (Ready for Reinspection) before reinspection."})

            inspected_qty = Decimal(str(request.data.get("inspected_qty") or rw.pending_reinspection_qty))
            accepted_qty = Decimal(str(request.data.get("accepted_qty", "0")))
            rejected_qty = Decimal(str(request.data.get("rejected_qty", "0")))
            if inspected_qty <= 0 or accepted_qty < 0 or rejected_qty < 0 or accepted_qty + rejected_qty != inspected_qty:
                raise ValidationError({"detail": "Invalid reinspection quantities (accepted + rejected must equal inspected)."})
            if inspected_qty > rw.pending_reinspection_qty:
                raise ValidationError({
                    "inspected_qty": f"Double-counting blocked: only {rw.pending_reinspection_qty} units pending reinspection on {rw.rework_number}."
                })

            qc = QCInspection.objects.create(
                qc_number=_next_qc_number(),
                work_order=rw.work_order,
                sales_order=rw.sales_order,
                inspected_qty=inspected_qty,
                accepted_qty=accepted_qty,
                rejected_qty=rejected_qty,
                dimensions_ok=bool(request.data.get("dimensions_ok", True)),
                finish_ok=bool(request.data.get("finish_ok", True)),
                wheel_fitment_ok=bool(request.data.get("wheel_fitment_ok", True)),
                defect_notes=request.data.get("defect_notes", "Reinspection passed" if rejected_qty == 0 else "Failed reinspection"),
                is_reinspection=True,
                parent_rework=rw,
                inspector=request.user,
            )

            rw.reinspected_qty += inspected_qty
            if rw.pending_reinspection_qty == 0:
                rw.status = ReworkItem.STATUS_CLOSED
            rw.save()

            if rejected_qty > 0:
                ReworkItem.objects.create(
                    rework_number=_next_rework_number(),
                    work_order=rw.work_order,
                    sales_order=rw.sales_order,
                    source_qc=qc,
                    rework_qty=rejected_qty,
                    defect_notes=qc.defect_notes,
                )

            log_audit(
                actor=request.user,
                module="quality",
                entity_type="QCInspection",
                entity_id=qc.id,
                entity_label=qc.qc_number,
                action="REINSPECT_REWORK",
                previous_state=rw.rework_number,
                new_state=f"{accepted_qty} accepted, {rejected_qty} rejected",
                project_id=rw.work_order.project_id,
                sales_order_id=rw.sales_order_id,
            )
        return Response(QCInspectionSerializer(qc).data, status=status.HTTP_201_CREATED)
