from rest_framework import serializers

from core.models import get_effective_today
from .models import (
    DeadlineRescheduleLog,
    DeliveryDateChangeRequest,
    Milestone,
    Project,
    ProjectNote,
    Requirement,
    RequirementRevision,
    Task,
    compute_timing_state,
)


class RequirementRevisionSerializer(serializers.ModelSerializer):
    requested_by_name = serializers.CharField(source="requested_by.username", default="", read_only=True)
    approved_by_name = serializers.CharField(source="approved_by.username", default="", read_only=True)

    class Meta:
        model = RequirementRevision
        fields = [
            "id",
            "requirement",
            "revision_number",
            "summary",
            "changes_json",
            "cost_impact_inr",
            "schedule_impact_days",
            "status",
            "requested_by_name",
            "approved_by_name",
            "approved_at",
            "created_at",
        ]


class RequirementSerializer(serializers.ModelSerializer):
    unit_code = serializers.CharField(source="unit.code", read_only=True)
    product_name = serializers.CharField(source="product.name", default="", read_only=True)
    assignee_name = serializers.SerializerMethodField()
    reviewer_name = serializers.SerializerMethodField()
    approved_by_name = serializers.SerializerMethodField()
    timing_state = serializers.SerializerMethodField()
    delta_days = serializers.SerializerMethodField()
    revisions = RequirementRevisionSerializer(many=True, read_only=True)

    class Meta:
        model = Requirement
        fields = [
            "id",
            "project",
            "req_code",
            "product",
            "product_name",
            "title",
            "scope",
            "quantity",
            "unit",
            "unit_code",
            "dimensions",
            "load_capacity",
            "finish",
            "material",
            "wheel_details",
            "site_details",
            "drawing_reference",
            "drawing_file",
            "priority",
            "assignee",
            "assignee_name",
            "reviewer",
            "reviewer_name",
            "acceptance_criteria",
            "due_date",
            "status",
            "signed_off_baseline",
            "baseline_version",
            "approved_by",
            "approved_by_name",
            "approved_at",
            "timing_state",
            "delta_days",
            "revisions",
            "created_at",
        ]
        read_only_fields = ["status", "signed_off_baseline", "baseline_version", "approved_by", "approved_at", "req_code"]

    def get_assignee_name(self, obj):
        if not obj.assignee:
            return ""
        return obj.assignee.get_full_name() or obj.assignee.username

    def get_reviewer_name(self, obj):
        if not obj.reviewer:
            return ""
        return obj.reviewer.get_full_name() or obj.reviewer.username

    def get_approved_by_name(self, obj):
        if not obj.approved_by:
            return ""
        return obj.approved_by.get_full_name() or obj.approved_by.username

    def get_timing_state(self, obj):
        state, _ = compute_timing_state(obj.due_date, "Completed" if obj.status == Requirement.STATUS_APPROVED else "Open")
        return state

    def get_delta_days(self, obj):
        _, delta = compute_timing_state(obj.due_date, "Completed" if obj.status == Requirement.STATUS_APPROVED else "Open")
        return delta


class MilestoneSerializer(serializers.ModelSerializer):
    owner_name = serializers.SerializerMethodField()
    timing_state = serializers.SerializerMethodField()
    delta_days = serializers.SerializerMethodField()
    at_risk = serializers.SerializerMethodField()
    at_risk_reasons = serializers.SerializerMethodField()
    depends_on_titles = serializers.SerializerMethodField()

    class Meta:
        model = Milestone
        fields = [
            "id",
            "project",
            "title",
            "description",
            "owner",
            "owner_name",
            "weight",
            "due_date",
            "status",
            "is_blocked",
            "blocker_reason",
            "next_action",
            "depends_on",
            "depends_on_titles",
            "sort_order",
            "completed_at",
            "timing_state",
            "delta_days",
            "at_risk",
            "at_risk_reasons",
        ]

    def get_owner_name(self, obj):
        return obj.owner.get_full_name() or obj.owner.username

    def get_timing_state(self, obj):
        state, _ = obj.timing_info()
        return state

    def get_delta_days(self, obj):
        _, delta = obj.timing_info()
        return delta

    def get_at_risk(self, obj):
        at_risk, _ = obj.downstream_risk_info()
        return at_risk

    def get_at_risk_reasons(self, obj):
        _, reasons = obj.downstream_risk_info()
        return reasons

    def get_depends_on_titles(self, obj):
        return list(obj.depends_on.values_list("title", flat=True))


