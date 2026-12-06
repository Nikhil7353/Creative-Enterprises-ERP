from rest_framework import serializers

from .models import Customer, Item, Product, StoreLocation, Unit, Vendor


class UnitSerializer(serializers.ModelSerializer):
    class Meta:
        model = Unit
        fields = ["id", "code", "name", "decimal_places"]


class StoreLocationSerializer(serializers.ModelSerializer):
    class Meta:
        model = StoreLocation
        fields = ["id", "code", "name", "location_type", "description", "is_active"]


class CustomerSerializer(serializers.ModelSerializer):
    class Meta:
        model = Customer
        fields = ["id", "code", "name", "contact_person", "phone", "email", "gstin", "city", "address", "is_active"]


class VendorSerializer(serializers.ModelSerializer):
    class Meta:
        model = Vendor
        fields = ["id", "code", "name", "contact_person", "phone", "email", "gstin", "city", "lead_time_days", "is_active"]


class ProductSerializer(serializers.ModelSerializer):
    unit_code = serializers.CharField(source="unit.code", read_only=True)

    class Meta:
        model = Product
        fields = [
            "id",
            "code",
            "name",
            "category",
            "unit",
            "unit_code",
            "default_dimensions",
            "default_load_capacity",
            "default_finish",
            "default_wheel_details",
            "base_selling_price_inr",
            "description",
            "is_active",
        ]


class ItemSerializer(serializers.ModelSerializer):
    unit_code = serializers.CharField(source="unit.code", read_only=True)
    default_location_name = serializers.CharField(source="default_location.name", read_only=True)
    preferred_vendor_name = serializers.CharField(source="preferred_vendor.name", default="", read_only=True)

    class Meta:
        model = Item
        fields = [
            "id",
            "code",
            "name",
            "category",
            "unit",
            "unit_code",
            "default_location",
            "default_location_name",
            "preferred_vendor",
            "preferred_vendor_name",
            "min_stock",
            "reorder_qty",
            "standard_cost_inr",
            "is_active",
        ]
