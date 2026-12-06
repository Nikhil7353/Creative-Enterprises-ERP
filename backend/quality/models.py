from decimal import Decimal
from django.conf import settings
from django.core.validators import MinValueValidator
from django.db import models
from django.utils import timezone

from production.models import WorkOrder
from sales.models import SalesOrder


class QCInspection(models.Model):
    qc_number = models.CharField(max_length=32, unique=True)
    work_order = models.ForeignKey(WorkOrder, on_delete=models.PROTECT, related_name="qc_inspections")
    sales_order = models.ForeignKey(SalesOrder, on_delete=models.PROTECT, related_name="qc_inspections")
    inspected_qty = models.DecimalField(max_digits=14, decimal_places=3, validators=[MinValueValidator(Decimal("0.001"))])
    accepted_qty = models.DecimalField(max_digits=14, decimal_places=3, validators=[MinValueValidator(Decimal("0.000"))])
    rejected_qty = models.DecimalField(max_digits=14, decimal_places=3, default=Decimal("0.000"), validators=[MinValueValidator(Decimal("0.000"))])
    dimensions_ok = models.BooleanField(default=True)
    finish_ok = models.BooleanField(default=True)
    wheel_fitment_ok = models.BooleanField(default=True)
    defect_notes = models.TextField(blank=True)
    is_reinspection = models.BooleanField(default=False)
    parent_rework = models.ForeignKey("ReworkItem", null=True, blank=True, on_delete=models.SET_NULL, related_name="reinspections")
    inspector = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL, related_name="+")
    inspected_at = models.DateTimeField(default=timezone.now)
    is_demo = models.BooleanField(default=True, db_index=True)

    class Meta:
        ordering = ["-inspected_at", "-id"]

    def __str__(self) -> str:
        return f"{self.qc_number} ({self.accepted_qty} acc / {self.rejected_qty} rej)"


class ReworkItem(models.Model):
    STATUS_PENDING = "Pending Rework"
    STATUS_IN_REWORK = "In Rework"
    STATUS_READY = "Ready for Reinspection"
    STATUS_CLOSED = "Closed"
    STATUS_CHOICES = [
        (STATUS_PENDING, "Pending Rework"),
        (STATUS_IN_REWORK, "In Rework"),
        (STATUS_READY, "Ready for Reinspection"),
        (STATUS_CLOSED, "Closed"),
    ]

    rework_number = models.CharField(max_length=32, unique=True)
    work_order = models.ForeignKey(WorkOrder, on_delete=models.PROTECT, related_name="rework_items")
    sales_order = models.ForeignKey(SalesOrder, on_delete=models.PROTECT, related_name="rework_items")
    source_qc = models.ForeignKey(QCInspection, on_delete=models.PROTECT, related_name="generated_rework")
    rework_qty = models.DecimalField(max_digits=14, decimal_places=3, validators=[MinValueValidator(Decimal("0.001"))])
    reinspected_qty = models.DecimalField(max_digits=14, decimal_places=3, default=Decimal("0.000"))
    status = models.CharField(max_length=32, choices=STATUS_CHOICES, default=STATUS_PENDING, db_index=True)
    defect_notes = models.TextField(blank=True)
    rework_notes = models.TextField(blank=True)
    assigned_to = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    created_at = models.DateTimeField(default=timezone.now)
    completed_at = models.DateTimeField(null=True, blank=True)
    is_demo = models.BooleanField(default=True, db_index=True)

    class Meta:
        ordering = ["-created_at", "-id"]

    @property
    def pending_reinspection_qty(self) -> Decimal:
        return max(Decimal("0.000"), self.rework_qty - self.reinspected_qty)
