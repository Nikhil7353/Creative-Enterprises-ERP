from decimal import Decimal
from django.db.models import Sum

from quality.models import QCInspection
from sales.models import SalesOrder
from .models import Shipment


def get_order_dispatch_summary(sales_order: SalesOrder) -> dict:
    qc_accepted_qty = (
        QCInspection.objects.filter(sales_order=sales_order).aggregate(s=Sum("accepted_qty"))["s"]
        or Decimal("0.000")
    )
    shipped_qty = (
        Shipment.objects.filter(sales_order=sales_order).aggregate(s=Sum("shipped_qty"))["s"]
        or Decimal("0.000")
    )
    ready_to_ship_qty = max(Decimal("0.000"), qc_accepted_qty - shipped_qty)
    open_order_qty = max(Decimal("0.000"), sales_order.quantity - shipped_qty)
    return {
        "order_qty": str(sales_order.quantity),
        "qc_accepted_qty": str(qc_accepted_qty),
        "shipped_qty": str(shipped_qty),
        "ready_to_ship_qty": str(ready_to_ship_qty),
        "open_order_qty": str(open_order_qty),
        "shipments": [
            {
                "id": s.id,
                "shipment_number": s.shipment_number,
                "shipped_qty": str(s.shipped_qty),
                "vehicle_no": s.vehicle_no,
                "lr_number": s.lr_number,
                "carrier_name": s.carrier_name,
                "status": s.status,
                "dispatched_by_name": s.dispatched_by.username if s.dispatched_by else "",
                "dispatched_at": s.dispatched_at.isoformat(),
                "notes": s.notes,
            }
            for s in Shipment.objects.filter(sales_order=sales_order).select_related("dispatched_by")
        ],
    }
