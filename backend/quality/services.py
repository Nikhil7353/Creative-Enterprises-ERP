from decimal import Decimal
from django.db.models import Sum

from production.models import WorkOrder
from sales.models import SalesOrder
from .models import QCInspection, ReworkItem


def get_order_qc_summary(sales_order: SalesOrder) -> dict:
    wos = WorkOrder.objects.filter(sales_order=sales_order).exclude(status=WorkOrder.STATUS_CANCELLED)
    produced_qty = wos.aggregate(s=Sum("completed_qty"))["s"] or Decimal("0.000")
    agg = QCInspection.objects.filter(sales_order=sales_order).aggregate(
        accepted=Sum("accepted_qty"),
        rejected=Sum("rejected_qty"),
    )
    initial_inspected = (
        QCInspection.objects.filter(sales_order=sales_order, is_reinspection=False).aggregate(s=Sum("inspected_qty"))["s"]
        or Decimal("0.000")
    )
    accepted_qty = agg["accepted"] or Decimal("0.000")
    open_rework_qty = Decimal("0.000")
    for rw in ReworkItem.objects.filter(sales_order=sales_order).exclude(status=ReworkItem.STATUS_CLOSED):
        open_rework_qty += rw.pending_reinspection_qty
    pending_qc_qty = max(Decimal("0.000"), produced_qty - initial_inspected)
    return {
        "order_qty": str(sales_order.quantity),
        "produced_qty": str(produced_qty),
        "initial_inspected_qty": str(initial_inspected),
        "pending_qc_qty": str(pending_qc_qty),
        "accepted_qty": str(accepted_qty),
        "open_rework_qty": str(open_rework_qty),
        "inspections": [
            {
                "id": q.id,
                "qc_number": q.qc_number,
                "work_order_id": q.work_order_id,
                "wo_number": q.work_order.wo_number,
                "inspected_qty": str(q.inspected_qty),
                "accepted_qty": str(q.accepted_qty),
                "rejected_qty": str(q.rejected_qty),
                "dimensions_ok": q.dimensions_ok,
                "finish_ok": q.finish_ok,
                "wheel_fitment_ok": q.wheel_fitment_ok,
                "defect_notes": q.defect_notes,
                "is_reinspection": q.is_reinspection,
                "inspector_name": q.inspector.username if q.inspector else "",
                "inspected_at": q.inspected_at.isoformat(),
            }
            for q in QCInspection.objects.filter(sales_order=sales_order).select_related("work_order", "inspector")
        ],
        "rework_items": [
            {
                "id": rw.id,
                "rework_number": rw.rework_number,
                "wo_number": rw.work_order.wo_number,
                "rework_qty": str(rw.rework_qty),
                "reinspected_qty": str(rw.reinspected_qty),
                "pending_reinspection_qty": str(rw.pending_reinspection_qty),
                "status": rw.status,
                "defect_notes": rw.defect_notes,
                "rework_notes": rw.rework_notes,
            }
            for rw in ReworkItem.objects.filter(sales_order=sales_order).select_related("work_order")
        ],
    }
