from rest_framework import serializers

from .models import QCInspection, ReworkItem


class QCInspectionSerializer(serializers.ModelSerializer):
    wo_number = serializers.CharField(source="work_order.wo_number", read_only=True)
    order_number = serializers.CharField(source="sales_order.order_number", read_only=True)
    inspector_name = serializers.CharField(source="inspector.username", default="", read_only=True)

    class Meta:
        model = QCInspection
        fields = [
            "id",
            "qc_number",
            "work_order",
            "wo_number",
            "sales_order",
            "order_number",
            "inspected_qty",
            "accepted_qty",
            "rejected_qty",
            "dimensions_ok",
            "finish_ok",
            "wheel_fitment_ok",
            "defect_notes",
            "is_reinspection",
            "parent_rework",
            "inspector_name",
            "inspected_at",
        ]


class ReworkItemSerializer(serializers.ModelSerializer):
    wo_number = serializers.CharField(source="work_order.wo_number", read_only=True)
    order_number = serializers.CharField(source="sales_order.order_number", read_only=True)
    source_qc_number = serializers.CharField(source="source_qc.qc_number", read_only=True)
    pending_reinspection_qty = serializers.DecimalField(max_digits=14, decimal_places=3, read_only=True)

    class Meta:
        model = ReworkItem
        fields = [
            "id",
            "rework_number",
            "work_order",
            "wo_number",
            "sales_order",
            "order_number",
            "source_qc",
            "source_qc_number",
            "rework_qty",
            "reinspected_qty",
            "pending_reinspection_qty",
            "status",
            "defect_notes",
            "rework_notes",
            "created_at",
            "completed_at",
        ]
