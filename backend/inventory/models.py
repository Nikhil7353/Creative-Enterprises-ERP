from decimal import Decimal
from django.conf import settings
from django.core.validators import MinValueValidator
from django.db import models
from django.utils import timezone

from masters.models import Item, StoreLocation, Unit
from production.models import WorkOrder
from sales.models import SalesOrder


class StockBalance(models.Model):
    item = models.ForeignKey(Item, on_delete=models.CASCADE, related_name="stock_balances")
    store_location = models.ForeignKey(StoreLocation, on_delete=models.CASCADE, related_name="stock_balances")
    quantity_on_hand = models.DecimalField(
        max_digits=14,
        decimal_places=3,
        default=Decimal("0.000"),
        validators=[MinValueValidator(Decimal("0.000"))],
    )
    updated_at = models.DateTimeField(auto_now=True)
    is_demo = models.BooleanField(default=True, db_index=True)

    class Meta:
        unique_together = ("item", "store_location")
        ordering = ["item__code", "store_location__code"]

    def __str__(self) -> str:
        return f"{self.item.code} @ {self.store_location.code}: {self.quantity_on_hand} {self.item.unit.code}"


class StockReservation(models.Model):
    STATUS_ACTIVE = "Active"
    STATUS_FULFILLED = "Fulfilled"
    STATUS_RELEASED = "Released"
    STATUS_CHOICES = [
        (STATUS_ACTIVE, "Active"),
        (STATUS_FULFILLED, "Fulfilled"),
        (STATUS_RELEASED, "Released"),
    ]

    sales_order = models.ForeignKey(SalesOrder, on_delete=models.CASCADE, related_name="stock_reservations")
    item = models.ForeignKey(Item, on_delete=models.PROTECT, related_name="reservations")
    store_location = models.ForeignKey(StoreLocation, on_delete=models.PROTECT, related_name="reservations")
    reserved_qty = models.DecimalField(
        max_digits=14,
        decimal_places=3,
        validators=[MinValueValidator(Decimal("0.001"))],
    )
    issued_qty = models.DecimalField(
        max_digits=14,
        decimal_places=3,
        default=Decimal("0.000"),
        validators=[MinValueValidator(Decimal("0.000"))],
    )
    status = models.CharField(max_length=24, choices=STATUS_CHOICES, default=STATUS_ACTIVE, db_index=True)
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL, related_name="+")
    created_at = models.DateTimeField(default=timezone.now)
    updated_at = models.DateTimeField(auto_now=True)
    is_demo = models.BooleanField(default=True, db_index=True)

    class Meta:
        ordering = ["-created_at"]

    @property
    def remaining_reserved_qty(self) -> Decimal:
        if self.status != self.STATUS_ACTIVE:
            return Decimal("0.000")
        return max(Decimal("0.000"), self.reserved_qty - self.issued_qty)


class StockMovement(models.Model):
    TYPE_RECEIPT = "RECEIPT"
    TYPE_ISSUE = "ISSUE"
    TYPE_CONSUMPTION = "CONSUMPTION"
    TYPE_SCRAP = "SCRAP"
    TYPE_RETURN = "RETURN"
    TYPE_ADJUSTMENT = "ADJUSTMENT"
    TYPE_CHOICES = [
        (TYPE_RECEIPT, "Receipt into Stores"),
        (TYPE_ISSUE, "Issue to Work Order"),
        (TYPE_CONSUMPTION, "Shop Floor Consumption"),
        (TYPE_SCRAP, "Shop Floor Scrap"),
        (TYPE_RETURN, "Return to Stores"),
        (TYPE_ADJUSTMENT, "Physical Count Adjustment"),
    ]

    movement_type = models.CharField(max_length=20, choices=TYPE_CHOICES, db_index=True)
    item = models.ForeignKey(Item, on_delete=models.PROTECT, related_name="movements")
    quantity = models.DecimalField(
        max_digits=14,
        decimal_places=3,
        validators=[MinValueValidator(Decimal("0.001"))],
    )
    unit = models.ForeignKey(Unit, on_delete=models.PROTECT, related_name="+")
    from_location = models.ForeignKey(StoreLocation, null=True, blank=True, on_delete=models.PROTECT, related_name="outgoing_movements")
    to_location = models.ForeignKey(StoreLocation, null=True, blank=True, on_delete=models.PROTECT, related_name="incoming_movements")
    work_order = models.ForeignKey(WorkOrder, null=True, blank=True, on_delete=models.PROTECT, related_name="stock_movements")
    sales_order = models.ForeignKey(SalesOrder, null=True, blank=True, on_delete=models.PROTECT, related_name="stock_movements")
    reference_number = models.CharField(max_length=64, blank=True)
    reason = models.TextField(blank=True)
    adjustment_direction = models.CharField(max_length=16, blank=True)
    approved_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL, related_name="+")
    created_at = models.DateTimeField(default=timezone.now, db_index=True)
    idempotency_key = models.CharField(max_length=128, null=True, blank=True, unique=True)
    is_demo = models.BooleanField(default=True, db_index=True)

    class Meta:
        ordering = ["-created_at", "-id"]

    def __str__(self) -> str:
        return f"{self.movement_type} {self.quantity} {self.unit.code} {self.item.code}"


