from decimal import Decimal
from django.conf import settings
from django.core.validators import MinValueValidator
from django.db import models
from django.utils import timezone

from inventory.models import MaterialAlert
from masters.models import Item, StoreLocation, Unit, Vendor
from projects.models import Project
from sales.models import SalesOrder


class PurchaseRequest(models.Model):
    STATUS_DRAFT = "Draft"
    STATUS_APPROVED = "Approved"
    STATUS_CONVERTED = "Converted to PO"
    STATUS_CANCELLED = "Cancelled"
    STATUS_CHOICES = [
        (STATUS_DRAFT, "Draft"),
        (STATUS_APPROVED, "Approved"),
        (STATUS_CONVERTED, "Converted to PO"),
        (STATUS_CANCELLED, "Cancelled"),
    ]

    pr_number = models.CharField(max_length=32, unique=True)
    item = models.ForeignKey(Item, on_delete=models.PROTECT, related_name="purchase_requests")
    unit = models.ForeignKey(Unit, on_delete=models.PROTECT, related_name="+")
    requested_qty = models.DecimalField(max_digits=14, decimal_places=3, validators=[MinValueValidator(Decimal("0.001"))])
    project = models.ForeignKey(Project, null=True, blank=True, on_delete=models.SET_NULL, related_name="purchase_requests")
    sales_order = models.ForeignKey(SalesOrder, null=True, blank=True, on_delete=models.SET_NULL, related_name="purchase_requests")
    source_alert = models.ForeignKey(MaterialAlert, null=True, blank=True, on_delete=models.SET_NULL, related_name="purchase_requests")
    preferred_vendor = models.ForeignKey(Vendor, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    needed_by_date = models.DateField(null=True, blank=True)
    reason = models.TextField(blank=True)
    status = models.CharField(max_length=24, choices=STATUS_CHOICES, default=STATUS_DRAFT, db_index=True)
    requested_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL, related_name="+")
    approved_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    approved_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(default=timezone.now)
    is_demo = models.BooleanField(default=True, db_index=True)

    class Meta:
        ordering = ["-created_at", "-id"]

    def __str__(self) -> str:
        return f"{self.pr_number} ({self.item.code} x {self.requested_qty} {self.unit.code})"


class PurchaseOrder(models.Model):
    STATUS_DRAFT = "Draft"
    STATUS_ISSUED = "Issued"
    STATUS_PARTIALLY_RECEIVED = "Partially Received"
    STATUS_RECEIVED = "Received"
    STATUS_CANCELLED = "Cancelled"
    STATUS_CHOICES = [
        (STATUS_DRAFT, "Draft"),
        (STATUS_ISSUED, "Issued"),
        (STATUS_PARTIALLY_RECEIVED, "Partially Received"),
        (STATUS_RECEIVED, "Received"),
        (STATUS_CANCELLED, "Cancelled"),
    ]

    po_number = models.CharField(max_length=32, unique=True)
    vendor = models.ForeignKey(Vendor, on_delete=models.PROTECT, related_name="purchase_orders")
    project = models.ForeignKey(Project, null=True, blank=True, on_delete=models.SET_NULL, related_name="purchase_orders")
    source_pr = models.ForeignKey(PurchaseRequest, null=True, blank=True, on_delete=models.SET_NULL, related_name="purchase_orders")
    promised_date = models.DateField(null=True, blank=True)
    status = models.CharField(max_length=24, choices=STATUS_CHOICES, default=STATUS_ISSUED, db_index=True)
    notes = models.TextField(blank=True)
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL, related_name="+")
    created_at = models.DateTimeField(default=timezone.now)
    is_demo = models.BooleanField(default=True, db_index=True)

    class Meta:
        ordering = ["-created_at", "-id"]

    def __str__(self) -> str:
        return f"{self.po_number} - {self.vendor.name} ({self.status})"


class PurchaseOrderLine(models.Model):
    purchase_order = models.ForeignKey(PurchaseOrder, on_delete=models.CASCADE, related_name="lines")
    item = models.ForeignKey(Item, on_delete=models.PROTECT, related_name="po_lines")
    unit = models.ForeignKey(Unit, on_delete=models.PROTECT, related_name="+")
    ordered_qty = models.DecimalField(max_digits=14, decimal_places=3, validators=[MinValueValidator(Decimal("0.001"))])
    received_qty = models.DecimalField(max_digits=14, decimal_places=3, default=Decimal("0.000"))
    unit_price_inr = models.DecimalField(max_digits=14, decimal_places=2, default=Decimal("0.00"))
    sales_order = models.ForeignKey(SalesOrder, null=True, blank=True, on_delete=models.SET_NULL, related_name="po_lines")
    is_demo = models.BooleanField(default=True, db_index=True)

    class Meta:
        ordering = ["id"]

    @property
    def open_qty(self) -> Decimal:
        return max(Decimal("0.000"), self.ordered_qty - self.received_qty)


class GoodsReceipt(models.Model):
    grn_number = models.CharField(max_length=32, unique=True)
    purchase_order = models.ForeignKey(PurchaseOrder, on_delete=models.PROTECT, related_name="receipts")
    store_location = models.ForeignKey(StoreLocation, on_delete=models.PROTECT, related_name="+")
    received_at = models.DateTimeField(default=timezone.now)
    received_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL, related_name="+")
    notes = models.TextField(blank=True)
    is_demo = models.BooleanField(default=True, db_index=True)

    class Meta:
        ordering = ["-received_at", "-id"]


class GoodsReceiptLine(models.Model):
    goods_receipt = models.ForeignKey(GoodsReceipt, on_delete=models.CASCADE, related_name="lines")
    po_line = models.ForeignKey(PurchaseOrderLine, on_delete=models.PROTECT, related_name="receipt_lines")
    item = models.ForeignKey(Item, on_delete=models.PROTECT, related_name="+")
    accepted_qty = models.DecimalField(max_digits=14, decimal_places=3, validators=[MinValueValidator(Decimal("0.001"))])
    rejected_qty = models.DecimalField(max_digits=14, decimal_places=3, default=Decimal("0.000"))
    is_demo = models.BooleanField(default=True, db_index=True)
