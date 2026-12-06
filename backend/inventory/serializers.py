from rest_framework import serializers

from .models import MaterialAlert, StockAdjustmentRequest, StockBalance, StockMovement, StockReservation
from .services import get_stores_stock_summary


class StockBalanceSerializer(serializers.ModelSerializer):
    item_code = serializers.CharField(source="item.code", read_only=True)
    item_name = serializers.CharField(source="item.name", read_only=True)
    unit_code = serializers.CharField(source="item.unit.code", read_only=True)
    min_stock = serializers.DecimalField(source="item.min_stock", max_digits=14, decimal_places=3, read_only=True)
    reorder_qty = serializers.DecimalField(source="item.reorder_qty", max_digits=14, decimal_places=3, read_only=True)
    location_code = serializers.CharField(source="store_location.code", read_only=True)
    location_name = serializers.CharField(source="store_location.name", read_only=True)
    location_type = serializers.CharField(source="store_location.location_type", read_only=True)
    reserved_total = serializers.SerializerMethodField()
    unreserved_available = serializers.SerializerMethodField()

    class Meta:
        model = StockBalance
        fields = [
            "id",
            "item",
            "item_code",
            "item_name",
            "unit_code",
            "min_stock",
            "reorder_qty",
            "store_location",
            "location_code",
            "location_name",
            "location_type",
            "quantity_on_hand",
            "reserved_total",
            "unreserved_available",
            "updated_at",
        ]

    def get_reserved_total(self, obj):
        summary = get_stores_stock_summary(obj.item)
        return str(summary["reserved_other_orders"])

    def get_unreserved_available(self, obj):
        summary = get_stores_stock_summary(obj.item)
        return str(summary["unreserved_stores"])


class StockReservationSerializer(serializers.ModelSerializer):
    order_number = serializers.CharField(source="sales_order.order_number", read_only=True)
    item_code = serializers.CharField(source="item.code", read_only=True)
    item_name = serializers.CharField(source="item.name", read_only=True)
    unit_code = serializers.CharField(source="item.unit.code", read_only=True)
    location_name = serializers.CharField(source="store_location.name", read_only=True)
    remaining_reserved_qty = serializers.DecimalField(max_digits=14, decimal_places=3, read_only=True)

    class Meta:
        model = StockReservation
        fields = [
            "id",
            "sales_order",
            "order_number",
            "item",
            "item_code",
            "item_name",
            "unit_code",
            "store_location",
            "location_name",
            "reserved_qty",
            "issued_qty",
            "remaining_reserved_qty",
            "status",
            "created_at",
        ]


class StockMovementSerializer(serializers.ModelSerializer):
    item_code = serializers.CharField(source="item.code", read_only=True)
    item_name = serializers.CharField(source="item.name", read_only=True)
    unit_code = serializers.CharField(source="unit.code", read_only=True)
    from_location_name = serializers.CharField(source="from_location.name", default="", read_only=True)
    to_location_name = serializers.CharField(source="to_location.name", default="", read_only=True)
    wo_number = serializers.CharField(source="work_order.wo_number", default="", read_only=True)
    order_number = serializers.CharField(source="sales_order.order_number", default="", read_only=True)
    created_by_name = serializers.CharField(source="created_by.username", default="", read_only=True)
    approved_by_name = serializers.CharField(source="approved_by.username", default="", read_only=True)

    class Meta:
        model = StockMovement
        fields = [
            "id",
            "movement_type",
            "item",
            "item_code",
            "item_name",
            "quantity",
            "unit",
            "unit_code",
            "from_location",
            "from_location_name",
            "to_location",
            "to_location_name",
            "work_order",
            "wo_number",
            "sales_order",
            "order_number",
            "reference_number",
            "reason",
            "adjustment_direction",
            "approved_by_name",
            "created_by_name",
            "created_at",
        ]


class StockAdjustmentRequestSerializer(serializers.ModelSerializer):
    item_code = serializers.CharField(source="item.code", read_only=True)
    item_name = serializers.CharField(source="item.name", read_only=True)
    unit_code = serializers.CharField(source="item.unit.code", read_only=True)
    location_name = serializers.CharField(source="store_location.name", read_only=True)
    requested_by_name = serializers.CharField(source="requested_by.username", default="", read_only=True)
    approved_by_name = serializers.CharField(source="approved_by.username", default="", read_only=True)

    class Meta:
        model = StockAdjustmentRequest
        fields = [
            "id",
            "item",
            "item_code",
            "item_name",
            "unit_code",
            "store_location",
            "location_name",
            "direction",
            "quantity",
            "reason",
            "status",
            "requested_by_name",
            "approved_by_name",
            "approved_at",
            "created_at",
        ]


class MaterialAlertSerializer(serializers.ModelSerializer):
    item_code = serializers.CharField(source="item.code", read_only=True)
    item_name = serializers.CharField(source="item.name", read_only=True)
    unit_code = serializers.CharField(source="unit.code", read_only=True)
    order_number = serializers.CharField(source="sales_order.order_number", default="", read_only=True)
    wo_number = serializers.CharField(source="work_order.wo_number", default="", read_only=True)
    alert_label = serializers.CharField(source="get_alert_type_display", read_only=True)
    preferred_vendor_id = serializers.IntegerField(source="item.preferred_vendor_id", read_only=True)
    preferred_vendor_name = serializers.CharField(source="item.preferred_vendor.name", default="", read_only=True)

    class Meta:
        model = MaterialAlert
        fields = [
            "id",
            "alert_type",
            "alert_label",
            "item",
            "item_code",
            "item_name",
            "unit_code",
            "sales_order",
            "order_number",
            "work_order",
            "wo_number",
            "quantity_needed",
            "owner_role",
            "next_action",
            "status",
            "preferred_vendor_id",
            "preferred_vendor_name",
            "created_at",
            "updated_at",
            "resolved_at",
        ]