class StockAdjustmentRequest(models.Model):
    DIR_INCREASE = "INCREASE"
    DIR_DECREASE = "DECREASE"
    DIR_CHOICES = [
        (DIR_INCREASE, "Increase Stock (+)"),
        (DIR_DECREASE, "Decrease Stock (-)"),
    ]

    STATUS_PENDING = "Pending"
    STATUS_APPROVED = "Approved"
    STATUS_REJECTED = "Rejected"
    STATUS_CHOICES = [
        (STATUS_PENDING, "Pending Authorization"),
        (STATUS_APPROVED, "Approved & Posted"),
        (STATUS_REJECTED, "Rejected"),
    ]

    item = models.ForeignKey(Item, on_delete=models.PROTECT, related_name="adjustment_requests")
    store_location = models.ForeignKey(StoreLocation, on_delete=models.PROTECT, related_name="+")
    direction = models.CharField(max_length=16, choices=DIR_CHOICES)
    quantity = models.DecimalField(max_digits=14, decimal_places=3, validators=[MinValueValidator(Decimal("0.001"))])
    reason = models.TextField()
    status = models.CharField(max_length=24, choices=STATUS_CHOICES, default=STATUS_PENDING)
    requested_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL, related_name="+")
    approved_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    approved_at = models.DateTimeField(null=True, blank=True)
    posted_movement = models.OneToOneField(StockMovement, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    created_at = models.DateTimeField(default=timezone.now)
    is_demo = models.BooleanField(default=True, db_index=True)

    class Meta:
        ordering = ["-created_at"]


class MaterialAlert(models.Model):
    TYPE_STORES_ISSUE = "STORES_ISSUE"
    TYPE_PURCHASE_SHORTAGE = "PURCHASE_SHORTAGE"
    TYPE_MIN_STOCK = "MIN_STOCK"
    TYPE_CHOICES = [
        (TYPE_STORES_ISSUE, "Material to Issue"),
        (TYPE_PURCHASE_SHORTAGE, "Material Shortage"),
        (TYPE_MIN_STOCK, "Min-Stock Replenishment"),
    ]

    STATUS_OPEN = "Open"
    STATUS_CLOSED = "Closed"
    STATUS_CHOICES = [
        (STATUS_OPEN, "Open"),
        (STATUS_CLOSED, "Closed"),
    ]

    alert_type = models.CharField(max_length=24, choices=TYPE_CHOICES, db_index=True)
    item = models.ForeignKey(Item, on_delete=models.CASCADE, related_name="material_alerts")
    unit = models.ForeignKey(Unit, on_delete=models.PROTECT, related_name="+")
    sales_order = models.ForeignKey(SalesOrder, null=True, blank=True, on_delete=models.CASCADE, related_name="material_alerts")
    work_order = models.ForeignKey(WorkOrder, null=True, blank=True, on_delete=models.CASCADE, related_name="material_alerts")
    quantity_needed = models.DecimalField(max_digits=14, decimal_places=3, default=Decimal("0.000"))
    owner_role = models.CharField(max_length=32)
    next_action = models.CharField(max_length=255)
    status = models.CharField(max_length=16, choices=STATUS_CHOICES, default=STATUS_OPEN, db_index=True)
    created_at = models.DateTimeField(default=timezone.now)
    updated_at = models.DateTimeField(auto_now=True)
    resolved_at = models.DateTimeField(null=True, blank=True)
    is_demo = models.BooleanField(default=True, db_index=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["alert_type", "item", "work_order"],
                condition=models.Q(status="Open", work_order__isnull=False),
                name="uniq_open_wo_material_alert",
            ),
            models.UniqueConstraint(
                fields=["alert_type", "item"],
                condition=models.Q(status="Open", work_order__isnull=True),
                name="uniq_open_min_stock_alert",
            ),
        ]
        ordering = ["-updated_at", "-id"]

    def __str__(self) -> str:
        return f"[{self.status}] {self.alert_type}: {self.item.code} ({self.quantity_needed} {self.unit.code})"
