from decimal import Decimal
from django.contrib.auth.models import User
from django.db import transaction
from django.utils import timezone
from rest_framework import status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response

from core.models import ROLE_OWNER, ROLE_PRODUCTION, get_effective_today
from core.permissions import RoleRequiredPermission, get_users_for_role
from core.services import log_audit
from inventory.services import sync_material_alerts_for_work_order
from design.services import order_block
from sales.models import BOM, SalesOrder
from .models import WorkOrder, WorkOrderOperation
from .serializers import WorkOrderOperationSerializer, WorkOrderSerializer


def _next_wo_number() -> str:
    year = get_effective_today().year
    prefix = f"WO-{year}-"
    idx = WorkOrder.objects.filter(wo_number__startswith=prefix).count() + 1
    while WorkOrder.objects.filter(wo_number=f"{prefix}{idx:03d}").exists():
        idx += 1
    return f"{prefix}{idx:03d}"


class WorkOrderViewSet(viewsets.ModelViewSet):
    queryset = WorkOrder.objects.select_related("sales_order", "sales_order__customer", "sales_order__unit", "project", "bom").prefetch_related("operations__assignee").all()
    serializer_class = WorkOrderSerializer
    permission_classes = [RoleRequiredPermission]
    allowed_roles = [ROLE_OWNER, ROLE_PRODUCTION]
    filterset_fields = ["sales_order", "project", "status"]
    search_fields = ["wo_number", "sales_order__order_number", "project__project_code", "sales_order__title"]

    def create(self, request, *args, **kwargs):
        sales_order = SalesOrder.objects.filter(pk=request.data.get("sales_order")).first()
        if not sales_order:
            raise ValidationError({"sales_order": "Sales order not found."})
        if reason := order_block(sales_order):
            raise ValidationError({"sales_order": reason})
        bom_id = request.data.get("bom")
        if bom_id:
            bom = BOM.objects.filter(pk=bom_id).first()
        else:
            bom = BOM.objects.filter(sales_order=sales_order, status=BOM.STATUS_APPROVED).first() or (
                BOM.objects.filter(product=sales_order.product, sales_order__isnull=True, status=BOM.STATUS_APPROVED).first()
                if sales_order.product_id else None
            )
        if not bom:
            raise ValidationError({"bom": "No approved BOM found for this order or product."})
        if bom.status != BOM.STATUS_APPROVED:
            raise ValidationError({"bom": f"BOM {bom.bom_code} v{bom.version} must be Approved before releasing a Work Order."})

        planned_qty = Decimal(str(request.data.get("planned_qty") or sales_order.quantity))
        if planned_qty <= 0:
            raise ValidationError({"planned_qty": "Planned quantity must be greater than zero."})
        auto_release = bool(request.data.get("release", True))

        default_op_user = get_users_for_role(ROLE_PRODUCTION).first() or request.user
        with transaction.atomic():
            wo = WorkOrder.objects.create(
                wo_number=_next_wo_number(),
                sales_order=sales_order,
                project=sales_order.project,
                bom=bom,
                planned_qty=planned_qty,
                status=WorkOrder.STATUS_RELEASED if auto_release else WorkOrder.STATUS_PLANNED,
                released_at=timezone.now() if auto_release else None,
                notes=request.data.get("notes", ""),
                created_by=request.user,
            )
            ops = list(bom.operations.all())
            if ops:
                for op in ops:
                    WorkOrderOperation.objects.create(
                        work_order=wo,
                        sequence=op.sequence,
                        name=op.name,
                        assignee=default_op_user,
                        planned_qty=planned_qty,
                        labor_cost_rate_inr=op.labor_rate_inr,
                        is_outside_processing=op.is_outside_processing,
                        outside_processing_cost_inr=op.estimated_outside_cost_inr if op.is_outside_processing else Decimal("0.00"),
                    )
            else:
                for seq, op_name in [(10, "Cutting"), (20, "Bending"), (30, "Assembly"), (40, "Coating")]:
                    WorkOrderOperation.objects.create(
                        work_order=wo,
                        sequence=seq,
                        name=op_name,
                        assignee=default_op_user,
                        planned_qty=planned_qty,
                    )
            if auto_release:
                sales_order.status = SalesOrder.STATUS_IN_PRODUCTION
                sales_order.save()
                sync_material_alerts_for_work_order(wo)
            log_audit(
                actor=request.user,
                module="production",
                entity_type="WorkOrder",
                entity_id=wo.id,
                entity_label=wo.wo_number,
                action="CREATE_AND_RELEASE_WO" if auto_release else "CREATE_WO",
                new_state=wo.status,
                project_id=wo.project_id,
                sales_order_id=wo.sales_order_id,
            )
        return Response(WorkOrderSerializer(wo).data, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=["post"])
    def release(self, request, pk=None):
        wo = self.get_object()
        if wo.bom.status != BOM.STATUS_APPROVED:
            raise ValidationError({"bom": "BOM must be Approved before releasing Work Order."})
        if reason := order_block(wo.sales_order):
            raise ValidationError({"sales_order": reason})
        if wo.status != WorkOrder.STATUS_PLANNED:
            raise ValidationError({"detail": f"Cannot release Work Order in {wo.status} state."})
        with transaction.atomic():
            wo.status = WorkOrder.STATUS_RELEASED
            wo.released_at = timezone.now()
            wo.save()
            wo.sales_order.status = SalesOrder.STATUS_IN_PRODUCTION
            wo.sales_order.save()
            sync_material_alerts_for_work_order(wo)
            log_audit(
                actor=request.user,
                module="production",
                entity_type="WorkOrder",
                entity_id=wo.id,
                entity_label=wo.wo_number,
                action="RELEASE_WORK_ORDER",
                previous_state=WorkOrder.STATUS_PLANNED,
                new_state=WorkOrder.STATUS_RELEASED,
                project_id=wo.project_id,
                sales_order_id=wo.sales_order_id,
            )
        return Response(WorkOrderSerializer(wo).data)

    @action(detail=True, methods=["post"])
    def hold(self, request, pk=None):
        wo = self.get_object()
        reason = (request.data.get("hold_reason") or "").strip()
        if not reason:
            raise ValidationError({"hold_reason": "Provide a hold reason."})
        with transaction.atomic():
            prev = wo.status
            wo.status = WorkOrder.STATUS_ON_HOLD
            wo.hold_reason = reason
            wo.save()
            log_audit(
                actor=request.user,
                module="production",
                entity_type="WorkOrder",
                entity_id=wo.id,
                entity_label=wo.wo_number,
                action="HOLD_WORK_ORDER",
                previous_state=prev,
                new_state=WorkOrder.STATUS_ON_HOLD,
                reason=reason,
                project_id=wo.project_id,
                sales_order_id=wo.sales_order_id,
            )
        return Response(WorkOrderSerializer(wo).data)

    @action(detail=True, methods=["post"])
    def resume(self, request, pk=None):
        wo = self.get_object()
        if wo.status != WorkOrder.STATUS_ON_HOLD:
            raise ValidationError({"detail": "Work order is not on hold."})
        with transaction.atomic():
            wo.status = WorkOrder.STATUS_IN_PROGRESS
            wo.hold_reason = ""
            wo.save()
            log_audit(
                actor=request.user,
                module="production",
                entity_type="WorkOrder",
                entity_id=wo.id,
                entity_label=wo.wo_number,
                action="RESUME_WORK_ORDER",
                previous_state=WorkOrder.STATUS_ON_HOLD,
                new_state=WorkOrder.STATUS_IN_PROGRESS,
                project_id=wo.project_id,
                sales_order_id=wo.sales_order_id,
            )
        return Response(WorkOrderSerializer(wo).data)

    @action(detail=True, methods=["post"])
    def complete_production(self, request, pk=None):
        with transaction.atomic():
            wo = WorkOrder.objects.select_for_update().get(pk=pk)
            qty = Decimal(str(request.data.get("completed_qty") or wo.planned_qty))
            if qty <= 0 or qty > wo.planned_qty:
                raise ValidationError({"completed_qty": f"Completed qty must be > 0 and <= planned qty ({wo.planned_qty})."})
            prev = wo.status
            wo.completed_qty = qty
            wo.status = WorkOrder.STATUS_COMPLETED
            wo.completed_at = timezone.now()
            wo.hold_reason = ""
            wo.save()
            for op in wo.operations.exclude(status=WorkOrderOperation.STATUS_COMPLETED):
                op.status = WorkOrderOperation.STATUS_COMPLETED
                op.completed_qty = qty
                op.completed_at = timezone.now()
                if op.labor_hours == 0:
                    op.labor_hours = Decimal("4.00")
                op.save()
            log_audit(
                actor=request.user,
                module="production",
                entity_type="WorkOrder",
                entity_id=wo.id,
                entity_label=wo.wo_number,
                action="COMPLETE_WORK_ORDER",
                previous_state=prev,
                new_state=WorkOrder.STATUS_COMPLETED,
                project_id=wo.project_id,
                sales_order_id=wo.sales_order_id,
                details={"completed_qty": str(qty)},
            )
        return Response(WorkOrderSerializer(wo).data)


