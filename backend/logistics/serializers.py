from rest_framework import serializers

from .models import Shipment


class ShipmentSerializer(serializers.ModelSerializer):
    order_number = serializers.CharField(source="sales_order.order_number", read_only=True)
    project_code = serializers.CharField(source="project.project_code", read_only=True)
    customer_name = serializers.CharField(source="sales_order.customer.name", read_only=True)
    unit_code = serializers.CharField(source="sales_order.unit.code", read_only=True)
    dispatched_by_name = serializers.CharField(source="dispatched_by.username", default="", read_only=True)

    class Meta:
        model = Shipment
        fields = [
            "id",
            "shipment_number",
            "sales_order",
            "order_number",
            "project",
            "project_code",
            "customer_name",
            "unit_code",
            "shipped_qty",
            "vehicle_no",
            "lr_number",
            "carrier_name",
            "notes",
            "status",
            "dispatched_by_name",
            "dispatched_at",
        ]
        read_only_fields = ["shipment_number", "project", "dispatched_by", "dispatched_at"]
