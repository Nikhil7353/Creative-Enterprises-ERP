from django.contrib import admin

from .models import (
    BOM,
    BOMLine,
    BOMOperation,
    FollowUp,
    Lead,
    LeadProduct,
    Quotation,
    SalesContact,
    SalesOrder,
    SalesPaymentCollection,
    SalesTask,
    SalesTaskComment,
)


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


@admin.register(SalesContact)
class SalesContactAdmin(admin.ModelAdmin):
    list_display = ("full_name", "company", "company_type", "designation", "phone", "city", "is_primary")
    list_filter = ("company_type", "is_primary")
    search_fields = ("full_name", "phone", "email", "company__name")


class LeadProductInline(admin.TabularInline):
    model = LeadProduct
    extra = 0


@admin.register(Lead)
class LeadAdmin(admin.ModelAdmin):
    list_display = ("lead_code", "title", "company_name", "company_type", "stage", "priority", "estimated_value_inr", "next_followup_date")
    list_filter = ("stage", "company_type", "priority", "source")
    search_fields = ("lead_code", "title", "company_name", "contact_name")
    inlines = [LeadProductInline]


@admin.register(FollowUp)
class FollowUpAdmin(admin.ModelAdmin):
    list_display = ("followup_type", "subject", "due_date", "due_time", "status", "assigned_to")
    list_filter = ("status", "followup_type")
    search_fields = ("subject", "lead__lead_code", "company__name")


@admin.register(SalesPaymentCollection)
class SalesPaymentCollectionAdmin(admin.ModelAdmin):
    list_display = ("collection_number", "customer", "payment_type", "amount_inr", "method", "payment_date", "status")
    list_filter = ("status", "payment_type", "method")
    search_fields = ("collection_number", "customer__name", "reference_no")


@admin.register(SalesTask)
class SalesTaskAdmin(admin.ModelAdmin):
    list_display = ("task_key", "title", "task_type", "status", "priority", "due_date", "assignee")
    list_filter = ("status", "task_type", "priority")
    search_fields = ("task_key", "title", "labels")


@admin.register(SalesTaskComment)
class SalesTaskCommentAdmin(admin.ModelAdmin):
    list_display = ("task", "author", "created_at")
