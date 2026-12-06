from django.contrib import admin

from .models import AuditLog, DemoConfig, IdempotencyKey, Notification, ReminderDispatch


@admin.register(DemoConfig)
class DemoConfigAdmin(admin.ModelAdmin):
    list_display = ("id", "demo_date", "updated_by", "updated_at")


@admin.register(AuditLog)
class AuditLogAdmin(admin.ModelAdmin):
    list_display = ("timestamp", "actor_username", "actor_role", "module", "entity_type", "entity_label", "action", "previous_state", "new_state")
    list_filter = ("module", "entity_type", "actor_role")
    search_fields = ("entity_label", "action", "actor_username", "reason")


@admin.register(Notification)
class NotificationAdmin(admin.ModelAdmin):
    list_display = ("created_at", "recipient", "severity", "title", "is_read")
    list_filter = ("severity", "is_read")


@admin.register(ReminderDispatch)
class ReminderDispatchAdmin(admin.ModelAdmin):
    list_display = ("item_type", "item_id", "due_date", "window", "recipient", "sent_at", "is_superseded")
    list_filter = ("item_type", "window", "is_superseded")


@admin.register(IdempotencyKey)
class IdempotencyKeyAdmin(admin.ModelAdmin):
    list_display = ("key", "endpoint", "actor", "response_status", "created_at")
