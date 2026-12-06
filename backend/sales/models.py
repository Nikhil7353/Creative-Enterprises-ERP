from decimal import Decimal
from django.conf import settings
from django.core.validators import MinValueValidator
from django.db import models
from django.utils import timezone

from masters.models import Customer, Item, Product, Unit
from projects.models import Project, Requirement


class Quotation(models.Model):
    STATUS_DRAFT = "Draft"
    STATUS_SUBMITTED = "Submitted"
    STATUS_APPROVED = "Approved"
    STATUS_ACCEPTED = "Accepted"
    STATUS_SUPERSEDED = "Superseded"
    STATUS_REJECTED = "Rejected"
    STATUS_CHOICES = [
        (STATUS_DRAFT, "Draft"),
        (STATUS_SUBMITTED, "Submitted"),
        (STATUS_APPROVED, "Approved"),
        (STATUS_ACCEPTED, "Accepted"),
        (STATUS_SUPERSEDED, "Superseded"),
        (STATUS_REJECTED, "Rejected"),
    ]

    quote_number = models.CharField(max_length=32, db_index=True)
    version = models.PositiveIntegerField(default=1)
    project = models.ForeignKey(Project, on_delete=models.CASCADE, related_name="quotations")
    requirement = models.ForeignKey(Requirement, null=True, blank=True, on_delete=models.SET_NULL, related_name="quotations")
    customer = models.ForeignKey(Customer, on_delete=models.PROTECT, related_name="quotations")
    product = models.ForeignKey(Product, null=True, blank=True, on_delete=models.SET_NULL, related_name="quotations")
    title = models.CharField(max_length=200)
    quantity = models.DecimalField(max_digits=14, decimal_places=3, validators=[MinValueValidator(Decimal("0.001"))])
    unit = models.ForeignKey(Unit, on_delete=models.PROTECT, related_name="+")
    dimensions = models.CharField(max_length=160, blank=True)
    load_capacity = models.CharField(max_length=120, blank=True)
    finish = models.CharField(max_length=160, blank=True)
    wheel_details = models.CharField(max_length=200, blank=True)
    estimated_material_cost_inr = models.DecimalField(max_digits=14, decimal_places=2, default=Decimal("0.00"), validators=[MinValueValidator(Decimal("0.00"))])
    estimated_labor_cost_inr = models.DecimalField(max_digits=14, decimal_places=2, default=Decimal("0.00"), validators=[MinValueValidator(Decimal("0.00"))])
    estimated_outside_processing_cost_inr = models.DecimalField(max_digits=14, decimal_places=2, default=Decimal("0.00"), validators=[MinValueValidator(Decimal("0.00"))])
    selling_price_inr = models.DecimalField(max_digits=14, decimal_places=2, validators=[MinValueValidator(Decimal("0.01"))])
    promised_delivery_date = models.DateField(null=True, blank=True)
    status = models.CharField(max_length=24, choices=STATUS_CHOICES, default=STATUS_DRAFT, db_index=True)
    notes = models.TextField(blank=True)
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL, related_name="+")
    approved_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    approved_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(default=timezone.now)
    is_demo = models.BooleanField(default=True, db_index=True)

    class Meta:
        unique_together = ("quote_number", "version")
        ordering = ["-created_at", "-version"]

    def __str__(self) -> str:
        return f"{self.quote_number} v{self.version} ({self.status})"

    @property
    def total_estimated_cost_inr(self) -> Decimal:
        return (
            self.estimated_material_cost_inr
            + self.estimated_labor_cost_inr
            + self.estimated_outside_processing_cost_inr
        )


