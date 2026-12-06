from decimal import Decimal
from django.conf import settings
from django.core.validators import MinValueValidator
from django.db import models
from django.utils import timezone

from core.models import get_effective_today
from masters.models import Customer, Product, Unit


def compute_timing_state(due_date, status: str, effective_today=None) -> tuple[str, int | None]:
    """
    Compute timing state in Asia/Kolkata against effective_today.
    Returns (timing_state, delta_days) where delta_days = (due_date - effective_today).days.
    """
    if status in ("Completed", "Cancelled"):
        return ("Completed" if status == "Completed" else "Cancelled"), None
    if not due_date:
        return "On Track", None
    today = effective_today or get_effective_today()
    delta = (due_date - today).days
    if delta < 0:
        return "Overdue", delta
    if delta == 0:
        return "Due Today", delta
    if delta <= 3:
        return "Due Soon", delta
    return "On Track", delta


class Project(models.Model):
    STATUS_NEW = "New"
    STATUS_IN_REVIEW = "In Review"
    STATUS_ACTIVE = "Active"
    STATUS_BLOCKED = "Blocked"
    STATUS_COMPLETED = "Completed"
    STATUS_CANCELLED = "Cancelled"
    STATUS_CHOICES = [
        (STATUS_NEW, "New"),
        (STATUS_IN_REVIEW, "In Review"),
        (STATUS_ACTIVE, "Active"),
        (STATUS_BLOCKED, "Blocked"),
        (STATUS_COMPLETED, "Completed"),
        (STATUS_CANCELLED, "Cancelled"),
    ]

    project_code = models.CharField(max_length=32, unique=True)
    customer = models.ForeignKey(Customer, on_delete=models.PROTECT, related_name="projects")
    title = models.CharField(max_length=200)
    description = models.TextField(blank=True)
    received_date = models.DateField(default=get_effective_today)
    owner = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        related_name="owned_projects",
    )
    committed_delivery_date = models.DateField(null=True, blank=True)
    status = models.CharField(max_length=24, choices=STATUS_CHOICES, default=STATUS_NEW, db_index=True)
    latest_update = models.CharField(max_length=255, blank=True)
    next_action = models.CharField(max_length=255, blank=True)
    created_at = models.DateTimeField(default=timezone.now)
    updated_at = models.DateTimeField(auto_now=True)
    is_demo = models.BooleanField(default=True, db_index=True)

    class Meta:
        ordering = ["-created_at", "-id"]

    def __str__(self) -> str:
        return f"{self.project_code} - {self.title}"

    def milestone_progress(self) -> dict:
        milestones = self.milestones.exclude(status="Cancelled")
        total_weight = Decimal("0.00")
        completed_weight = Decimal("0.00")
        total_count = 0
        completed_count = 0
        for m in milestones:
            total_count += 1
            total_weight += m.weight
            if m.status == Milestone.STATUS_COMPLETED:
                completed_count += 1
                completed_weight += m.weight
        pct = Decimal("0.0")
        if total_weight > 0:
            pct = (completed_weight / total_weight * Decimal("100")).quantize(Decimal("0.1"))
        return {
            "completed_count": completed_count,
            "total_count": total_count,
            "completed_weight": str(completed_weight),
            "total_weight": str(total_weight),
            "progress_pct": float(pct),
        }

    def nearest_deadline_summary(self, effective_today=None) -> dict | None:
        today = effective_today or get_effective_today()
        candidates = []
        for m in self.milestones.select_related("owner").exclude(status__in=["Completed", "Cancelled"]):
            if m.due_date:
                t_state, delta = compute_timing_state(m.due_date, m.status, today)
                candidates.append({
                    "kind": "Milestone",
                    "id": m.id,
                    "title": m.title,
                    "due_date": m.due_date.isoformat(),
                    "timing_state": t_state,
                    "delta_days": delta,
                    "is_blocked": m.is_blocked,
                    "owner_id": m.owner_id,
                    "owner_name": m.owner.get_full_name() or m.owner.username,
                })
        for r in self.requirements.select_related("assignee").exclude(status="Approved"):
            if r.due_date:
                t_state, delta = compute_timing_state(r.due_date, r.status, today)
                candidates.append({
                    "kind": "Requirement",
                    "id": r.id,
                    "title": r.title,
                    "due_date": r.due_date.isoformat(),
                    "timing_state": t_state,
                    "delta_days": delta,
                    "is_blocked": False,
                    "owner_id": r.assignee_id,
                    "owner_name": (r.assignee.get_full_name() or r.assignee.username) if r.assignee else (self.owner.get_full_name() or self.owner.username),
                })
        if not candidates:
            return None
        candidates.sort(key=lambda c: c["due_date"])
        return candidates[0]


