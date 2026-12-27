from django.contrib.auth.models import User
from rest_framework import serializers

from .models import AuditLog, DemoConfig, Notification, ReminderDispatch
from .permissions import get_primary_role, get_user_roles


class UserSummarySerializer(serializers.ModelSerializer):
    roles = serializers.SerializerMethodField()
    primary_role = serializers.SerializerMethodField()
    full_name = serializers.SerializerMethodField()

    class Meta:
        model = User
        fields = ["id", "username", "first_name", "last_name", "full_name", "email", "roles", "primary_role"]

    def get_roles(self, obj):
        return get_user_roles(obj)

    def get_primary_role(self, obj):
        return get_primary_role(obj)

    def get_full_name(self, obj):
        name = f"{obj.first_name} {obj.last_name}".strip()
        return name or obj.username


class DemoConfigSerializer(serializers.ModelSerializer):
    effective_today = serializers.SerializerMethodField()

    class Meta:
        model = DemoConfig
        fields = ["demo_date", "effective_today", "updated_at"]

    def get_effective_today(self, obj):
        from .models import get_effective_today
        return get_effective_today().isoformat()


# Where an activity entry opens in the app. "{id}" is the record's id.
AUDIT_LINKS = {
    "Lead": "/sales/leads?lead={id}",
    "SalesTask": "/sales/tasks?task={id}",
    "Product": "/sales/products?product={id}",
    "ProductCategory": "/sales/products",
    "Quotation": "/sales/quotations?quote={id}",
    "QuotationSettings": "/sales/quotations",
    "SalesPaymentCollection": "/sales/payments",
    "Customer": "/sales/companies",
    "SalesContact": "/sales/contacts",
    "LeadSource": "/sales/leads",
    "User": "/admin/users",
    "IndiaMART": "/admin/indiamart",
}


class AuditLogSerializer(serializers.ModelSerializer):
    actor_name = serializers.SerializerMethodField()
    link = serializers.SerializerMethodField()

    def get_actor_name(self, obj):
        user = obj.actor
        if user is not None:
            return user.get_full_name() or user.username
        return obj.actor_username or "System"

    def get_link(self, obj):
        if obj.entity_type == "FollowUp":
            lead_id = (self.context.get("followup_leads") or {}).get(obj.entity_id)
            return f"/sales/leads?lead={lead_id}" if lead_id else "/sales/followups"
        template = AUDIT_LINKS.get(obj.entity_type, "")
        if "{id}" in template:
            return template.format(id=obj.entity_id) if str(obj.entity_id).isdigit() else template.split("?")[0]
        return template

    class Meta:
        model = AuditLog
        fields = [
            "id",
            "actor_name",
            "link",
            "actor_username",
            "actor_role",
            "timestamp",
            "module",
            "entity_type",
            "entity_id",
            "entity_label",
            "action",
            "previous_state",
            "new_state",
            "reason",
            "details_json",
            "project_id_ref",
            "sales_order_id_ref",
        ]


class NotificationSerializer(serializers.ModelSerializer):
    class Meta:
        model = Notification
        fields = [
            "id",
            "target_role",
            "title",
            "message",
            "severity",
            "link_path",
            "entity_type",
            "entity_id",
            "is_read",
            "created_at",
        ]


class ReminderDispatchSerializer(serializers.ModelSerializer):
    recipient_name = serializers.CharField(source="recipient.username", default="", read_only=True)

    class Meta:
        model = ReminderDispatch
        fields = ["id", "item_type", "item_id", "due_date", "window", "recipient_name", "sent_at", "is_superseded"]
