from django.contrib import admin

from .models import (
    DeadlineRescheduleLog,
    DeliveryDateChangeRequest,
    Milestone,
    Project,
    ProjectNote,
    Requirement,
    RequirementRevision,
    Task,
)


@admin.register(Project)
class ProjectAdmin(admin.ModelAdmin):
    list_display = ("project_code", "title", "customer", "owner", "received_date", "committed_delivery_date", "status")
    list_filter = ("status",)
    search_fields = ("project_code", "title", "customer__name")


@admin.register(Requirement)
class RequirementAdmin(admin.ModelAdmin):
    list_display = ("req_code", "project", "title", "quantity", "unit", "priority", "status", "due_date")
    list_filter = ("status", "priority")


@admin.register(RequirementRevision)
class RequirementRevisionAdmin(admin.ModelAdmin):
    list_display = ("requirement", "revision_number", "summary", "cost_impact_inr", "schedule_impact_days", "status")


@admin.register(Milestone)
class MilestoneAdmin(admin.ModelAdmin):
    list_display = ("title", "project", "owner", "weight", "due_date", "status", "is_blocked")
    list_filter = ("status", "is_blocked")


@admin.register(Task)
class TaskAdmin(admin.ModelAdmin):
    list_display = ("title", "project", "milestone", "assignee", "due_date", "status")


@admin.register(ProjectNote)
class ProjectNoteAdmin(admin.ModelAdmin):
    list_display = ("project", "author", "created_at")


@admin.register(DeadlineRescheduleLog)
class DeadlineRescheduleLogAdmin(admin.ModelAdmin):
    list_display = ("entity_type", "entity_id", "project", "old_date", "new_date", "editor", "timestamp")


@admin.register(DeliveryDateChangeRequest)
class DeliveryDateChangeRequestAdmin(admin.ModelAdmin):
    list_display = ("project", "old_date", "requested_new_date", "status", "requested_by", "reviewed_by")