class Requirement(models.Model):
    STATUS_NEW = "New"
    STATUS_IN_REVIEW = "In Review"
    STATUS_APPROVED = "Approved"
    STATUS_CHOICES = [
        (STATUS_NEW, "New"),
        (STATUS_IN_REVIEW, "In Review"),
        (STATUS_APPROVED, "Approved"),
    ]

    PRIORITY_CHOICES = [
        ("Low", "Low"),
        ("Medium", "Medium"),
        ("High", "High"),
        ("Urgent", "Urgent"),
    ]

    project = models.ForeignKey(Project, on_delete=models.CASCADE, related_name="requirements")
    req_code = models.CharField(max_length=32)
    product = models.ForeignKey(Product, null=True, blank=True, on_delete=models.SET_NULL, related_name="requirements")
    title = models.CharField(max_length=200)
    scope = models.TextField()
    quantity = models.DecimalField(
        max_digits=14,
        decimal_places=3,
        validators=[MinValueValidator(Decimal("0.001"))],
    )
    unit = models.ForeignKey(Unit, on_delete=models.PROTECT, related_name="requirements")
    dimensions = models.CharField(max_length=160, blank=True)
    load_capacity = models.CharField(max_length=120, blank=True)
    finish = models.CharField(max_length=160, blank=True)
    material = models.CharField(max_length=160, blank=True)
    wheel_details = models.CharField(max_length=200, blank=True)
    site_details = models.TextField(blank=True)
    drawing_reference = models.CharField(max_length=255, blank=True)
    drawing_file = models.FileField(upload_to="drawings/", null=True, blank=True)
    priority = models.CharField(max_length=16, choices=PRIORITY_CHOICES, default="High")
    assignee = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="assigned_requirements",
    )
    reviewer = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="review_requirements",
    )
    acceptance_criteria = models.TextField(blank=True)
    due_date = models.DateField(null=True, blank=True)
    status = models.CharField(max_length=24, choices=STATUS_CHOICES, default=STATUS_NEW, db_index=True)
    signed_off_baseline = models.JSONField(default=dict, blank=True)
    baseline_version = models.PositiveIntegerField(default=0)
    approved_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="+",
    )
    approved_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(default=timezone.now)
    updated_at = models.DateTimeField(auto_now=True)
    is_demo = models.BooleanField(default=True, db_index=True)

    class Meta:
        unique_together = ("project", "req_code")
        ordering = ["id"]

    def __str__(self) -> str:
        return f"{self.project.project_code} / {self.req_code} - {self.title}"

    def build_baseline_snapshot(self) -> dict:
        return {
            "req_code": self.req_code,
            "title": self.title,
            "scope": self.scope,
            "quantity": str(self.quantity),
            "unit": self.unit.code,
            "dimensions": self.dimensions,
            "load_capacity": self.load_capacity,
            "finish": self.finish,
            "material": self.material,
            "wheel_details": self.wheel_details,
            "site_details": self.site_details,
            "drawing_reference": self.drawing_reference,
            "acceptance_criteria": self.acceptance_criteria,
            "due_date": self.due_date.isoformat() if self.due_date else None,
        }


class RequirementRevision(models.Model):
    STATUS_PENDING = "Pending"
    STATUS_APPROVED = "Approved"
    STATUS_REJECTED = "Rejected"
    STATUS_CHOICES = [
        (STATUS_PENDING, "Pending Approval"),
        (STATUS_APPROVED, "Approved"),
        (STATUS_REJECTED, "Rejected"),
    ]

    requirement = models.ForeignKey(Requirement, on_delete=models.CASCADE, related_name="revisions")
    revision_number = models.PositiveIntegerField()
    summary = models.CharField(max_length=255)
    changes_json = models.JSONField(default=dict, blank=True)
    cost_impact_inr = models.DecimalField(max_digits=14, decimal_places=2, default=Decimal("0.00"))
    schedule_impact_days = models.IntegerField(default=0)
    status = models.CharField(max_length=24, choices=STATUS_CHOICES, default=STATUS_PENDING)
    requested_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="+",
    )
    approved_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="+",
    )
    approved_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(default=timezone.now)
    is_demo = models.BooleanField(default=True, db_index=True)

    class Meta:
        unique_together = ("requirement", "revision_number")
        ordering = ["-revision_number"]


