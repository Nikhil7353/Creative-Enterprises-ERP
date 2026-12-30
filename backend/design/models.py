"""Design department: one job per product on a won lead, its drawings with versions, and both approvals.

The bill of material itself stays in sales.BOM (Production and Stores already read it); a BOM made
here points back to its job.
"""

import os
from decimal import Decimal

from django.conf import settings
from django.core.exceptions import ValidationError
from django.core.validators import FileExtensionValidator, MinValueValidator
from django.db import models
from django.utils import timezone

VIEWABLE = {
    "pdf": "application/pdf",
    "png": "image/png",
    "jpg": "image/jpeg",
    "jpeg": "image/jpeg",
    "webp": "image/webp",
}
CAD_EXTENSIONS = [
    "dwg", "dxf", "dwf", "sldprt", "sldasm", "slddrw", "step", "stp", "iges", "igs", "x_t", "stl", "ipt", "iam", "idw", "zip",
]
ALLOWED_EXTENSIONS = [*VIEWABLE, *CAD_EXTENSIONS]
MAX_FILE_MB = 25


def extension(name: str) -> str:
    return os.path.splitext(name or "")[1].lstrip(".").lower()


def validate_size(upload):
    if upload.size > MAX_FILE_MB * 1024 * 1024:
        raise ValidationError(f"Each file must be {MAX_FILE_MB} MB or smaller.")


class DesignJob(models.Model):
    STATUS_NEW = "New"
    STATUS_IN_PROGRESS = "In Progress"
    STATUS_WITH_OWNER = "Drawing With Owner"
    STATUS_WITH_CUSTOMER = "Drawing With Customer"
    STATUS_CHANGES = "Changes Needed"
    STATUS_MAKE_BOM = "Make BOM"
    STATUS_BOM_WITH_OWNER = "BOM With Owner"
    STATUS_READY = "Ready"
    STATUS_NOT_NEEDED = "Not Needed"
    STATUS_CHOICES = [(s, s) for s in (
        STATUS_NEW, STATUS_IN_PROGRESS, STATUS_WITH_OWNER, STATUS_WITH_CUSTOMER, STATUS_CHANGES,
        STATUS_MAKE_BOM, STATUS_BOM_WITH_OWNER, STATUS_READY, STATUS_NOT_NEEDED,
    )]
    DONE = (STATUS_READY, STATUS_NOT_NEEDED)
    # The next step is the designer's in these.
    WITH_DESIGNER = (STATUS_NEW, STATUS_IN_PROGRESS, STATUS_CHANGES, STATUS_MAKE_BOM)

    PRIORITY_CHOICES = [("Normal", "Normal"), ("High", "High"), ("Urgent", "Urgent")]

    job_code = models.CharField(max_length=32, unique=True)
    lead = models.ForeignKey("sales.Lead", null=True, blank=True, on_delete=models.SET_NULL, related_name="design_jobs")
    sales_order = models.OneToOneField(
        "sales.SalesOrder", null=True, blank=True, on_delete=models.SET_NULL, related_name="design_job"
    )
    product = models.ForeignKey("masters.Product", null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    title = models.CharField(max_length=200)
    customer_name = models.CharField(max_length=200, blank=True)
    quantity = models.DecimalField(max_digits=14, decimal_places=3, default=1, validators=[MinValueValidator(Decimal("0.001"))])

    # What Sales asks for.
    dimensions = models.CharField(max_length=200, blank=True)
    load_capacity = models.CharField(max_length=120, blank=True)
    material = models.CharField(max_length=160, blank=True)
    finish = models.CharField(max_length=160, blank=True)
    wheel_details = models.CharField(max_length=200, blank=True)
    brief = models.TextField(blank=True)
    due_date = models.DateField(null=True, blank=True, db_index=True)
    priority = models.CharField(max_length=16, choices=PRIORITY_CHOICES, default="Normal")

    status = models.CharField(max_length=32, choices=STATUS_CHOICES, default=STATUS_NEW, db_index=True)
    started_at = models.DateTimeField(null=True, blank=True)
    ready_at = models.DateTimeField(null=True, blank=True)
    skipped = models.BooleanField(default=False)
    skip_reason = models.CharField(max_length=255, blank=True)
    # The lead is no longer Won (or was deleted): nothing moves until Sales wins it again.
    on_hold = models.BooleanField(default=False)
    hold_reason = models.CharField(max_length=255, blank=True)

    designer = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="design_jobs"
    )
    requested_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    created_at = models.DateTimeField(default=timezone.now)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-created_at", "-id"]

    def __str__(self) -> str:
        return f"{self.job_code} - {self.title}"


