from django.contrib import admin

from .models import Shipment


@admin.register(Shipment)
class ShipmentAdmin(admin.ModelAdmin):
    list_display = ("shipment_number", "sales_order", "shipped_qty", "vehicle_no", "status", "dispatched_at")
    list_filter = ("status",)
