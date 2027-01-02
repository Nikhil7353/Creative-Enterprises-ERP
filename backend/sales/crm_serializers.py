import json
from decimal import Decimal

from django.db.models import Q
from rest_framework import serializers

from .phone import find_contact_by_phone, is_valid_phone, last10
from .payment_details import clean_paid_to, clean_upi_app, refuse_double_entry
from .scoping import contacts_for, leads_for

from core.models import get_effective_today
from projects.models import compute_timing_state
from .models import FollowUp, Lead, LeadProduct, LeadSource, SalesContact, SalesPaymentCollection, SalesTask, SalesTaskComment


def check_links_in_scope(serializer, attrs):
    """A lead or contact being linked must be one this user can already see. Links that were there before stay."""
    request = serializer.context.get("request")
    if request is None:
        return
    errors = {}
    for field, visible, model in (("lead", leads_for, Lead), ("contact", contacts_for, SalesContact)):
        obj = attrs.get(field)
        if obj is None or (serializer.instance and getattr(serializer.instance, f"{field}_id") == obj.pk):
            continue
        if not visible(request.user, model.objects.filter(pk=obj.pk)).exists():
            errors[field] = f"That {field} is not in your list."
    extra = {c.pk for c in attrs.get("additional_contacts") or []}
    if extra and serializer.instance:
        extra -= set(serializer.instance.additional_contacts.values_list("pk", flat=True))
    if extra and contacts_for(request.user, SalesContact.objects.filter(pk__in=extra)).count() != len(extra):
        errors["additional_contacts"] = "One of these contacts is not in your list."
    if errors:
        raise serializers.ValidationError(errors)


class SalesContactSerializer(serializers.ModelSerializer):
    company_name = serializers.SerializerMethodField()
    company_name_text = serializers.CharField(required=False, allow_blank=True)
    company_code = serializers.CharField(source="company.code", default="", read_only=True)
    created_by_name = serializers.SerializerMethodField()
    leads_count = serializers.SerializerMethodField()
    product_names = serializers.SerializerMethodField()
    full_name = serializers.CharField(required=False)

    class Meta:
        model = SalesContact
        fields = [
            "id",
            "company",
            "company_name",
            "company_name_text",
            "company_code",
            "company_type",
            "first_name",
            "last_name",
            "full_name",
            "designation",
            "department",
            "phone",
            "whatsapp",
            "email",
            "date_of_birth",
            "anniversary_date",
            "country",
            "state",
            "city",
            "pincode",
            "address",
            "linkedin_url",
            "twitter_url",
            "youtube_url",
            "facebook_url",
            "instagram_url",
            "tags",
            "alternate_phone_1",
            "alternate_phone_2",
            "is_primary",
            "notes",
            "created_by",
            "created_by_name",
            "leads_count",
            "product_names",
            "created_at",
            "updated_at",
        ]
        read_only_fields = ["created_by", "created_at", "updated_at"]

    def validate(self, attrs):
        for field in ("phone", "whatsapp", "alternate_phone_1", "alternate_phone_2"):
            value = (attrs.get(field) or "").strip()
            if value and not is_valid_phone(value):
                raise serializers.ValidationError({field: "Enter a valid phone number: 10 digits, with optional +91 or 0."})
        phone = (attrs.get("phone") or "").strip()
        if phone and (self.instance is None or last10(phone) != last10(self.instance.phone)):
            existing = find_contact_by_phone(
                SalesContact.objects.all(), phone, exclude_id=getattr(self.instance, "id", None)
            )
            if existing:
                request = self.context.get("request")
                visible = request and contacts_for(request.user, SalesContact.objects.filter(pk=existing.pk)).exists()
                error = {"phone": "This mobile number is already saved as a contact."}
                if visible:
                    error = {
                        "phone": f"This mobile number is already saved for {existing.full_name}.",
                        "existing_contact_id": existing.id,
                    }
                raise serializers.ValidationError(error)
        if attrs.get("company"):
            attrs["company_name_text"] = ""
        if "first_name" in attrs or "last_name" in attrs:
            first_name = attrs.get("first_name", getattr(self.instance, "first_name", ""))
            last_name = attrs.get("last_name", getattr(self.instance, "last_name", ""))
            full_name = " ".join(part.strip() for part in (first_name, last_name) if part.strip())
            if not full_name:
                raise serializers.ValidationError({"first_name": "Enter a first or last name."})
            attrs["full_name"] = full_name
        elif "full_name" in attrs:
            parts = attrs["full_name"].strip().split(maxsplit=1)
            if not parts:
                raise serializers.ValidationError({"full_name": "This field may not be blank."})
            attrs["first_name"] = parts[0]
            attrs["last_name"] = parts[1] if len(parts) > 1 else ""
        elif not self.instance:
            raise serializers.ValidationError({"first_name": "Enter a first or last name."})
        return attrs

    def get_company_name(self, obj):
        if obj.company:
            return obj.company.name
        return obj.company_name_text

    def get_created_by_name(self, obj):
        if not obj.created_by:
            return ""
        return obj.created_by.get_full_name() or obj.created_by.username

    def get_product_names(self, obj):
        """Products on this contact's leads, limited to leads the user may see (set by the viewset)."""
        names = []
        for ld in [*getattr(obj, "visible_leads", []), *getattr(obj, "visible_additional_leads", [])]:
            line_names = [line.display_name for line in ld.product_lines.all()]
            for name in [ld.product.name if ld.product else "", *line_names]:
                if name and name not in names:
                    names.append(name)
        return names

    def get_leads_count(self, obj):
        return Lead.objects.filter(Q(contact=obj) | Q(additional_contacts=obj)).distinct().count()


