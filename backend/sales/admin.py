from django.contrib import admin

from .models import BOM, BOMLine, BOMOperation, Quotation, SalesOrder


class BOMLineInline(admin.TabularInline):
    model = BOMLine
    extra = 1


class BOMOperationInline(admin.TabularInline):
    model = BOMOperation
    extra = 1


@admin.register(Quotation)
class QuotationAdmin(admin.ModelAdmin):
    list_display = ("quote_number", "version", "project", "customer", "quantity", "selling_price_inr", "status")
    list_filter = ("status",)


@admin.register(SalesOrder)
class SalesOrderAdmin(admin.ModelAdmin):
    list_display = ("order_number", "project", "customer", "quantity", "unit", "selling_price_inr", "status", "committed_delivery_date")
    list_filter = ("status",)


@admin.register(BOM)
class BOMAdmin(admin.ModelAdmin):
    list_display = ("bom_code", "version", "title", "product", "sales_order", "status")
    list_filter = ("status",)
    inlines = [BOMLineInline, BOMOperationInline]
