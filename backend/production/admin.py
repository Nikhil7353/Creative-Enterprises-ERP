from django.contrib import admin

from .models import WorkOrder, WorkOrderOperation


class WorkOrderOperationInline(admin.TabularInline):
    model = WorkOrderOperation
    extra = 0


@admin.register(WorkOrder)
class WorkOrderAdmin(admin.ModelAdmin):
    list_display = ("wo_number", "sales_order", "project", "planned_qty", "completed_qty", "status")
    list_filter = ("status",)
    inlines = [WorkOrderOperationInline]