class LeadProductSerializer(serializers.ModelSerializer):
    product_code = serializers.CharField(source="product.code", default="", read_only=True)
    # The catalogue name, or the typed custom item, so every screen can show one name.
    product_name = serializers.CharField(source="display_name", read_only=True)
    custom_name = serializers.CharField(max_length=200, required=False, allow_blank=True, trim_whitespace=True)

    class Meta:
        model = LeadProduct
        fields = ["id", "product", "product_code", "product_name", "custom_name", "quantity", "unit_price_inr"]
        read_only_fields = ["id"]

    def validate_quantity(self, value):
        if value != value.to_integral_value():
            raise serializers.ValidationError("Quantity must be a whole number.")
        return value

    def validate(self, attrs):
        if attrs.get("product"):
            attrs["custom_name"] = ""
        elif not attrs.get("custom_name"):
            raise serializers.ValidationError("Pick a product or type a custom item for each product line.")
        return attrs


def document_data(document) -> dict:
    by = document.uploaded_by
    return {
        "id": document.id, "name": document.name, "size": document.size, "created_at": document.created_at,
        "uploaded_by": (by.get_full_name() or by.username) if by else "",
    }


class LeadSerializer(serializers.ModelSerializer):
    value_inr = serializers.DecimalField(max_digits=14, decimal_places=2, read_only=True)
    work_progress = serializers.SerializerMethodField()
    company_display_name = serializers.SerializerMethodField()
    contact_display_name = serializers.SerializerMethodField()
    documents = serializers.SerializerMethodField()
    tags = serializers.ListField(
        child=serializers.CharField(max_length=40, trim_whitespace=True),
        required=False,
        default=list,
    )
    product_code = serializers.CharField(source="product.code", default="", read_only=True)
    product_name = serializers.CharField(source="product.name", default="", read_only=True)
    assigned_to_name = serializers.SerializerMethodField()
    followups_count = serializers.SerializerMethodField()
    pending_followups_count = serializers.SerializerMethodField()
    additional_contact_names = serializers.SerializerMethodField()
    additional_contacts = serializers.PrimaryKeyRelatedField(
        queryset=SalesContact.objects.all(),
        many=True,
        required=False,
    )
    product_lines = LeadProductSerializer(many=True, required=False)
    indiamart = serializers.SerializerMethodField()
    call_attempts = serializers.SerializerMethodField()
    payment_summary = serializers.SerializerMethodField()

    class Meta:
        model = Lead
        fields = [
            "id",
            "lead_code",
            "title",
            "pipeline",
            "company",
            "company_name",
            "company_display_name",
            "company_type",
            "contact",
            "contact_name",
            "contact_display_name",
            "contact_phone",
            "contact_email",
            "additional_contacts",
            "additional_contact_names",
            "product",
            "product_code",
            "product_name",
            "quantity",
            "product_lines",
            "estimated_value_inr",
            "value_inr",
            "source",
            "stage",
            "priority",
            "next_followup_date",
            "expected_close_date",
            "actual_close_date",
            "documents",
            "assigned_to",
            "assigned_to_name",
            "notes",
            "tags",
            "lost_reason",
            "followups_count",
            "pending_followups_count",
            "indiamart",
            "call_attempts",
            "stage_changed_at",
            "estimated_delivery_date",
            "work_progress",
            "deal_value_inr",
            "advance_percent",
            "advance_asked_inr",
            "payment_summary",
            "created_at",
            "updated_at",
        ]
        read_only_fields = [
            "lead_code", "stage_changed_at", "value_inr", "estimated_delivery_date", "deal_value_inr", "advance_percent", "advance_asked_inr",
            "created_at", "updated_at",
        ]

    def validate(self, attrs):
        attrs = super().validate(attrs)
        check_links_in_scope(self, attrs)
        return attrs

    def to_internal_value(self, data):
        # With a document attached the form arrives as multipart: lists are JSON text and "nothing" is "".
        multipart = hasattr(data, "dict")
        data = data.dict() if multipart else data.copy()
        if multipart:
            for field_name, value in data.items():
                if value == "" and getattr(self.fields.get(field_name), "allow_null", False):
                    data[field_name] = None
        for field_name in ("additional_contacts", "product_lines", "tags"):
            value = data.get(field_name)
            if isinstance(value, str):
                try:
                    data[field_name] = json.loads(value)
                except (TypeError, ValueError):
                    raise serializers.ValidationError({
                        field_name: "Expected a valid JSON array.",
                    })
        return super().to_internal_value(data)

    def get_work_progress(self, obj):
        from .work_progress import work_progress

        return work_progress(obj)

    def get_documents(self, obj):
        return [document_data(d) for d in obj.documents.all()]

    def get_company_display_name(self, obj):
        if obj.company:
            return obj.company.name
        return obj.company_name

    def get_contact_display_name(self, obj):
        if obj.contact:
            return obj.contact.full_name
        return obj.contact_name

    def get_additional_contact_names(self, obj):
        return [contact.full_name for contact in obj.additional_contacts.all()]

    def validate_source(self, value):
        name = " ".join((value or "").split())
        match = LeadSource.objects.filter(name__iexact=name, is_active=True).first()
        if not match:
            unchanged = self.instance is not None and self.instance.source == value
            if unchanged:
                return value
            raise serializers.ValidationError(f"\"{name}\" is not a lead source. Add it with \"Add New Source\" first.")
        return match.name

    def get_indiamart(self, obj):
        """The latest IndiaMART enquiry behind this lead, with its call-by time."""
        enquiries = sorted(obj.indiamart_enquiries.all(), key=lambda e: e.received_at, reverse=True)
        if not enquiries:
            return None
        from datetime import timedelta

        from .models import IndiaMartSettings

        if "_indiamart_alert_hours" not in self.context:
            self.context["_indiamart_alert_hours"] = IndiaMartSettings.load().alert_after_hours
        latest = enquiries[0]
        due_at = latest.received_at + timedelta(hours=self.context["_indiamart_alert_hours"])
        return {
            "query_id": latest.unique_query_id,
            "query_type": latest.query_type,
            "received_at": latest.received_at,
            "due_at": due_at,
            "contacted": bool(latest.first_contacted_at) or obj.stage != Lead.STAGE_NEW,
            "product_name": latest.product_name or latest.mcat_name,
            "message": latest.message,
            "sender_city": latest.sender_city,
            "sender_state": latest.sender_state,
            "enquiry_count": len(enquiries),
            "is_test": latest.is_test,
        }

    def get_assigned_to_name(self, obj):
        if not obj.assigned_to:
            return ""
        return obj.assigned_to.get_full_name() or obj.assigned_to.username

    @staticmethod
    def _legacy_product_line(validated_data):
        product = validated_data.get("product")
        if not product:
            return []
        return [{
            "product": product,
            "quantity": validated_data.get("quantity") or Decimal("1.000"),
        }]

    @staticmethod
    def _replace_product_lines(lead, product_lines):
        lead.product_lines.all().delete()
        LeadProduct.objects.bulk_create([
            LeadProduct(lead=lead, **line)
            for line in product_lines
        ])
        # The lead's single "product" field mirrors its first catalogue line; custom items have none.
        first_line = next((line for line in product_lines if line.get("product")), None) or (product_lines[0] if product_lines else None)
        lead.product = first_line.get("product") if first_line else None
        lead.quantity = first_line["quantity"] if first_line else Decimal("1.000")
        lead.save(update_fields=["product", "quantity", "updated_at"])

    def create(self, validated_data):
        product_lines = validated_data.pop("product_lines", None)
        additional_contacts = validated_data.pop("additional_contacts", [])
        if product_lines is None:
            product_lines = self._legacy_product_line(validated_data)
        lead = Lead.objects.create(**validated_data)
        lead.additional_contacts.set(additional_contacts)
        self._replace_product_lines(lead, product_lines)
        return lead

    def update(self, instance, validated_data):
        product_lines = validated_data.pop("product_lines", None)
        additional_contacts = validated_data.pop("additional_contacts", None)
        legacy_product_changed = "product" in validated_data or "quantity" in validated_data
        instance = super().update(instance, validated_data)
        if additional_contacts is not None:
            instance.additional_contacts.set(additional_contacts)
        if product_lines is not None:
            self._replace_product_lines(instance, product_lines)
        elif legacy_product_changed:
            self._replace_product_lines(instance, self._legacy_product_line({
                "product": instance.product,
                "quantity": instance.quantity,
            }))
        return instance

    def get_followups_count(self, obj):
        return len(obj.followups.all())

    def get_pending_followups_count(self, obj):
        return sum(1 for f in obj.followups.all() if f.status in (FollowUp.STATUS_PENDING, FollowUp.STATUS_RESCHEDULED))

    def get_payment_summary(self, obj):
        from .deal_terms import payment_summary

        return payment_summary(obj)

    def get_call_attempts(self, obj):
        """Completed calls since the stage last changed (or since "Keep open"), for the 3-call rule."""
        from .followup_rules import CALL_LIMIT, progress_mark

        mark = progress_mark(obj)
        count = sum(
            1
            for f in obj.followups.all()
            if f.followup_type == FollowUp.TYPE_CALL
            and f.status == FollowUp.STATUS_COMPLETED
            and f.completed_at
            and (mark is None or f.completed_at > mark)
        )
        return {"count": count, "limit": CALL_LIMIT}