class Milestone(models.Model):
    STATUS_PENDING = "Pending"
    STATUS_IN_PROGRESS = "In Progress"
    STATUS_COMPLETED = "Completed"
    STATUS_CANCELLED = "Cancelled"
    STATUS_CHOICES = [
        (STATUS_PENDING, "Pending"),
        (STATUS_IN_PROGRESS, "In Progress"),
        (STATUS_COMPLETED, "Completed"),
        (STATUS_CANCELLED, "Cancelled"),
    ]

    project = models.ForeignKey(Project, on_delete=models.CASCADE, related_name="milestones")
    title = models.CharField(max_length=200)
    description = models.TextField(blank=True)
    owner = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        on_delete=models.PROTECT,
        related_name="owned_milestones",
    )
    weight = models.DecimalField(
        max_digits=8,
        decimal_places=2,
        default=Decimal("20.00"),
        validators=[MinValueValidator(Decimal("0.01"))],
    )
    due_date = models.DateField()
    status = models.CharField(max_length=24, choices=STATUS_CHOICES, default=STATUS_PENDING, db_index=True)
    is_blocked = models.BooleanField(default=False, db_index=True)
    blocker_reason = models.CharField(max_length=255, blank=True)
    next_action = models.CharField(max_length=255, blank=True)
    depends_on = models.ManyToManyField("self", symmetrical=False, blank=True, related_name="downstream_milestones")
    sort_order = models.PositiveIntegerField(default=1)
    completed_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(default=timezone.now)
    updated_at = models.DateTimeField(auto_now=True)
    is_demo = models.BooleanField(default=True, db_index=True)

    class Meta:
        ordering = ["sort_order", "due_date", "id"]

    def __str__(self) -> str:
        return f"{self.project.project_code}: {self.title}"

    def timing_info(self, effective_today=None) -> tuple[str, int | None]:
        return compute_timing_state(self.due_date, self.status, effective_today)

    def downstream_risk_info(self, effective_today=None) -> tuple[bool, list[str]]:
        if self.status in (self.STATUS_COMPLETED, self.STATUS_CANCELLED):
            return False, []
        today = effective_today or get_effective_today()
        reasons = []
        visited = {self.id}
        queue = list(self.depends_on.all())
        while queue:
            dep = queue.pop(0)
            if dep.id in visited:
                continue
            visited.add(dep.id)
            if dep.status in (self.STATUS_COMPLETED, self.STATUS_CANCELLED):
                continue
            dep_timing, _ = dep.timing_info(today)
            if dep.is_blocked:
                reasons.append(f"Blocked prerequisite: {dep.title}")
            elif dep_timing == "Overdue":
                reasons.append(f"Overdue prerequisite: {dep.title}")
            queue.extend(list(dep.depends_on.all()))
        return len(reasons) > 0, reasons


class Task(models.Model):
    STATUS_OPEN = "Open"
    STATUS_IN_PROGRESS = "In Progress"
    STATUS_COMPLETED = "Completed"
    STATUS_CANCELLED = "Cancelled"
    STATUS_CHOICES = [
        (STATUS_OPEN, "Open"),
        (STATUS_IN_PROGRESS, "In Progress"),
        (STATUS_COMPLETED, "Completed"),
        (STATUS_CANCELLED, "Cancelled"),
    ]

    project = models.ForeignKey(Project, on_delete=models.CASCADE, related_name="tasks")
    milestone = models.ForeignKey(Milestone, null=True, blank=True, on_delete=models.SET_NULL, related_name="tasks")
    title = models.CharField(max_length=200)
    assignee = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="assigned_tasks",
    )
    due_date = models.DateField(null=True, blank=True)
    status = models.CharField(max_length=24, choices=STATUS_CHOICES, default=STATUS_OPEN)
    notes = models.TextField(blank=True)
    created_at = models.DateTimeField(default=timezone.now)
    is_demo = models.BooleanField(default=True, db_index=True)

    class Meta:
        ordering = ["due_date", "id"]


class ProjectNote(models.Model):
    project = models.ForeignKey(Project, on_delete=models.CASCADE, related_name="notes")
    author = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
    )
    note = models.TextField()
    created_at = models.DateTimeField(default=timezone.now)
    is_demo = models.BooleanField(default=True, db_index=True)

    class Meta:
        ordering = ["-created_at", "-id"]


class DeadlineRescheduleLog(models.Model):
    ENTITY_PROJECT_DELIVERY = "ProjectDeliveryDate"
    ENTITY_MILESTONE = "Milestone"
    ENTITY_REQUIREMENT = "Requirement"

    entity_type = models.CharField(max_length=32)
    entity_id = models.IntegerField(db_index=True)
    project = models.ForeignKey(Project, on_delete=models.CASCADE, related_name="reschedule_logs")
    old_date = models.DateField(null=True, blank=True)
    new_date = models.DateField()
    reason = models.TextField()
    editor = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL, related_name="+")
    approved_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    timestamp = models.DateTimeField(default=timezone.now)
    is_demo = models.BooleanField(default=True, db_index=True)

    class Meta:
        ordering = ["-timestamp", "-id"]


class DeliveryDateChangeRequest(models.Model):
    STATUS_PENDING = "Pending"
    STATUS_APPROVED = "Approved"
    STATUS_REJECTED = "Rejected"
    STATUS_CHOICES = [
        (STATUS_PENDING, "Pending Approval"),
        (STATUS_APPROVED, "Approved"),
        (STATUS_REJECTED, "Rejected"),
    ]

    project = models.ForeignKey(Project, on_delete=models.CASCADE, related_name="delivery_date_requests")
    old_date = models.DateField(null=True, blank=True)
    requested_new_date = models.DateField()
    reason = models.TextField()
    status = models.CharField(max_length=24, choices=STATUS_CHOICES, default=STATUS_PENDING)
    requested_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL, related_name="+")
    reviewed_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    reviewed_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(default=timezone.now)
    is_demo = models.BooleanField(default=True, db_index=True)

    class Meta:
        ordering = ["-created_at"]