class TaskSerializer(serializers.ModelSerializer):
    assignee_name = serializers.SerializerMethodField()

    class Meta:
        model = Task
        fields = ["id", "project", "milestone", "title", "assignee", "assignee_name", "due_date", "status", "notes"]

    def get_assignee_name(self, obj):
        if not obj.assignee:
            return ""
        return obj.assignee.get_full_name() or obj.assignee.username


class ProjectNoteSerializer(serializers.ModelSerializer):
    author_name = serializers.SerializerMethodField()

    class Meta:
        model = ProjectNote
        fields = ["id", "project", "author", "author_name", "note", "created_at"]
        read_only_fields = ["author"]

    def get_author_name(self, obj):
        if not obj.author:
            return "System"
        return obj.author.get_full_name() or obj.author.username


class DeadlineRescheduleLogSerializer(serializers.ModelSerializer):
    editor_name = serializers.CharField(source="editor.username", default="", read_only=True)
    approved_by_name = serializers.CharField(source="approved_by.username", default="", read_only=True)

    class Meta:
        model = DeadlineRescheduleLog
        fields = ["id", "entity_type", "entity_id", "project", "old_date", "new_date", "reason", "editor_name", "approved_by_name", "timestamp"]


class DeliveryDateChangeRequestSerializer(serializers.ModelSerializer):
    requested_by_name = serializers.CharField(source="requested_by.username", default="", read_only=True)
    reviewed_by_name = serializers.CharField(source="reviewed_by.username", default="", read_only=True)

    class Meta:
        model = DeliveryDateChangeRequest
        fields = [
            "id",
            "project",
            "old_date",
            "requested_new_date",
            "reason",
            "status",
            "requested_by_name",
            "reviewed_by_name",
            "reviewed_at",
            "created_at",
        ]


class ProjectListSerializer(serializers.ModelSerializer):
    customer_name = serializers.CharField(source="customer.name", read_only=True)
    owner_name = serializers.SerializerMethodField()
    progress = serializers.SerializerMethodField()
    nearest_deadline = serializers.SerializerMethodField()
    delivery_timing_state = serializers.SerializerMethodField()
    delivery_delta_days = serializers.SerializerMethodField()

    class Meta:
        model = Project
        fields = [
            "id",
            "project_code",
            "customer",
            "customer_name",
            "title",
            "description",
            "received_date",
            "owner",
            "owner_name",
            "committed_delivery_date",
            "delivery_timing_state",
            "delivery_delta_days",
            "status",
            "latest_update",
            "next_action",
            "progress",
            "nearest_deadline",
            "updated_at",
        ]
        read_only_fields = ["project_code"]

    def get_owner_name(self, obj):
        return obj.owner.get_full_name() or obj.owner.username

    def get_progress(self, obj):
        return obj.milestone_progress()

    def get_nearest_deadline(self, obj):
        return obj.nearest_deadline_summary()

    def get_delivery_timing_state(self, obj):
        state, _ = compute_timing_state(obj.committed_delivery_date, obj.status, get_effective_today())
        return state

    def get_delivery_delta_days(self, obj):
        _, delta = compute_timing_state(obj.committed_delivery_date, obj.status, get_effective_today())
        return delta


