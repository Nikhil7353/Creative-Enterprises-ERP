from datetime import date
from zoneinfo import ZoneInfo

from django.conf import settings
from django.db import models
from django.utils import timezone

KOLKATA_TZ = ZoneInfo("Asia/Kolkata")

ROLE_OWNER = "Owner"
ROLE_SALES = "Sales"
ROLE_DESIGN = "Design"
ROLE_STORES = "Stores"
ROLE_PURCHASE = "Purchase"
ROLE_PRODUCTION = "Production"
ROLE_QC = "QC"
ROLE_DISPATCH = "Dispatch"
ROLE_FINANCE = "Finance"

ALL_ROLES = [
    ROLE_OWNER,
    ROLE_SALES,
    ROLE_DESIGN,
    ROLE_STORES,
    ROLE_PURCHASE,
    ROLE_PRODUCTION,
    ROLE_QC,
    ROLE_DISPATCH,
    ROLE_FINANCE,
]


def get_effective_today() -> date:
    """Return the controlled demo date if configured, else current date in Asia/Kolkata."""
    cfg = DemoConfig.objects.filter(pk=1).first()
    if cfg and cfg.demo_date:
        return cfg.demo_date
    return timezone.now().astimezone(KOLKATA_TZ).date()


class DemoConfig(models.Model):
    """Singleton settings for controlled demo date and walkthrough controls."""

    demo_date = models.DateField(null=True, blank=True)
    updated_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="+",
    )
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name = "Demo Configuration"
        verbose_name_plural = "Demo Configuration"

    def __str__(self) -> str:
        return f"Demo Date: {self.demo_date or 'Live System Date (Asia/Kolkata)'}"


class AuditLog(models.Model):
    """Immutable audit log capturing workflow transitions, approvals, adjustments and reschedules."""

    actor = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="audit_logs",
    )
    actor_username = models.CharField(max_length=150, blank=True)
    actor_role = models.CharField(max_length=64, blank=True)
    timestamp = models.DateTimeField(default=timezone.now, db_index=True)
    module = models.CharField(max_length=64, db_index=True)
    entity_type = models.CharField(max_length=64, db_index=True)
    entity_id = models.CharField(max_length=64, db_index=True)
    entity_label = models.CharField(max_length=200, blank=True)
    action = models.CharField(max_length=100)
    previous_state = models.CharField(max_length=100, blank=True)
    new_state = models.CharField(max_length=100, blank=True)
    reason = models.TextField(blank=True)
    details_json = models.JSONField(default=dict, blank=True)
    project_id_ref = models.IntegerField(null=True, blank=True, db_index=True)
    sales_order_id_ref = models.IntegerField(null=True, blank=True, db_index=True)
    is_demo = models.BooleanField(default=True, db_index=True)

    class Meta:
        ordering = ["-timestamp", "-id"]

    def __str__(self) -> str:
        return f"[{self.timestamp}] {self.module}.{self.entity_type}({self.entity_id}) {self.action}"


class Notification(models.Model):
    """In-app notifications for owners, reviewers, assignees and functional roles."""

    SEVERITY_INFO = "info"
    SEVERITY_WARNING = "warning"
    SEVERITY_ALERT = "alert"
    SEVERITY_CHOICES = [
        (SEVERITY_INFO, "Info"),
        (SEVERITY_WARNING, "Due Soon"),
        (SEVERITY_ALERT, "Exception / Overdue"),
    ]

    recipient = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.CASCADE,
        related_name="notifications",
    )
    target_role = models.CharField(max_length=64, blank=True)
    title = models.CharField(max_length=200)
    message = models.TextField()
    severity = models.CharField(max_length=20, choices=SEVERITY_CHOICES, default=SEVERITY_INFO)
    link_path = models.CharField(max_length=255, blank=True)
    entity_type = models.CharField(max_length=64, blank=True)
    entity_id = models.CharField(max_length=64, blank=True)
    is_read = models.BooleanField(default=False, db_index=True)
    created_at = models.DateTimeField(default=timezone.now, db_index=True)
    is_demo = models.BooleanField(default=True, db_index=True)

    class Meta:
        ordering = ["-created_at", "-id"]

    def __str__(self) -> str:
        return f"{self.recipient.username}: {self.title}"


class ReminderDispatch(models.Model):
    """Deduplication ledger for scheduled and manual deadline reminder notifications."""

    WINDOW_3_DAYS = "3_DAYS_BEFORE"
    WINDOW_1_DAY = "1_DAY_BEFORE"
    WINDOW_DUE_DATE = "DUE_DATE"
    WINDOW_OVERDUE = "OVERDUE_ESCALATION"
    WINDOW_CHOICES = [
        (WINDOW_3_DAYS, "3 Days Before"),
        (WINDOW_1_DAY, "1 Day Before"),
        (WINDOW_DUE_DATE, "Due Today"),
        (WINDOW_OVERDUE, "Overdue Escalation"),
    ]

    item_type = models.CharField(max_length=40, db_index=True)
    item_id = models.IntegerField(db_index=True)
    due_date = models.DateField(db_index=True)
    window = models.CharField(max_length=32, choices=WINDOW_CHOICES)
    recipient = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="+",
    )
    sent_at = models.DateTimeField(default=timezone.now)
    is_superseded = models.BooleanField(default=False, db_index=True)
    is_demo = models.BooleanField(default=True, db_index=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["item_type", "item_id", "due_date", "window", "is_superseded"],
                condition=models.Q(is_superseded=False),
                name="uniq_active_reminder_per_window",
            )
        ]
        ordering = ["-sent_at"]

    def __str__(self) -> str:
        return f"{self.item_type}#{self.item_id} {self.due_date} [{self.window}]"


class IdempotencyKey(models.Model):
    """Prevents duplicate mutations on client retries."""

    key = models.CharField(max_length=128, unique=True)
    endpoint = models.CharField(max_length=255)
    actor = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
    )
    response_status = models.IntegerField(default=200)
    response_body = models.JSONField(default=dict)
    created_at = models.DateTimeField(default=timezone.now)
    is_demo = models.BooleanField(default=True, db_index=True)

    def __str__(self) -> str:
        return f"{self.endpoint} ({self.key})"
