from django.contrib import admin

from .models import Customer, Item, Product, ProductImage, StoreLocation, Unit, Vendor


@admin.register(Unit)
class UnitAdmin(admin.ModelAdmin):
    list_display = ("code", "name", "decimal_places")


@admin.register(StoreLocation)
class StoreLocationAdmin(admin.ModelAdmin):
    list_display = ("code", "name", "location_type", "is_active")
    list_filter = ("location_type", "is_active")


@admin.register(Customer)
class CustomerAdmin(admin.ModelAdmin):
    list_display = ("code", "name", "company_type", "industry_segment", "contact_person", "city", "phone", "is_active")
    list_filter = ("company_type", "is_active", "city")
    search_fields = ("code", "name", "city", "industry_segment")


@admin.register(Vendor)
class VendorAdmin(admin.ModelAdmin):
    list_display = ("code", "name", "contact_person", "city", "lead_time_days", "is_active")
    search_fields = ("code", "name", "city")


class ProductImageInline(admin.TabularInline):
    model = ProductImage
    extra = 0


@admin.register(Product)
class ProductAdmin(admin.ModelAdmin):
    list_display = ("code", "name", "category", "unit", "base_selling_price_inr", "is_active")
    list_filter = ("category", "is_active")
    search_fields = ("code", "name")
    inlines = [ProductImageInline]


@admin.register(Item)
class ItemAdmin(admin.ModelAdmin):
    list_display = ("code", "name", "category", "unit", "default_location", "min_stock", "reorder_qty", "standard_cost_inr")
    list_filter = ("category", "is_active")
    search_fields = ("code", "name")
