from decimal import Decimal
from django.db.models import Sum

from inventory.models import StockMovement
from logistics.models import Shipment
from production.models import WorkOrder, WorkOrderOperation
from sales.models import SalesOrder
from .models import Invoice


def get_order_finance_summary(sales_order: SalesOrder) -> dict:
    shipped_qty = Shipment.objects.filter(sales_order=sales_order).aggregate(s=Sum("shipped_qty"))["s"] or Decimal("0.000")
    invoices = list(Invoice.objects.filter(sales_order=sales_order).prefetch_related("payments"))
    billed_qty = sum((inv.billed_qty for inv in invoices), Decimal("0.000"))
    billable_qty = max(Decimal("0.000"), shipped_qty - billed_qty)

    total_invoiced = sum((inv.total_amount_inr for inv in invoices), Decimal("0.00"))
    total_subtotal_invoiced = sum((inv.subtotal_inr for inv in invoices), Decimal("0.00"))
    total_paid = sum((inv.paid_amount_inr for inv in invoices), Decimal("0.00"))
    open_balance = max(Decimal("0.00"), total_invoiced - total_paid)

    # Estimated costs from SalesOrder snapshot
    est = sales_order.cost_estimate_snapshot or {}
    est_material = Decimal(str(est.get("material_inr", "0.00")))
    est_labor = Decimal(str(est.get("labor_inr", "0.00")))
    est_outside = Decimal(str(est.get("outside_processing_inr", "0.00")))
    est_total = est_material + est_labor + est_outside

    # Actual posted costs from WorkOrder material consumption/scrap and operations
    wos = WorkOrder.objects.filter(sales_order=sales_order).exclude(status=WorkOrder.STATUS_CANCELLED)
    mat_mvs = StockMovement.objects.filter(
        work_order__in=wos,
        movement_type__in=[StockMovement.TYPE_CONSUMPTION, StockMovement.TYPE_SCRAP],
    ).select_related("item")
    actual_material = sum(
        (mv.quantity * mv.item.standard_cost_inr for mv in mat_mvs),
        Decimal("0.00"),
    ).quantize(Decimal("0.01"))

    ops = WorkOrderOperation.objects.filter(work_order__in=wos)
    actual_labor = sum(
        (op.labor_hours * op.labor_cost_rate_inr for op in ops),
        Decimal("0.00"),
    ).quantize(Decimal("0.01"))
    actual_outside = sum(
        (op.outside_processing_cost_inr for op in ops),
        Decimal("0.00"),
    ).quantize(Decimal("0.01"))
    actual_total = actual_material + actual_labor + actual_outside

    billing_complete = billed_qty >= sales_order.quantity and len(invoices) > 0
    costs_complete = actual_material > Decimal("0.00") and actual_labor > Decimal("0.00")
    margin_ready = billing_complete and costs_complete

    if margin_ready:
        margin_inr = (total_subtotal_invoiced - actual_total).quantize(Decimal("0.01"))
        margin_pct = (
            (margin_inr / total_subtotal_invoiced * Decimal("100")).quantize(Decimal("0.1"))
            if total_subtotal_invoiced > 0
            else Decimal("0.0")
        )
        margin_note = "Calculated on completed order billing (ex-GST) vs posted material, labor & outside-processing costs."
    else:
        missing = []
        if not billing_complete:
            missing.append(f"full order billing ({billed_qty} / {sales_order.quantity} {sales_order.unit.code} billed)")
        if actual_material <= 0:
            missing.append("material consumption cost entries")
        if actual_labor <= 0:
            missing.append("labor hours cost entries")
        margin_inr = None
        margin_pct = None
        margin_note = "Margin withheld until complete: " + ", ".join(missing) + "."

    return {
        "shipped_qty": str(shipped_qty),
        "billed_qty": str(billed_qty),
        "billable_qty": str(billable_qty),
        "total_invoiced_inr": str(total_invoiced),
        "total_paid_inr": str(total_paid),
        "open_balance_inr": str(open_balance),
        "cost_comparison": {
            "estimated_material_inr": str(est_material),
            "actual_material_inr": str(actual_material),
            "variance_material_inr": str((actual_material - est_material).quantize(Decimal("0.01"))),
            "estimated_labor_inr": str(est_labor),
            "actual_labor_inr": str(actual_labor),
            "variance_labor_inr": str((actual_labor - est_labor).quantize(Decimal("0.01"))),
            "estimated_outside_inr": str(est_outside),
            "actual_outside_inr": str(actual_outside),
            "variance_outside_inr": str((actual_outside - est_outside).quantize(Decimal("0.01"))),
            "estimated_total_inr": str(est_total),
            "actual_total_inr": str(actual_total),
            "variance_total_inr": str((actual_total - est_total).quantize(Decimal("0.01"))),
        },
        "margin_ready": margin_ready,
        "margin_inr": str(margin_inr) if margin_inr is not None else None,
        "margin_pct": str(margin_pct) if margin_pct is not None else None,
        "margin_note": margin_note,
        "invoices": [
            {
                "id": inv.id,
                "invoice_number": inv.invoice_number,
                "billed_qty": str(inv.billed_qty),
                "subtotal_inr": str(inv.subtotal_inr),
                "gst_amount_inr": str(inv.gst_amount_inr),
                "total_amount_inr": str(inv.total_amount_inr),
                "paid_amount_inr": str(inv.paid_amount_inr),
                "open_balance_inr": str(inv.open_balance_inr),
                "status": inv.status,
                "is_demo_invoice": inv.is_demo_invoice,
                "external_accounting_note": inv.external_accounting_note,
                "issued_date": inv.issued_date.isoformat(),
                "due_date": inv.due_date.isoformat() if inv.due_date else None,
                "payments": [
                    {
                        "id": p.id,
                        "amount_inr": str(p.amount_inr),
                        "payment_date": p.payment_date.isoformat(),
                        "method": p.method,
                        "reference_no": p.reference_no,
                    }
                    for p in inv.payments.all()
                ],
            }
            for inv in invoices
        ],
    }
