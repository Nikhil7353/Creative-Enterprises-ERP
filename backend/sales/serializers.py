from decimal import Decimal, InvalidOperation
from rest_framework import serializers

from .models import BOM, BOMLine, BOMOperation, Quotation, SalesOrder


class QuotationSerializer(serializers.ModelSerializer):
    created_by_name = serializers.SerializerMethodField()
    lead_code = serializers.CharField(source="lead.lead_code", read_only=True, default="")
    project_code = serializers.CharField(source="project.project_code", read_only=True)
    customer_name = serializers.CharField(source="customer.name", read_only=True)
    unit_code = serializers.CharField(source="unit.code", read_only=True)
    product_name = serializers.CharField(source="product.name", default="", read_only=True)
    total_estimated_cost_inr = serializers.DecimalField(max_digits=14, decimal_places=2, read_only=True)
    converted_order_id = serializers.SerializerMethodField()
    approved_by_name = serializers.SerializerMethodField()
    rejected_by_name = serializers.SerializerMethodField()

    class Meta:
        model = Quotation
        fields = [
            "id",
            "quote_number",
            "version",
            "lead",
            "lead_code",
            "project",
            "project_code",
            "requirement",
            "customer",
            "customer_name",
            "product",
            "product_name",
            "title",
            "quantity",
            "unit",
            "unit_code",
            "dimensions",
            "load_capacity",
            "finish",
            "wheel_details",
            "estimated_material_cost_inr",
            "estimated_labor_cost_inr",
            "estimated_outside_processing_cost_inr",
            "total_estimated_cost_inr",
            "selling_price_inr",
            "promised_delivery_date",
            *Quotation.PRINT_FIELDS,
            "status",
            "notes",
            "approved_by",
            "approved_by_name",
            "approved_at",
            "submitted_at",
            "rejection_reason",
            "rejected_by",
            "rejected_by_name",
            "rejected_at",
            "converted_order_id",
            "created_at",
            "created_by",
            "created_by_name",
        ]
        read_only_fields = [
            "quote_number",
            "version",
            "status",
            "approved_by",
            "approved_at",
            "submitted_at",
            "rejection_reason",
            "rejected_by",
            "rejected_at",
            "created_by",
        ]

    def validate_extra_lines(self, value):
        if not isinstance(value, list) or len(value) > 20:
            raise serializers.ValidationError("Send up to 20 extra lines.")
        clean = []
        for row in value:
            description = str(row.get("description") or "").strip() if isinstance(row, dict) else ""
            if not description or len(description) > 200:
                raise serializers.ValidationError("Every extra line needs a description of up to 200 characters.")
            try:
                amount = Decimal(str(row.get("amount")))
                amount = amount.quantize(Decimal("0.01")) if amount.is_finite() else Decimal("0")
            except (InvalidOperation, ValueError):
                raise serializers.ValidationError(f"Enter an amount for “{description}”.")
            if not Decimal("0") < amount < Decimal("1000000000"):
                raise serializers.ValidationError(f"The amount for “{description}” must be more than zero.")
            clean.append({"description": description, "amount": str(amount)})
        return clean

    def validate(self, attrs):
        inst = self.instance
        extras = attrs.get("extra_lines", inst.extra_lines if inst else [])
        price = attrs.get("selling_price_inr", inst.selling_price_inr if inst else None)
        if extras and price is not None and sum(Decimal(x["amount"]) for x in extras) >= price:
            raise serializers.ValidationError({"selling_price_inr": "The total must be more than the extra lines added together."})
        errors = {}
        request = self.context.get("request")
        customer = attrs.get("customer", inst.customer if inst else None)
        project = attrs.get("project", inst.project if inst else None)
        lead = attrs.get("lead", inst.lead if inst else None)
        if project is not None and customer is not None and project.customer_id != customer.id:
            errors["project"] = f"{project.project_code} is for {project.customer.name}, not {customer.name}."
        if attrs.get("lead") is not None and request is not None:
            from .models import Lead
            from .scoping import leads_for

            if not leads_for(request.user, Lead.objects.filter(pk=attrs["lead"].pk)).exists():
                errors["lead"] = "That lead is not in your list."
        if "lead" not in errors and lead is not None and customer is not None and lead.company_id and lead.company_id != customer.id:
            errors["lead"] = f"{lead.lead_code} is for {lead.company.name}, not {customer.name}."
        delivery = attrs.get("promised_delivery_date")
        if delivery and (inst is None or delivery != inst.promised_delivery_date):
            from core.models import get_effective_today

            if delivery < get_effective_today():
                errors["promised_delivery_date"] = "The promised delivery date cannot be in the past."
        if errors:
            raise serializers.ValidationError(errors)
        return attrs

    def get_converted_order_id(self, obj):
        order = getattr(obj, "converted_order", None)
        return order.id if order else None

    def get_created_by_name(self, obj):
        if not obj.created_by:
            return ""
        return obj.created_by.get_full_name() or obj.created_by.username

    def get_approved_by_name(self, obj):
        return (obj.approved_by.get_full_name() or obj.approved_by.username) if obj.approved_by else ""

    def get_rejected_by_name(self, obj):
        return (obj.rejected_by.get_full_name() or obj.rejected_by.username) if obj.rejected_by else ""