class ProjectDetailSerializer(ProjectListSerializer):
    requirements = RequirementSerializer(many=True, read_only=True)
    milestones = MilestoneSerializer(many=True, read_only=True)
    tasks = TaskSerializer(many=True, read_only=True)
    notes = ProjectNoteSerializer(many=True, read_only=True)
    reschedule_logs = DeadlineRescheduleLogSerializer(many=True, read_only=True)
    delivery_date_requests = DeliveryDateChangeRequestSerializer(many=True, read_only=True)
    linked_records = serializers.SerializerMethodField()

    class Meta(ProjectListSerializer.Meta):
        fields = ProjectListSerializer.Meta.fields + [
            "requirements",
            "milestones",
            "tasks",
            "notes",
            "reschedule_logs",
            "delivery_date_requests",
            "linked_records",
        ]

    def get_linked_records(self, obj):
        from finance.models import Invoice
        from logistics.models import Shipment
        from production.models import WorkOrder
        from purchasing.models import PurchaseOrder
        from quality.models import QCInspection

        quotations = [
            {
                "id": q.id,
                "quote_number": q.quote_number,
                "version": q.version,
                "status": q.status,
                "selling_price_inr": str(q.selling_price_inr),
                "promised_delivery_date": q.promised_delivery_date.isoformat() if q.promised_delivery_date else None,
            }
            for q in obj.quotations.all().order_by("-version")
        ]
        orders = [
            {
                "id": o.id,
                "order_number": o.order_number,
                "product_name": o.product.name if o.product else o.title,
                "quantity": str(o.quantity),
                "unit_code": o.unit.code,
                "status": o.status,
                "selling_price_inr": str(o.selling_price_inr),
                "committed_delivery_date": o.committed_delivery_date.isoformat() if o.committed_delivery_date else None,
            }
            for o in obj.sales_orders.select_related("product", "unit").all()
        ]
        work_orders = [
            {
                "id": w.id,
                "wo_number": w.wo_number,
                "sales_order_id": w.sales_order_id,
                "order_number": w.sales_order.order_number,
                "planned_qty": str(w.planned_qty),
                "completed_qty": str(w.completed_qty),
                "status": w.status,
            }
            for w in WorkOrder.objects.filter(project=obj).select_related("sales_order")
        ]
        qc_records = [
            {
                "id": qc.id,
                "work_order_id": qc.work_order_id,
                "sales_order_id": qc.sales_order_id,
                "inspected_qty": str(qc.inspected_qty),
                "accepted_qty": str(qc.accepted_qty),
                "rejected_qty": str(qc.rejected_qty),
                "is_reinspection": qc.is_reinspection,
                "inspected_at": qc.inspected_at.isoformat(),
            }
            for qc in QCInspection.objects.filter(sales_order__project=obj)
        ]
        shipments = [
            {
                "id": s.id,
                "shipment_number": s.shipment_number,
                "sales_order_id": s.sales_order_id,
                "shipped_qty": str(s.shipped_qty),
                "status": s.status,
                "dispatched_at": s.dispatched_at.isoformat(),
            }
            for s in Shipment.objects.filter(project=obj)
        ]
        invoices = [
            {
                "id": inv.id,
                "invoice_number": inv.invoice_number,
                "sales_order_id": inv.sales_order_id,
                "billed_qty": str(inv.billed_qty),
                "total_amount_inr": str(inv.total_amount_inr),
                "paid_amount_inr": str(inv.paid_amount_inr),
                "open_balance_inr": str(inv.open_balance_inr),
                "status": inv.status,
            }
            for inv in Invoice.objects.filter(project=obj)
        ]
        purchase_orders = [
            {
                "id": po.id,
                "po_number": po.po_number,
                "vendor_code": po.vendor.code,
                "vendor_name": po.vendor.name,
                "status": po.status,
                "promised_date": po.promised_date.isoformat() if po.promised_date else None,
            }
            for po in PurchaseOrder.objects.filter(project=obj).select_related("vendor")
        ]
        return {
            "quotations": quotations,
            "sales_orders": orders,
            "work_orders": work_orders,
            "qc_records": qc_records,
            "shipments": shipments,
            "invoices": invoices,
            "purchase_orders": purchase_orders,
        }
