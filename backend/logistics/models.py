from decimal import Decimal
from django.conf import settings
from django.core.validators import MinValueValidator
from django.db import models
from django.utils import timezone

from projects.models import Project
from sales.models import SalesOrder


class Shipment(models.Model):
    STATUS_DISPATCHED = "Dispatched"
    STATUS_DELIVERED = "Delivered"
    STATUS_CHOICES = [
        (STATUS_DISPATCHED, "Dispatched"),
        (STATUS_DELIVERED, "Delivered"),
    ]

    shipment_number = models.CharField(max_length=32, unique=True)
    sales_order = models.ForeignKey(SalesOrder, on_delete=models.PROTECT, related_name="shipments")
    project = models.ForeignKey(Project, on_delete=models.PROTECT, related_name="shipments")
    shipped_qty = models.DecimalField(max_digits=14, decimal_places=3, validators=[MinValueValidator(Decimal("0.001"))])
    vehicle_no = models.CharField(max_length=40, blank=True)
    lr_number = models.CharField(max_length=64, blank=True)
    carrier_name = models.CharField(max_length=120, blank=True)
    notes = models.TextField(blank=True)
    status = models.CharField(max_length=24, choices=STATUS_CHOICES, default=STATUS_DISPATCHED)
    dispatched_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL, related_name="+")
    dispatched_at = models.DateTimeField(default=timezone.now)
    is_demo = models.BooleanField(default=True, db_index=True)

    class Meta:
        ordering = ["-dispatched_at", "-id"]

    def __str__(self) -> str:
        return f"{self.shipment_number} ({self.sales_order.order_number}: {self.shipped_qty})"
