from django.contrib import admin

from .models import Invoice, Payment


class PaymentInline(admin.TabularInline):
    model = Payment
    extra = 0


@admin.register(Invoice)
class InvoiceAdmin(admin.ModelAdmin):
    list_display = ("invoice_number", "sales_order", "billed_qty", "total_amount_inr", "paid_amount_inr", "status", "is_demo_invoice")
    list_filter = ("status", "is_demo_invoice")
    inlines = [PaymentInline]