class WorkOrderOperationViewSet(viewsets.ModelViewSet):
    queryset = WorkOrderOperation.objects.select_related("work_order", "assignee").all()
    serializer_class = WorkOrderOperationSerializer
    permission_classes = [RoleRequiredPermission]
    allowed_roles = [ROLE_OWNER, ROLE_PRODUCTION]
    filterset_fields = ["work_order", "status"]

    @action(detail=True, methods=["post"])
    def update_operation(self, request, pk=None):
        with transaction.atomic():
            op = WorkOrderOperation.objects.select_for_update(of=("self",)).select_related("work_order").get(pk=pk)
            wo = op.work_order
            prev = op.status
            new_status = request.data.get("status", op.status)
            if new_status not in {c[0] for c in WorkOrderOperation.STATUS_CHOICES}:
                raise ValidationError({"status": "Invalid operation status."})
            if new_status == WorkOrderOperation.STATUS_ON_HOLD and not (request.data.get("hold_reason") or "").strip():
                raise ValidationError({"hold_reason": "Hold reason is required when placing an operation on hold."})

            if "completed_qty" in request.data:
                c_qty = Decimal(str(request.data["completed_qty"]))
                if c_qty < 0 or c_qty > op.planned_qty:
                    raise ValidationError({"completed_qty": f"Completed qty must be between 0 and {op.planned_qty}."})
                op.completed_qty = c_qty
            if "labor_hours" in request.data:
                lh = Decimal(str(request.data["labor_hours"]))
                if lh < 0:
                    raise ValidationError({"labor_hours": "Labor hours cannot be negative."})
                op.labor_hours = lh
            if "outside_processing_cost_inr" in request.data:
                opc = Decimal(str(request.data["outside_processing_cost_inr"]))
                if opc < 0:
                    raise ValidationError({"outside_processing_cost_inr": "Outside processing cost cannot be negative."})
                op.outside_processing_cost_inr = opc
            if "assignee" in request.data and request.data["assignee"]:
                op.assignee = User.objects.filter(pk=request.data["assignee"]).first()

            op.status = new_status
            op.hold_reason = (request.data.get("hold_reason") or "") if new_status == WorkOrderOperation.STATUS_ON_HOLD else ""
            if new_status == WorkOrderOperation.STATUS_IN_PROGRESS and not op.started_at:
                op.started_at = timezone.now()
            if new_status == WorkOrderOperation.STATUS_COMPLETED:
                op.completed_at = timezone.now()
                if op.completed_qty == 0:
                    op.completed_qty = op.planned_qty
            op.save()

            # Sync parent WorkOrder status & completed qty
            all_ops = list(wo.operations.all())
            if all(o.status == WorkOrderOperation.STATUS_COMPLETED for o in all_ops):
                wo.status = WorkOrder.STATUS_COMPLETED
                wo.completed_qty = min((o.completed_qty for o in all_ops), default=wo.planned_qty)
                wo.completed_at = timezone.now()
                wo.hold_reason = ""
            elif any(o.status == WorkOrderOperation.STATUS_ON_HOLD for o in all_ops):
                wo.status = WorkOrder.STATUS_ON_HOLD
                hold_op = next(o for o in all_ops if o.status == WorkOrderOperation.STATUS_ON_HOLD)
                wo.hold_reason = f"{hold_op.name}: {hold_op.hold_reason}"
            elif any(o.status in (WorkOrderOperation.STATUS_IN_PROGRESS, WorkOrderOperation.STATUS_COMPLETED) for o in all_ops):
                wo.status = WorkOrder.STATUS_IN_PROGRESS
                wo.hold_reason = ""
                if all_ops:
                    wo.completed_qty = all_ops[-1].completed_qty
            wo.save()

            log_audit(
                actor=request.user,
                module="production",
                entity_type="WorkOrderOperation",
                entity_id=op.id,
                entity_label=f"{wo.wo_number} / {op.name}",
                action="UPDATE_OPERATION",
                previous_state=prev,
                new_state=op.status,
                reason=op.hold_reason,
                project_id=wo.project_id,
                sales_order_id=wo.sales_order_id,
                details={"completed_qty": str(op.completed_qty), "labor_hours": str(op.labor_hours)},
            )
        return Response(WorkOrderOperationSerializer(op).data)
