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


class AuditLogSerializer(serializers.ModelSerializer):
    class Meta:
        model = AuditLog
        fields = [
            "id",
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