class FollowUpSerializer(serializers.ModelSerializer):
    lead_code = serializers.CharField(source="lead.lead_code", default="", read_only=True)
    lead_title = serializers.CharField(source="lead.title", default="", read_only=True)
    company_name = serializers.SerializerMethodField()
    company_type = serializers.SerializerMethodField()
    contact_name = serializers.SerializerMethodField()
    contact_phone = serializers.SerializerMethodField()
    assigned_to_name = serializers.SerializerMethodField()
    timing_state = serializers.SerializerMethodField()
    delta_days = serializers.SerializerMethodField()

    class Meta:
        model = FollowUp
        fields = [
            "id",
            "lead",
            "lead_code",
            "lead_title",
            "company",
            "company_name",
            "company_type",
            "contact",
            "contact_name",
            "contact_phone",
            "followup_type",
            "subject",
            "due_date",
            "due_time",
            "status",
            "outcome",
            "completed_at",
            "assigned_to",
            "assigned_to_name",
            "timing_state",
            "delta_days",
            "created_at",
            "updated_at",
        ]
        read_only_fields = ["completed_at", "created_at", "updated_at"]

    def validate(self, attrs):
        attrs = super().validate(attrs)
        check_links_in_scope(self, attrs)
        return attrs

    def get_company_name(self, obj):
        if obj.company:
            return obj.company.name
        if obj.lead:
            return obj.lead.company.name if obj.lead.company else obj.lead.company_name
        return ""

    def get_company_type(self, obj):
        if obj.company:
            return obj.company.company_type
        if obj.lead:
            return obj.lead.company_type
        if obj.contact:
            return obj.contact.company_type
        return ""

    def get_contact_name(self, obj):
        if obj.contact:
            return obj.contact.full_name
        if obj.lead:
            return obj.lead.contact.full_name if obj.lead.contact else obj.lead.contact_name
        return ""

    def get_contact_phone(self, obj):
        if obj.contact:
            return obj.contact.phone
        if obj.lead:
            return obj.lead.contact.phone if obj.lead.contact else obj.lead.contact_phone
        return ""

    def get_assigned_to_name(self, obj):
        if not obj.assigned_to:
            return ""
        return obj.assigned_to.get_full_name() or obj.assigned_to.username

    def get_timing_state(self, obj):
        t_state, _ = compute_timing_state(obj.due_date, obj.status, get_effective_today())
        return t_state

    def get_delta_days(self, obj):
        _, delta = compute_timing_state(obj.due_date, obj.status, get_effective_today())
        return delta