class BOMLineSerializer(serializers.ModelSerializer):
    item_code = serializers.CharField(source="item.code", read_only=True)
    item_name = serializers.CharField(source="item.name", read_only=True)
    unit_code = serializers.CharField(source="unit.code", read_only=True)

    class Meta:
        model = BOMLine
        fields = ["id", "bom", "item", "item_code", "item_name", "qty_per_unit", "unit", "unit_code", "operation_step", "notes"]
        read_only_fields = ["bom"]


class BOMOperationSerializer(serializers.ModelSerializer):
    class Meta:
        model = BOMOperation
        fields = [
            "id",
            "bom",
            "sequence",
            "name",
            "estimated_hours",
            "labor_rate_inr",
            "is_outside_processing",
            "estimated_outside_cost_inr",
            "instructions",
        ]
        read_only_fields = ["bom"]


class BOMSerializer(serializers.ModelSerializer):
    lines = BOMLineSerializer(many=True, read_only=True)
    operations = BOMOperationSerializer(many=True, read_only=True)
    product_name = serializers.CharField(source="product.name", default="", read_only=True)
    order_number = serializers.CharField(source="sales_order.order_number", default="", read_only=True)

    class Meta:
        model = BOM
        fields = [
            "id",
            "bom_code",
            "version",
            "product",
            "product_name",
            "sales_order",
            "order_number",
            "title",
            "status",
            "notes",
            "approved_by",
            "approved_at",
            "lines",
            "operations",
            "created_at",
        ]
        read_only_fields = ["bom_code", "version", "status", "approved_by", "approved_at"]


class SalesOrderListSerializer(serializers.ModelSerializer):
    project_code = serializers.CharField(source="project.project_code", read_only=True)
    project_title = serializers.CharField(source="project.title", read_only=True)
    customer_name = serializers.CharField(source="customer.name", read_only=True)
    product_name = serializers.CharField(source="product.name", default="", read_only=True)
    unit_code = serializers.CharField(source="unit.code", read_only=True)
    work_order_count = serializers.SerializerMethodField()
    shipped_qty = serializers.SerializerMethodField()
    qc_accepted_qty = serializers.SerializerMethodField()
    invoiced_amount_inr = serializers.SerializerMethodField()

    class Meta:
        model = SalesOrder
        fields = [
            "id",
            "order_number",
            "source_quotation",
            "project",
            "project_code",
            "project_title",
            "customer",
            "customer_name",
            "product",
            "product_name",
            "title",
            "quantity",
            "unit",
            "unit_code",
            "committed_delivery_date",
            "selling_price_inr",
            "specs_snapshot",
            "cost_estimate_snapshot",
            "status",
            "work_order_count",
            "qc_accepted_qty",
            "shipped_qty",
            "invoiced_amount_inr",
            "created_at",
        ]

    def get_work_order_count(self, obj):
        from production.models import WorkOrder
        return WorkOrder.objects.filter(sales_order=obj).count()

    def get_qc_accepted_qty(self, obj):
        from django.db.models import Sum
        from quality.models import QCInspection
        val = QCInspection.objects.filter(sales_order=obj).aggregate(s=Sum("accepted_qty"))["s"] or Decimal("0.000")
        return str(val)

    def get_shipped_qty(self, obj):
        from django.db.models import Sum
        from logistics.models import Shipment
        val = Shipment.objects.filter(sales_order=obj).aggregate(s=Sum("shipped_qty"))["s"] or Decimal("0.000")
        return str(val)

    def get_invoiced_amount_inr(self, obj):
        from django.db.models import Sum
        from finance.models import Invoice
        val = Invoice.objects.filter(sales_order=obj).aggregate(s=Sum("total_amount_inr"))["s"] or Decimal("0.00")
        return str(val)


class SalesOrderDetailSerializer(SalesOrderListSerializer):
    material_plan = serializers.SerializerMethodField()
    work_orders = serializers.SerializerMethodField()
    qc_summary = serializers.SerializerMethodField()
    dispatch_summary = serializers.SerializerMethodField()
    finance_summary = serializers.SerializerMethodField()
    boms = serializers.SerializerMethodField()

    class Meta(SalesOrderListSerializer.Meta):
        fields = SalesOrderListSerializer.Meta.fields + [
            "boms",
            "material_plan",
            "work_orders",
            "qc_summary",
            "dispatch_summary",
            "finance_summary",
        ]

    def get_boms(self, obj):
        boms = list(BOM.objects.filter(sales_order=obj).prefetch_related("lines__item", "lines__unit", "operations"))
        if not boms and obj.product_id:
            boms = list(BOM.objects.filter(product=obj.product, sales_order__isnull=True).prefetch_related("lines__item", "lines__unit", "operations"))
        return BOMSerializer(boms, many=True).data

    def get_material_plan(self, obj):
        from inventory.services import compute_order_material_plan
        return compute_order_material_plan(obj)

    def get_work_orders(self, obj):
        from production.models import WorkOrder
        from production.serializers import WorkOrderSerializer
        wos = WorkOrder.objects.filter(sales_order=obj).prefetch_related("operations__assignee")
        return WorkOrderSerializer(wos, many=True).data

    def get_qc_summary(self, obj):
        from quality.services import get_order_qc_summary
        return get_order_qc_summary(obj)

    def get_dispatch_summary(self, obj):
        from logistics.services import get_order_dispatch_summary
        return get_order_dispatch_summary(obj)

    def get_finance_summary(self, obj):
        from finance.services import get_order_finance_summary
        return get_order_finance_summary(obj)