class DesignRevision(models.Model):
    """One version of a job's drawing: Rev A, Rev B, ..."""

    STATUS_DRAFT = "Draft"
    STATUS_WITH_OWNER = "With Owner"
    STATUS_SENT_BACK = "Sent Back"
    STATUS_WITH_CUSTOMER = "With Customer"
    STATUS_CUSTOMER_CHANGES = "Customer Changes"
    STATUS_APPROVED = "Approved"
    STATUS_CHOICES = [(s, s) for s in (
        STATUS_DRAFT, STATUS_WITH_OWNER, STATUS_SENT_BACK, STATUS_WITH_CUSTOMER, STATUS_CUSTOMER_CHANGES, STATUS_APPROVED,
    )]

    job = models.ForeignKey(DesignJob, on_delete=models.CASCADE, related_name="revisions")
    number = models.PositiveIntegerField()
    status = models.CharField(max_length=24, choices=STATUS_CHOICES, default=STATUS_DRAFT, db_index=True)
    note = models.TextField(blank=True)
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL, related_name="+")
    created_at = models.DateTimeField(default=timezone.now)
    submitted_at = models.DateTimeField(null=True, blank=True)
    owner_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    owner_at = models.DateTimeField(null=True, blank=True)
    owner_note = models.TextField(blank=True)
    customer_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    customer_at = models.DateTimeField(null=True, blank=True)
    customer_note = models.TextField(blank=True)

    class Meta:
        ordering = ["-number"]
        constraints = [models.UniqueConstraint(fields=["job", "number"], name="uniq_design_revision_number")]

    @property
    def label(self) -> str:
        return f"Rev {revision_letters(self.number)}"

    def __str__(self) -> str:
        return f"{self.job.job_code} {self.label}"


def revision_letters(number: int) -> str:
    """1 = A ... 26 = Z, 27 = AA."""
    letters = ""
    while number > 0:
        number, rest = divmod(number - 1, 26)
        letters = chr(65 + rest) + letters
    return letters


class DesignFile(models.Model):
    """A drawing file of a revision, or (with no revision) a photo or sketch Sales sent with the job."""

    job = models.ForeignKey(DesignJob, on_delete=models.CASCADE, related_name="files")
    revision = models.ForeignKey(DesignRevision, null=True, blank=True, on_delete=models.CASCADE, related_name="files")
    file = models.FileField(
        upload_to="design/%Y/%m/", validators=[FileExtensionValidator(ALLOWED_EXTENSIONS), validate_size]
    )
    name = models.CharField(max_length=200)
    size = models.PositiveIntegerField(default=0)
    uploaded_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL, related_name="+")
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        ordering = ["id"]

    @property
    def viewable(self) -> bool:
        return extension(self.name) in VIEWABLE

    def __str__(self) -> str:
        return self.name


class DesignTask(models.Model):
    """A designer's to-do: on a design job, or on its own (e.g. "Update the standard rack drawing")."""

    STATUS_TODO = "To Do"
    STATUS_IN_PROGRESS = "In Progress"
    STATUS_IN_REVIEW = "In Review"
    STATUS_DONE = "Done"
    STATUS_CHOICES = [(s, s) for s in (STATUS_TODO, STATUS_IN_PROGRESS, STATUS_IN_REVIEW, STATUS_DONE)]
    TYPE_CHOICES = [(t, t) for t in ("Drawing", "BOM", "Site Measurement", "Sample", "Other")]
    PRIORITY_CHOICES = [(p, p) for p in ("Low", "Medium", "High", "Critical")]

    task_key = models.CharField(max_length=24, unique=True)
    title = models.CharField(max_length=220)
    description = models.TextField(blank=True)
    task_type = models.CharField(max_length=24, choices=TYPE_CHOICES, default="Drawing")
    status = models.CharField(max_length=24, choices=STATUS_CHOICES, default=STATUS_TODO, db_index=True)
    priority = models.CharField(max_length=16, choices=PRIORITY_CHOICES, default="Medium")
    due_date = models.DateField(null=True, blank=True, db_index=True)
    job = models.ForeignKey(DesignJob, null=True, blank=True, on_delete=models.SET_NULL, related_name="tasks")
    assignee = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="design_tasks")
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL, related_name="+")
    checklist = models.JSONField(default=list, blank=True)
    completed_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(default=timezone.now)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-updated_at", "-id"]

    def __str__(self) -> str:
        return f"{self.task_key} - {self.title}"


class DesignTaskComment(models.Model):
    task = models.ForeignKey(DesignTask, on_delete=models.CASCADE, related_name="comments")
    author = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL, related_name="+")
    body = models.TextField()
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        ordering = ["created_at", "id"]
