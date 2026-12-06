from rest_framework import serializers

from .models import WorkOrder, WorkOrderOperation


class WorkOrderOperationSerializer(serializers.ModelSerializer):
    assignee_name = serializers.SerializerMethodField()

    class Meta:
        model = WorkOrderOperation
        fields = [
            "id",
            "work_order",
            "sequence",
            "name",
            "assignee",
            "assignee_name",
            "status",
            "planned_qty",
            "completed_qty",
            "labor_hours",
            "labor_cost_rate_inr",
            "is_outside_processing",
            "outside_processing_cost_inr",
            "hold_reason",
            "started_at",
            "completed_at",
        ]

    def get_assignee_name(self, obj):
        if not obj.assignee:
            return ""
        return obj.assignee.get_full_name() or obj.assignee.username


class WorkOrderSerializer(serializers.ModelSerializer):
    order_number = serializers.CharField(source="sales_order.order_number", read_only=True)
    project_code = serializers.CharField(source="project.project_code", read_only=True)
    customer_name = serializers.CharField(source="sales_order.customer.name", read_only=True)
    product_title = serializers.CharField(source="sales_order.title", read_only=True)
    unit_code = serializers.CharField(source="sales_order.unit.code", read_only=True)
    bom_label = serializers.SerializerMethodField()
    operations = WorkOrderOperationSerializer(many=True, read_only=True)
    floor_balances = serializers.SerializerMethodField()

    class Meta:
        model = WorkOrder
        fields = [
            "id",
            "wo_number",
            "sales_order",
            "order_number",
            "project",
            "project_code",
            "customer_name",
            "product_title",
            "unit_code",
            "bom",
            "bom_label",
            "planned_qty",
            "completed_qty",
            "status",
            "hold_reason",
            "notes",
            "released_at",
            "completed_at",
            "operations",
            "floor_balances",
            "created_at",
        ]
        read_only_fields = ["wo_number", "project", "status", "released_at", "completed_at"]

    def get_bom_label(self, obj):
        return f"{obj.bom.bom_code} v{obj.bom.version}"

    def get_floor_balances(self, obj):
        from inventory.services import get_work_order_material_status
        return get_work_order_material_status(obj)