class SalesPaymentCollectionSerializer(serializers.ModelSerializer):
    customer_name = serializers.CharField(source="customer.name", read_only=True)
    customer_type = serializers.CharField(source="customer.company_type", read_only=True)
    lead_code = serializers.CharField(source="lead.lead_code", default="", read_only=True)
    order_number = serializers.CharField(source="sales_order.order_number", default="", read_only=True)
    invoice_number = serializers.CharField(source="invoice.invoice_number", default="", read_only=True)
    recorded_by_name = serializers.SerializerMethodField()

    class Meta:
        model = SalesPaymentCollection
        fields = [
            "id",
            "collection_number",
            "customer",
            "customer_name",
            "customer_type",
            "lead",
            "lead_code",
            "sales_order",
            "order_number",
            "invoice",
            "invoice_number",
            "payment_type",
            "amount_inr",
            "payment_date",
            "method",
            "method_label",
            "upi_app",
            "paid_to",
            "reference_no",
            "status",
            "notes",
            "recorded_by",
            "recorded_by_name",
            "created_at",
        ]
        read_only_fields = ["collection_number", "recorded_by", "created_at"]

    def get_recorded_by_name(self, obj):
        if not obj.recorded_by:
            return ""
        return obj.recorded_by.get_full_name() or obj.recorded_by.username

    def validate(self, attrs):
        """A payment's lead and invoice must belong to the same company, and it cannot be dated in the future."""
        attrs = super().validate(attrs)
        customer = attrs.get("customer", getattr(self.instance, "customer", None))
        lead = attrs.get("lead", getattr(self.instance, "lead", None))
        invoice = attrs.get("invoice", getattr(self.instance, "invoice", None))
        request = self.context.get("request")
        errors = {}
        if attrs.get("lead") is not None and request is not None:
            if not leads_for(request.user, Lead.objects.filter(pk=attrs["lead"].pk)).exists():
                errors["lead"] = "That lead is not in your list."
        if "lead" not in errors and lead is not None and customer is not None and lead.company_id and lead.company_id != customer.id:
            errors["lead"] = f"{lead.lead_code} is for {lead.company.name}, not {customer.name}."
        if invoice is not None and customer is not None and invoice.sales_order.customer_id != customer.id:
            errors["invoice"] = f"Invoice {invoice.invoice_number} is for {invoice.sales_order.customer.name}, not {customer.name}."
        payment_date = attrs.get("payment_date")
        if payment_date and payment_date > get_effective_today():
            errors["payment_date"] = "The payment date cannot be in the future."
        if errors:
            raise serializers.ValidationError(errors)
        return self._clean_details(attrs)

    def _clean_details(self, attrs):
        method = attrs.get("method", getattr(self.instance, "method", "NEFT"))
        if "upi_app" in attrs or "method" in attrs:
            attrs["upi_app"] = clean_upi_app(attrs.get("upi_app", getattr(self.instance, "upi_app", "")), method)
        if "paid_to" in attrs:
            attrs["paid_to"] = clean_paid_to(attrs["paid_to"])
            if not attrs["paid_to"]:
                raise serializers.ValidationError({"paid_to": "Say whose account received the money."})
        if self.instance is None and not attrs.get("reference_no", "").strip():
            refuse_double_entry(
                customer_id=attrs["customer"].id, amount=attrs["amount_inr"], method=method, field="reference_no",
                paid_on=attrs.get("payment_date") or get_effective_today(),
            )
        return attrs


