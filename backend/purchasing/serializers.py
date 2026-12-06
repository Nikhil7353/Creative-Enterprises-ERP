from rest_framework import serializers

from .models import GoodsReceipt, GoodsReceiptLine, PurchaseOrder, PurchaseOrderLine, PurchaseRequest


class PurchaseRequestSerializer(serializers.ModelSerializer):
    item_code = serializers.CharField(source="item.code", read_only=True)
    item_name = serializers.CharField(source="item.name", read_only=True)
    unit_code = serializers.CharField(source="unit.code", read_only=True)
    order_number = serializers.CharField(source="sales_order.order_number", default="", read_only=True)
    project_code = serializers.CharField(source="project.project_code", default="", read_only=True)
    project_title = serializers.CharField(source="project.title", default="", read_only=True)
    vendor_code = serializers.CharField(source="preferred_vendor.code", default="", read_only=True)
    vendor_name = serializers.CharField(source="preferred_vendor.name", default="", read_only=True)
    requested_by_name = serializers.CharField(source="requested_by.username", default="", read_only=True)
    approved_by_name = serializers.CharField(source="approved_by.username", default="", read_only=True)

    class Meta:
        model = PurchaseRequest
        fields = [
            "id",
            "pr_number",
            "item",
            "item_code",
            "item_name",
            "unit",
            "unit_code",
            "requested_qty",
            "project",
            "project_code",
            "project_title",
            "sales_order",
            "order_number",
            "source_alert",
            "preferred_vendor",
            "vendor_code",
            "vendor_name",
            "needed_by_date",
            "reason",
            "status",
            "requested_by_name",
            "approved_by_name",
            "approved_at",
            "created_at",
        ]
        read_only_fields = ["pr_number", "unit", "status", "approved_by", "approved_at"]


class PurchaseOrderLineSerializer(serializers.ModelSerializer):
    item_code = serializers.CharField(source="item.code", read_only=True)
    item_name = serializers.CharField(source="item.name", read_only=True)
    unit_code = serializers.CharField(source="unit.code", read_only=True)
    order_number = serializers.CharField(source="sales_order.order_number", default="", read_only=True)
    open_qty = serializers.DecimalField(max_digits=14, decimal_places=3, read_only=True)

    class Meta:
        model = PurchaseOrderLine
        fields = [
            "id",
            "item",
            "item_code",
            "item_name",
            "unit",
            "unit_code",
            "ordered_qty",
            "received_qty",
            "open_qty",
            "unit_price_inr",
            "sales_order",
            "order_number",
        ]


class GoodsReceiptLineSerializer(serializers.ModelSerializer):
    item_code = serializers.CharField(source="item.code", read_only=True)
    item_name = serializers.CharField(source="item.name", read_only=True)
    unit_code = serializers.CharField(source="item.unit.code", read_only=True)

    class Meta:
        model = GoodsReceiptLine
        fields = ["id", "po_line", "item", "item_code", "item_name", "unit_code", "accepted_qty", "rejected_qty"]


class GoodsReceiptSerializer(serializers.ModelSerializer):
    po_number = serializers.CharField(source="purchase_order.po_number", read_only=True)
    location_name = serializers.CharField(source="store_location.name", read_only=True)
    received_by_name = serializers.CharField(source="received_by.username", default="", read_only=True)
    lines = GoodsReceiptLineSerializer(many=True, read_only=True)

    class Meta:
        model = GoodsReceipt
        fields = [
            "id",
            "grn_number",
            "purchase_order",
            "po_number",
            "store_location",
            "location_name",
            "received_at",
            "received_by_name",
            "notes",
            "lines",
        ]


class PurchaseOrderSerializer(serializers.ModelSerializer):
    vendor_code = serializers.CharField(source="vendor.code", read_only=True)
    vendor_name = serializers.CharField(source="vendor.name", read_only=True)
    project_code = serializers.CharField(source="project.project_code", default="", read_only=True)
    project_title = serializers.CharField(source="project.title", default="", read_only=True)
    source_pr_number = serializers.CharField(source="source_pr.pr_number", default="", read_only=True)
    lines = PurchaseOrderLineSerializer(many=True, read_only=True)
    receipts = GoodsReceiptSerializer(many=True, read_only=True)

    class Meta:
        model = PurchaseOrder
        fields = [
            "id",
            "po_number",
            "vendor",
            "vendor_code",
            "vendor_name",
            "project",
            "project_code",
            "project_title",
            "source_pr",
            "source_pr_number",
            "promised_date",
            "status",
            "notes",
            "lines",
            "receipts",
            "created_at",
        ]
        read_only_fields = ["po_number", "status"]
