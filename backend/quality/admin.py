from django.contrib import admin

from .models import QCInspection, ReworkItem


@admin.register(QCInspection)
class QCInspectionAdmin(admin.ModelAdmin):
    list_display = ("qc_number", "work_order", "sales_order", "inspected_qty", "accepted_qty", "rejected_qty", "is_reinspection")


@admin.register(ReworkItem)
class ReworkItemAdmin(admin.ModelAdmin):
    list_display = ("rework_number", "work_order", "rework_qty", "reinspected_qty", "status")
    list_filter = ("status",)