class SalesTaskCommentSerializer(serializers.ModelSerializer):
    author_name = serializers.SerializerMethodField()

    class Meta:
        model = SalesTaskComment
        fields = ["id", "task", "author", "author_name", "body", "created_at"]
        read_only_fields = ["author", "created_at"]

    def get_author_name(self, obj):
        if not obj.author:
            return ""
        return obj.author.get_full_name() or obj.author.username


class SalesTaskSerializer(serializers.ModelSerializer):
    lead_code = serializers.CharField(source="lead.lead_code", default="", read_only=True)
    lead_title = serializers.CharField(source="lead.title", default="", read_only=True)
    company_name = serializers.CharField(source="company.name", default="", read_only=True)
    company_type = serializers.CharField(source="company.company_type", default="", read_only=True)
    assignee_name = serializers.SerializerMethodField()
    reporter_name = serializers.SerializerMethodField()
    timing_state = serializers.SerializerMethodField()
    delta_days = serializers.SerializerMethodField()
    comments = SalesTaskCommentSerializer(many=True, read_only=True)

    class Meta:
        model = SalesTask
        fields = [
            "id",
            "task_key",
            "title",
            "description",
            "task_type",
            "status",
            "priority",
            "labels",
            "story_points",
            "due_date",
            "lead",
            "lead_code",
            "lead_title",
            "company",
            "company_name",
            "company_type",
            "assignee",
            "assignee_name",
            "reporter",
            "reporter_name",
            "checklist",
            "comments",
            "timing_state",
            "delta_days",
            "completed_at",
            "created_at",
            "updated_at",
        ]
        read_only_fields = ["task_key", "reporter", "completed_at", "created_at", "updated_at"]

    def validate(self, attrs):
        attrs = super().validate(attrs)
        check_links_in_scope(self, attrs)
        return attrs

    def get_assignee_name(self, obj):
        if not obj.assignee:
            return ""
        return obj.assignee.get_full_name() or obj.assignee.username

    def get_reporter_name(self, obj):
        if not obj.reporter:
            return ""
        return obj.reporter.get_full_name() or obj.reporter.username

    def get_timing_state(self, obj):
        status_for_timing = "Completed" if obj.status == SalesTask.STATUS_DONE else obj.status
        t_state, _ = compute_timing_state(obj.due_date, status_for_timing, get_effective_today())
        return t_state

    def get_delta_days(self, obj):
        status_for_timing = "Completed" if obj.status == SalesTask.STATUS_DONE else obj.status
        _, delta = compute_timing_state(obj.due_date, status_for_timing, get_effective_today())
        return delta



class LeadSourceSerializer(serializers.ModelSerializer):
    class Meta:
        model = LeadSource
        fields = ["id", "name", "is_active", "is_builtin", "created_at"]
        read_only_fields = ["is_builtin", "created_at"]

    def validate_name(self, value):
        name = " ".join((value or "").split())
        if len(name) < 2:
            raise serializers.ValidationError("Enter at least 2 characters.")
        existing = LeadSource.objects.filter(name__iexact=name)
        if self.instance:
            existing = existing.exclude(pk=self.instance.pk)
        found = existing.first()
        if found:
            hint = "" if found.is_active else " It was retired; ask the Owner to turn it back on."
            raise serializers.ValidationError(f"\"{found.name}\" already exists.{hint}")
        return name
