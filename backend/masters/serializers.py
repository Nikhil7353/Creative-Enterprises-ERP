from rest_framework import serializers

from .models import Customer, Item, Product, ProductImage, StoreLocation, Unit, Vendor


class UnitSerializer(serializers.ModelSerializer):
    class Meta:
        model = Unit
        fields = ["id", "code", "name", "decimal_places"]


class StoreLocationSerializer(serializers.ModelSerializer):
    class Meta:
        model = StoreLocation
        fields = ["id", "code", "name", "location_type", "description", "is_active"]


class CustomerLookupSerializer(serializers.ModelSerializer):
    class Meta:
        model = Customer
        fields = ["id", "code", "name", "company_type", "city", "is_active"]


class CustomerSerializer(serializers.ModelSerializer):
    assigned_to_name = serializers.SerializerMethodField()
    contacts_count = serializers.SerializerMethodField()
    leads_count = serializers.SerializerMethodField()
    orders_count = serializers.SerializerMethodField()
    total_billed_inr = serializers.SerializerMethodField()
    total_paid_inr = serializers.SerializerMethodField()

    class Meta:
        model = Customer
        fields = [
            "id",
            "code",
            "name",
            "company_type",
            "industry_segment",
            "tax_name",
            "contact_person",
            "phone",
            "email",
            "gstin",
            "country",
            "state",
            "city",
            "pincode",
            "address",
            "billing_address",
            "shipping_address",
            "website",
            "credit_limit_inr",
            "assigned_to",
            "assigned_to_name",
            "is_active",
            "contacts_count",
            "leads_count",
            "orders_count",
            "total_billed_inr",
            "total_paid_inr",
        ]

    def get_assigned_to_name(self, obj):
        if not obj.assigned_to:
            return ""
        return obj.assigned_to.get_full_name() or obj.assigned_to.username

    def get_contacts_count(self, obj):
        return obj.contacts.count() if hasattr(obj, "contacts") else 0

    def get_leads_count(self, obj):
        return obj.leads.count() if hasattr(obj, "leads") else 0

    def get_orders_count(self, obj):
        return obj.sales_orders.count() if hasattr(obj, "sales_orders") else 0

    def get_total_billed_inr(self, obj):
        from decimal import Decimal
        from django.db.models import Sum
        from finance.models import Invoice

        total = Invoice.objects.filter(sales_order__customer=obj).aggregate(s=Sum("total_amount_inr"))["s"]
        return str((total or Decimal("0.00")).quantize(Decimal("0.01")))

    def get_total_paid_inr(self, obj):
        from decimal import Decimal
        from django.db.models import Sum
        from finance.models import Invoice

        total = Invoice.objects.filter(sales_order__customer=obj).aggregate(s=Sum("paid_amount_inr"))["s"]
        return str((total or Decimal("0.00")).quantize(Decimal("0.01")))


class VendorSerializer(serializers.ModelSerializer):
    class Meta:
        model = Vendor
        fields = ["id", "code", "name", "contact_person", "phone", "email", "gstin", "city", "lead_time_days", "is_active"]


class ProductSerializer(serializers.ModelSerializer):
    unit_code = serializers.CharField(source="unit.code", read_only=True)

    images = serializers.SerializerMethodField()

    def get_images(self, obj):
        return ProductImageSerializer(obj.images.all(), many=True, context=self.context).data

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
            "images",
            "is_active",
        ]


class ProductImageSerializer(serializers.ModelSerializer):
    class Meta:
        model = ProductImage
        fields = ["id", "image", "created_at"]
        read_only_fields = fields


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
