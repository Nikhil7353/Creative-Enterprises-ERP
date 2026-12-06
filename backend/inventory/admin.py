from django.contrib import admin

from .models import MaterialAlert, StockAdjustmentRequest, StockBalance, StockMovement, StockReservation


@admin.register(StockBalance)
class StockBalanceAdmin(admin.ModelAdmin):
    list_display = ("item", "store_location", "quantity_on_hand", "updated_at")
    list_filter = ("store_location",)


@admin.register(StockReservation)
class StockReservationAdmin(admin.ModelAdmin):
    list_display = ("sales_order", "item", "store_location", "reserved_qty", "issued_qty", "status")
    list_filter = ("status",)


@admin.register(StockMovement)
class StockMovementAdmin(admin.ModelAdmin):
    list_display = ("created_at", "movement_type", "item", "quantity", "unit", "work_order", "sales_order", "created_by")
    list_filter = ("movement_type",)


@admin.register(StockAdjustmentRequest)
class StockAdjustmentRequestAdmin(admin.ModelAdmin):
    list_display = ("item", "store_location", "direction", "quantity", "status", "requested_by", "approved_by")
    list_filter = ("status", "direction")


@admin.register(MaterialAlert)
class MaterialAlertAdmin(admin.ModelAdmin):
    list_display = ("alert_type", "item", "quantity_needed", "unit", "sales_order", "work_order", "owner_role", "status")
    list_filter = ("alert_type", "status", "owner_role")
