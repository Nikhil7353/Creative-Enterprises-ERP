from decimal import Decimal
from django.conf import settings
from django.core.validators import MinValueValidator
from django.db import models
from django.utils import timezone

from core.models import get_effective_today
from logistics.models import Shipment
from projects.models import Project
from sales.models import SalesOrder


class Invoice(models.Model):
    STATUS_ISSUED = "Issued"
    STATUS_PARTIALLY_PAID = "Partially Paid"
    STATUS_PAID = "Paid"
    STATUS_CHOICES = [
        (STATUS_ISSUED, "Issued"),
        (STATUS_PARTIALLY_PAID, "Partially Paid"),
        (STATUS_PAID, "Paid"),
    ]

    invoice_number = models.CharField(max_length=32, unique=True)
    sales_order = models.ForeignKey(SalesOrder, on_delete=models.PROTECT, related_name="invoices")
    project = models.ForeignKey(Project, on_delete=models.PROTECT, related_name="invoices")
    shipment = models.ForeignKey(Shipment, null=True, blank=True, on_delete=models.SET_NULL, related_name="invoices")
    billed_qty = models.DecimalField(max_digits=14, decimal_places=3, validators=[MinValueValidator(Decimal("0.001"))])
    subtotal_inr = models.DecimalField(max_digits=14, decimal_places=2, validators=[MinValueValidator(Decimal("0.01"))])
    gst_rate_pct = models.DecimalField(max_digits=5, decimal_places=2, default=Decimal("18.00"))
    gst_amount_inr = models.DecimalField(max_digits=14, decimal_places=2, default=Decimal("0.00"))
    total_amount_inr = models.DecimalField(max_digits=14, decimal_places=2, validators=[MinValueValidator(Decimal("0.01"))])
    paid_amount_inr = models.DecimalField(max_digits=14, decimal_places=2, default=Decimal("0.00"))
    status = models.CharField(max_length=24, choices=STATUS_CHOICES, default=STATUS_ISSUED, db_index=True)
    is_demo_invoice = models.BooleanField(default=True)
    external_accounting_note = models.CharField(
        max_length=255,
        default="DEMO INVOICE — Simulated External Accounting (No live Tally / GST E-Invoice sync)",
    )
    issued_date = models.DateField(default=get_effective_today)
    due_date = models.DateField(null=True, blank=True)
    notes = models.TextField(blank=True)
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL, related_name="+")
    created_at = models.DateTimeField(default=timezone.now)
    is_demo = models.BooleanField(default=True, db_index=True)

    class Meta:
        ordering = ["-created_at", "-id"]

    def __str__(self) -> str:
        return f"{self.invoice_number} (INR {self.total_amount_inr})"

    @property
    def open_balance_inr(self) -> Decimal:
        return max(Decimal("0.00"), self.total_amount_inr - self.paid_amount_inr)


class Payment(models.Model):
    METHOD_CHOICES = [
        ("NEFT", "NEFT"),
        ("RTGS", "RTGS"),
        ("UPI", "UPI"),
        ("Cheque", "Cheque"),
    ]

    invoice = models.ForeignKey(Invoice, on_delete=models.PROTECT, related_name="payments")
    amount_inr = models.DecimalField(max_digits=14, decimal_places=2, validators=[MinValueValidator(Decimal("0.01"))])
    payment_date = models.DateField(default=get_effective_today)
    method = models.CharField(max_length=24, choices=METHOD_CHOICES, default="NEFT")
    reference_no = models.CharField(max_length=80, blank=True)
    notes = models.TextField(blank=True)
    recorded_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL, related_name="+")
    created_at = models.DateTimeField(default=timezone.now)
    is_demo = models.BooleanField(default=True, db_index=True)

    class Meta:
        ordering = ["-payment_date", "-id"]
