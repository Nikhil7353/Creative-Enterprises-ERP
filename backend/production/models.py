from decimal import Decimal
from django.conf import settings
from django.core.validators import MinValueValidator
from django.db import models
from django.utils import timezone

from projects.models import Project
from sales.models import BOM, SalesOrder


class WorkOrder(models.Model):
    STATUS_PLANNED = "Planned"
    STATUS_RELEASED = "Released"
    STATUS_IN_PROGRESS = "In Progress"
    STATUS_ON_HOLD = "On Hold"
    STATUS_COMPLETED = "Completed"
    STATUS_CANCELLED = "Cancelled"
    STATUS_CHOICES = [
        (STATUS_PLANNED, "Planned"),
        (STATUS_RELEASED, "Released"),
        (STATUS_IN_PROGRESS, "In Progress"),
        (STATUS_ON_HOLD, "On Hold"),
        (STATUS_COMPLETED, "Completed"),
        (STATUS_CANCELLED, "Cancelled"),
    ]

    wo_number = models.CharField(max_length=32, unique=True)
    sales_order = models.ForeignKey(SalesOrder, on_delete=models.PROTECT, related_name="work_orders")
    project = models.ForeignKey(Project, on_delete=models.PROTECT, related_name="work_orders")
    bom = models.ForeignKey(BOM, on_delete=models.PROTECT, related_name="work_orders")
    planned_qty = models.DecimalField(max_digits=14, decimal_places=3, validators=[MinValueValidator(Decimal("0.001"))])
    completed_qty = models.DecimalField(max_digits=14, decimal_places=3, default=Decimal("0.000"), validators=[MinValueValidator(Decimal("0.000"))])
    status = models.CharField(max_length=24, choices=STATUS_CHOICES, default=STATUS_PLANNED, db_index=True)
    hold_reason = models.CharField(max_length=255, blank=True)
    notes = models.TextField(blank=True)
    released_at = models.DateTimeField(null=True, blank=True)
    completed_at = models.DateTimeField(null=True, blank=True)
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL, related_name="+")
    created_at = models.DateTimeField(default=timezone.now)
    is_demo = models.BooleanField(default=True, db_index=True)

    class Meta:
        ordering = ["-created_at", "-id"]

    def __str__(self) -> str:
        return f"{self.wo_number} ({self.sales_order.order_number})"


class WorkOrderOperation(models.Model):
    STATUS_PENDING = "Pending"
    STATUS_IN_PROGRESS = "In Progress"
    STATUS_ON_HOLD = "On Hold"
    STATUS_COMPLETED = "Completed"
    STATUS_CHOICES = [
        (STATUS_PENDING, "Pending"),
        (STATUS_IN_PROGRESS, "In Progress"),
        (STATUS_ON_HOLD, "On Hold"),
        (STATUS_COMPLETED, "Completed"),
    ]

    work_order = models.ForeignKey(WorkOrder, on_delete=models.CASCADE, related_name="operations")
    sequence = models.PositiveIntegerField(default=10)
    name = models.CharField(max_length=100)
    assignee = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="assigned_operations",
    )
    status = models.CharField(max_length=24, choices=STATUS_CHOICES, default=STATUS_PENDING)
    planned_qty = models.DecimalField(max_digits=14, decimal_places=3, default=Decimal("0.000"))
    completed_qty = models.DecimalField(max_digits=14, decimal_places=3, default=Decimal("0.000"))
    labor_hours = models.DecimalField(max_digits=10, decimal_places=2, default=Decimal("0.00"))
    labor_cost_rate_inr = models.DecimalField(max_digits=12, decimal_places=2, default=Decimal("450.00"))
    is_outside_processing = models.BooleanField(default=False)
    outside_processing_cost_inr = models.DecimalField(max_digits=14, decimal_places=2, default=Decimal("0.00"))
    hold_reason = models.CharField(max_length=255, blank=True)
    started_at = models.DateTimeField(null=True, blank=True)
    completed_at = models.DateTimeField(null=True, blank=True)
    is_demo = models.BooleanField(default=True, db_index=True)

    class Meta:
        ordering = ["sequence", "id"]

    def __str__(self) -> str:
        return f"{self.work_order.wo_number} #{self.sequence} {self.name}"
