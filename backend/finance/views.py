from datetime import timedelta
from decimal import Decimal
from django.db import transaction
from django.db.models import Sum
from rest_framework import status, viewsets
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response

from core.models import ROLE_FINANCE, ROLE_OWNER, get_effective_today
from core.permissions import RoleRequiredPermission
from core.services import check_idempotency, log_audit, save_idempotency
from logistics.models import Shipment
from sales.models import SalesOrder
from .models import Invoice, Payment
from .serializers import InvoiceSerializer, PaymentSerializer


def _next_invoice_number() -> str:
    year = get_effective_today().year
    prefix = f"INV-DEMO-{year}-"
    idx = Invoice.objects.filter(invoice_number__startswith=prefix).count() + 1
    while Invoice.objects.filter(invoice_number=f"{prefix}{idx:03d}").exists():
        idx += 1
    return f"{prefix}{idx:03d}"


class InvoiceViewSet(viewsets.ModelViewSet):
    queryset = Invoice.objects.select_related("sales_order", "sales_order__customer", "sales_order__unit", "project", "shipment").prefetch_related("payments__recorded_by").all()
    serializer_class = InvoiceSerializer
    permission_classes = [RoleRequiredPermission]
    allowed_roles = [ROLE_OWNER, ROLE_FINANCE]
    filterset_fields = ["sales_order", "project", "status"]
    search_fields = ["invoice_number", "sales_order__order_number", "sales_order__customer__name"]

    def create(self, request, *args, **kwargs):
        idem_key, cached = check_idempotency(request)
        if cached is not None:
            return Response(cached[1], status=cached[0])

        with transaction.atomic():
            order = SalesOrder.objects.select_for_update().filter(pk=request.data.get("sales_order")).first()
            if not order:
                raise ValidationError({"sales_order": "Sales order not found."})
            total_shipped = Shipment.objects.filter(sales_order=order).aggregate(s=Sum("shipped_qty"))["s"] or Decimal("0.000")
            already_billed = Invoice.objects.filter(sales_order=order).aggregate(s=Sum("billed_qty"))["s"] or Decimal("0.000")
            billable_qty = max(Decimal("0.000"), total_shipped - already_billed)

            billed_qty = Decimal(str(request.data.get("billed_qty") or billable_qty))
            if billed_qty <= 0:
                raise ValidationError({"billed_qty": "Billed quantity must be greater than zero."})
            if billed_qty > billable_qty:
                raise ValidationError({
                    "billed_qty": f"Duplicate or unshipped invoicing blocked: attempted {billed_qty} {order.unit.code}, but only {billable_qty} {order.unit.code} shipped units remain unbilled."
                })

            unit_price = (order.selling_price_inr / order.quantity)
            subtotal = (unit_price * billed_qty).quantize(Decimal("0.01"))
            gst_rate = Decimal(str(request.data.get("gst_rate_pct") or "18.00"))
            gst_amt = (subtotal * gst_rate / Decimal("100.00")).quantize(Decimal("0.01"))
            total_amt = subtotal + gst_amt

            today = get_effective_today()
            due_date = request.data.get("due_date") or (today + timedelta(days=15)).isoformat()
            shipment = Shipment.objects.filter(pk=request.data.get("shipment"), sales_order=order).first() if request.data.get("shipment") else None

            inv = Invoice.objects.create(
                invoice_number=_next_invoice_number(),
                sales_order=order,
                project=order.project,
                shipment=shipment,
                billed_qty=billed_qty,
                subtotal_inr=subtotal,
                gst_rate_pct=gst_rate,
                gst_amount_inr=gst_amt,
                total_amount_inr=total_amt,
                issued_date=today,
                due_date=due_date,
                notes=request.data.get("notes", ""),
                created_by=request.user,
            )
            log_audit(
                actor=request.user,
                module="finance",
                entity_type="Invoice",
                entity_id=inv.id,
                entity_label=inv.invoice_number,
                action="CREATE_DEMO_INVOICE",
                new_state=f"INR {inv.total_amount_inr} ({billed_qty} {order.unit.code})",
                project_id=order.project_id,
                sales_order_id=order.id,
            )
        data = InvoiceSerializer(inv).data
        save_idempotency(idem_key, request.path, request.user, status.HTTP_201_CREATED, data)
        return Response(data, status=status.HTTP_201_CREATED)


class PaymentViewSet(viewsets.ModelViewSet):
    queryset = Payment.objects.select_related("invoice", "invoice__sales_order", "recorded_by").all()
    serializer_class = PaymentSerializer
    permission_classes = [RoleRequiredPermission]
    allowed_roles = [ROLE_OWNER, ROLE_FINANCE]
    filterset_fields = ["invoice", "method"]

    def create(self, request, *args, **kwargs):
        idem_key, cached = check_idempotency(request)
        if cached is not None:
            return Response(cached[1], status=cached[0])

        with transaction.atomic():
            inv = Invoice.objects.select_for_update(of=("self",)).select_related("sales_order").filter(pk=request.data.get("invoice")).first()
            if not inv:
                raise ValidationError({"invoice": "Invoice not found."})
            try:
                amount = Decimal(str(request.data.get("amount_inr", "0")))
            except Exception as exc:
                raise ValidationError({"amount_inr": "Invalid payment amount."}) from exc
            if amount <= 0:
                raise ValidationError({"amount_inr": "Payment amount must be greater than zero."})
            if amount > inv.open_balance_inr:
                raise ValidationError({
                    "amount_inr": f"Overpayment blocked: amount INR {amount} exceeds invoice open balance INR {inv.open_balance_inr}."
                })

            payment = Payment.objects.create(
                invoice=inv,
                amount_inr=amount,
                payment_date=request.data.get("payment_date") or get_effective_today(),
                method=request.data.get("method", "NEFT"),
                reference_no=request.data.get("reference_no", ""),
                notes=request.data.get("notes", ""),
                recorded_by=request.user,
            )
            prev_status = inv.status
            inv.paid_amount_inr += amount
            if inv.open_balance_inr == Decimal("0.00"):
                inv.status = Invoice.STATUS_PAID
            else:
                inv.status = Invoice.STATUS_PARTIALLY_PAID
            inv.save()

            log_audit(
                actor=request.user,
                module="finance",
                entity_type="Payment",
                entity_id=payment.id,
                entity_label=f"{inv.invoice_number} Payment",
                action="RECORD_PAYMENT",
                previous_state=prev_status,
                new_state=f"{inv.status} (Paid INR {inv.paid_amount_inr} / {inv.total_amount_inr})",
                project_id=inv.project_id,
                sales_order_id=inv.sales_order_id,
                details={"amount_inr": str(amount), "method": payment.method, "reference_no": payment.reference_no},
            )
        data = PaymentSerializer(payment).data
        save_idempotency(idem_key, request.path, request.user, status.HTTP_201_CREATED, data)
        return Response(data, status=status.HTTP_201_CREATED)
