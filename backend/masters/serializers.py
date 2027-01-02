from rest_framework import serializers

from .models import Customer, Item, Product, ProductCategory, ProductImage, StoreLocation, Unit, Vendor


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
        fields = ["id", "code", "name", "company_type", "city", "contact_person", "phone", "email", "is_active"]


class CustomerSerializer(serializers.ModelSerializer):
    assigned_to_name = serializers.SerializerMethodField()
    created_by_name = serializers.SerializerMethodField()
    contacts_count = serializers.SerializerMethodField()
    leads_count = serializers.SerializerMethodField()
    orders_count = serializers.SerializerMethodField()
    order_value_inr = serializers.SerializerMethodField()
    received_inr = serializers.SerializerMethodField()
    due_inr = serializers.SerializerMethodField()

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
            "order_value_inr",
            "received_inr",
            "due_inr",
            "created_by_name",
            "created_at",
        ]
        read_only_fields = ["created_at"]
        # Left empty, the company gets the next serial number.
        extra_kwargs = {"code": {"required": False, "allow_blank": True}}

    def get_created_by_name(self, obj):
        return (obj.created_by.get_full_name() or obj.created_by.username) if obj.created_by else ""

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

    def _money(self, obj, key) -> str:
        # Worked out once for the whole list, not once per company.
        if "company_money" not in self.context:
            from sales.money import visible_money

            self.context["company_money"] = visible_money(self.context["request"].user)
        return f"{self.context['company_money'].get(obj.pk, {}).get(key, 0):.2f}"

    def get_order_value_inr(self, obj):
        return self._money(obj, "value")

    def get_received_inr(self, obj):
        return self._money(obj, "received")

    def get_due_inr(self, obj):
        return self._money(obj, "due")


class VendorSerializer(serializers.ModelSerializer):
    class Meta:
        model = Vendor
        fields = ["id", "code", "name", "contact_person", "phone", "email", "gstin", "city", "lead_time_days", "is_active"]


class ProductCategorySerializer(serializers.ModelSerializer):
    product_count = serializers.SerializerMethodField()

    class Meta:
        model = ProductCategory
        fields = ["id", "name", "is_active", "product_count", "created_at"]
        read_only_fields = ["created_at"]

    def get_product_count(self, obj):
        counts = self.context.get("category_counts")
        if counts is None:
            return Product.objects.filter(category=obj.name).count()
        return counts.get(obj.name, 0)

    def validate_name(self, value):
        name = " ".join((value or "").split())
        if len(name) < 2:
            raise serializers.ValidationError("Enter at least 2 characters.")
        existing = ProductCategory.objects.filter(name__iexact=name)
        if self.instance:
            existing = existing.exclude(pk=self.instance.pk)
        found = existing.first()
        if found:
            hint = "" if found.is_active else " It was retired; ask the Owner to turn it back on."
            raise serializers.ValidationError(f"\"{found.name}\" already exists.{hint}")
        return name


class ProductSerializer(serializers.ModelSerializer):
    unit_code = serializers.CharField(source="unit.code", read_only=True)

    images = serializers.SerializerMethodField()
    price_history = serializers.SerializerMethodField()
    usage = serializers.SerializerMethodField()

    def get_images(self, obj):
        return ProductImageSerializer(obj.images.all(), many=True, context=self.context).data

    def get_price_history(self, obj):
        rows = list(obj.price_changes.all())[:10]
        return [
            {
                "old_price_inr": str(row.old_price_inr),
                "new_price_inr": str(row.new_price_inr),
                "changed_by_name": (row.changed_by.get_full_name() or row.changed_by.username) if row.changed_by else "",
                "changed_at": row.changed_at.isoformat(),
            }
            for row in rows
        ]

    def get_usage(self, obj):
        usage = self.context.get("product_usage") or {}
        return usage.get(obj.id, {"open_leads": 0, "quotations": 0, "last_quoted_on": None})

    def validate_code(self, value):
        code = (value or "").strip().upper()
        if not code:
            raise serializers.ValidationError("Enter a product code.")
        clash = Product.objects.filter(code__iexact=code)
        if self.instance:
            clash = clash.exclude(pk=self.instance.pk)
        found = clash.first()
        if found:
            raise serializers.ValidationError(f"Code {code} is already used by \"{found.name}\".")
        return code

    def validate_category(self, value):
        name = " ".join((value or "").split())
        match = ProductCategory.objects.filter(name__iexact=name, is_active=True).first()
        if not match:
            if self.instance is not None and self.instance.category == value:
                return value
            raise serializers.ValidationError(f"\"{name}\" is not a product category. Add it with \"Add new category\" first.")
        return match.name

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
            "price_history",
            "usage",
        ]
        # The friendlier check is validate_code; skip DRF's generic "already exists" message.
        extra_kwargs = {"code": {"validators": []}}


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