class SalesOrder(models.Model):
    STATUS_CONFIRMED = "Confirmed"
    STATUS_IN_PRODUCTION = "In Production"
    STATUS_READY = "Ready for Dispatch"
    STATUS_PARTIALLY_SHIPPED = "Partially Shipped"
    STATUS_DISPATCHED = "Dispatched"
    STATUS_COMPLETED = "Completed"
    STATUS_CANCELLED = "Cancelled"
    STATUS_CHOICES = [
        (STATUS_CONFIRMED, "Confirmed"),
        (STATUS_IN_PRODUCTION, "In Production"),
        (STATUS_READY, "Ready for Dispatch"),
        (STATUS_PARTIALLY_SHIPPED, "Partially Shipped"),
        (STATUS_DISPATCHED, "Dispatched"),
        (STATUS_COMPLETED, "Completed"),
        (STATUS_CANCELLED, "Cancelled"),
    ]

    order_number = models.CharField(max_length=32, unique=True)
    source_quotation = models.OneToOneField(
        Quotation,
        null=True,
        blank=True,
        on_delete=models.PROTECT,
        related_name="converted_order",
    )
    project = models.ForeignKey(Project, on_delete=models.PROTECT, related_name="sales_orders")
    customer = models.ForeignKey(Customer, on_delete=models.PROTECT, related_name="sales_orders")
    product = models.ForeignKey(Product, null=True, blank=True, on_delete=models.SET_NULL, related_name="sales_orders")
    title = models.CharField(max_length=200)
    quantity = models.DecimalField(max_digits=14, decimal_places=3, validators=[MinValueValidator(Decimal("0.001"))])
    unit = models.ForeignKey(Unit, on_delete=models.PROTECT, related_name="+")
    committed_delivery_date = models.DateField(null=True, blank=True)
    selling_price_inr = models.DecimalField(max_digits=14, decimal_places=2, validators=[MinValueValidator(Decimal("0.01"))])
    specs_snapshot = models.JSONField(default=dict, blank=True)
    cost_estimate_snapshot = models.JSONField(default=dict, blank=True)
    status = models.CharField(max_length=32, choices=STATUS_CHOICES, default=STATUS_CONFIRMED, db_index=True)
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL, related_name="+")
    created_at = models.DateTimeField(default=timezone.now)
    is_demo = models.BooleanField(default=True, db_index=True)

    class Meta:
        ordering = ["-created_at", "-id"]

    def __str__(self) -> str:
        return f"{self.order_number} - {self.title} ({self.quantity} {self.unit.code})"


class BOM(models.Model):
    STATUS_DRAFT = "Draft"
    STATUS_APPROVED = "Approved"
    STATUS_ARCHIVED = "Archived"
    STATUS_CHOICES = [
        (STATUS_DRAFT, "Draft"),
        (STATUS_APPROVED, "Approved"),
        (STATUS_ARCHIVED, "Archived"),
    ]

    bom_code = models.CharField(max_length=40, db_index=True)
    version = models.PositiveIntegerField(default=1)
    product = models.ForeignKey(Product, null=True, blank=True, on_delete=models.SET_NULL, related_name="boms")
    sales_order = models.ForeignKey(SalesOrder, null=True, blank=True, on_delete=models.CASCADE, related_name="boms")
    title = models.CharField(max_length=200)
    status = models.CharField(max_length=24, choices=STATUS_CHOICES, default=STATUS_DRAFT, db_index=True)
    notes = models.TextField(blank=True)
    approved_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    approved_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(default=timezone.now)
    is_demo = models.BooleanField(default=True, db_index=True)

    class Meta:
        unique_together = ("bom_code", "version")
        ordering = ["-version", "-id"]

    def __str__(self) -> str:
        return f"{self.bom_code} v{self.version} ({self.status})"


class BOMLine(models.Model):
    bom = models.ForeignKey(BOM, on_delete=models.CASCADE, related_name="lines")
    item = models.ForeignKey(Item, on_delete=models.PROTECT, related_name="bom_lines")
    qty_per_unit = models.DecimalField(max_digits=14, decimal_places=3, validators=[MinValueValidator(Decimal("0.001"))])
    unit = models.ForeignKey(Unit, on_delete=models.PROTECT, related_name="+")
    operation_step = models.CharField(max_length=64, default="Cutting")
    notes = models.CharField(max_length=200, blank=True)
    is_demo = models.BooleanField(default=True, db_index=True)

    class Meta:
        ordering = ["id"]

    def clean(self):
        from django.core.exceptions import ValidationError as DjangoValidationError
        if self.item_id and self.unit_id and self.item.unit_id != self.unit_id:
            raise DjangoValidationError(f"BOM line unit ({self.unit.code}) must match item unit ({self.item.unit.code}).")


class BOMOperation(models.Model):
    bom = models.ForeignKey(BOM, on_delete=models.CASCADE, related_name="operations")
    sequence = models.PositiveIntegerField(default=10)
    name = models.CharField(max_length=100)
    estimated_hours = models.DecimalField(max_digits=10, decimal_places=2, default=Decimal("1.00"))
    labor_rate_inr = models.DecimalField(max_digits=12, decimal_places=2, default=Decimal("450.00"))
    is_outside_processing = models.BooleanField(default=False)
    estimated_outside_cost_inr = models.DecimalField(max_digits=14, decimal_places=2, default=Decimal("0.00"))
    instructions = models.TextField(blank=True)
    is_demo = models.BooleanField(default=True, db_index=True)

    class Meta:
        ordering = ["sequence", "id"]
