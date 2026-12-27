from rest_framework import serializers

from .models import Invoice, Payment


class PaymentSerializer(serializers.ModelSerializer):
    recorded_by_name = serializers.CharField(source="recorded_by.username", default="", read_only=True)
    invoice_number = serializers.CharField(source="invoice.invoice_number", read_only=True)

    class Meta:
        model = Payment
        fields = [
            "id",
            "invoice",
            "invoice_number",
            "amount_inr",
            "payment_date",
            "method",
            "reference_no",
            "notes",
            "recorded_by_name",
            "created_at",
        ]
        read_only_fields = ["recorded_by"]


class InvoiceSerializer(serializers.ModelSerializer):
    order_number = serializers.CharField(source="sales_order.order_number", read_only=True)
    project_code = serializers.CharField(source="project.project_code", read_only=True)
    customer_name = serializers.CharField(source="sales_order.customer.name", read_only=True)
    customer = serializers.IntegerField(source="sales_order.customer_id", read_only=True)
    unit_code = serializers.CharField(source="sales_order.unit.code", read_only=True)
    open_balance_inr = serializers.DecimalField(max_digits=14, decimal_places=2, read_only=True)
    payments = PaymentSerializer(many=True, read_only=True)

    class Meta:
        model = Invoice
        fields = [
            "id",
            "invoice_number",
            "sales_order",
            "order_number",
            "project",
            "project_code",
            "customer_name",
            "customer",
            "unit_code",
            "shipment",
            "billed_qty",
            "subtotal_inr",
            "gst_rate_pct",
            "gst_amount_inr",
            "total_amount_inr",
            "paid_amount_inr",
            "open_balance_inr",
            "status",
            "is_demo_invoice",
            "external_accounting_note",
            "issued_date",
            "due_date",
            "notes",
            "payments",
            "created_at",
        ]
        read_only_fields = [
            "invoice_number",
            "project",
            "subtotal_inr",
            "gst_amount_inr",
            "total_amount_inr",
            "paid_amount_inr",
            "status",
            "is_demo_invoice",
            "external_accounting_note",
        ]
