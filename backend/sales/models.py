from decimal import Decimal
from django.conf import settings
from django.core.exceptions import ValidationError
from django.core.validators import FileExtensionValidator, MinValueValidator
from django.db import models
from django.db.models.functions import Coalesce
from django.utils import timezone

from core.models import get_effective_today
from masters.models import Customer, Item, Product, Unit
from projects.models import Project, Requirement

from .quotation_defaults import STANDARD_TERMS


LEAD_DOCUMENT_TYPES = ["pdf", "doc", "docx", "xls", "xlsx", "txt", "png", "jpg", "jpeg"]


def validate_lead_document_size(document):
    if document.size > 10 * 1024 * 1024:
        raise ValidationError("Lead documents must be 10 MB or smaller.")


class Quotation(models.Model):
    STATUS_DRAFT = "Draft"
    STATUS_SUBMITTED = "Submitted"
    STATUS_APPROVED = "Approved"
    STATUS_ACCEPTED = "Accepted"
    STATUS_SUPERSEDED = "Superseded"
    STATUS_REJECTED = "Rejected"
    STATUS_CHOICES = [
        (STATUS_DRAFT, "Draft"),
        (STATUS_SUBMITTED, "Submitted"),
        (STATUS_APPROVED, "Approved"),
        (STATUS_ACCEPTED, "Accepted"),
        (STATUS_SUPERSEDED, "Superseded"),
        (STATUS_REJECTED, "Rejected"),
    ]

    quote_number = models.CharField(max_length=32, db_index=True)
    version = models.PositiveIntegerField(default=1)
    lead = models.ForeignKey("Lead", null=True, blank=True, on_delete=models.SET_NULL, related_name="quotations")
    project = models.ForeignKey(Project, on_delete=models.CASCADE, related_name="quotations")
    requirement = models.ForeignKey(Requirement, null=True, blank=True, on_delete=models.SET_NULL, related_name="quotations")
    customer = models.ForeignKey(Customer, on_delete=models.PROTECT, related_name="quotations")
    product = models.ForeignKey(Product, null=True, blank=True, on_delete=models.SET_NULL, related_name="quotations")
    title = models.CharField(max_length=200)
    quantity = models.DecimalField(max_digits=14, decimal_places=3, validators=[MinValueValidator(Decimal("0.001"))])
    unit = models.ForeignKey(Unit, on_delete=models.PROTECT, related_name="+")
    dimensions = models.CharField(max_length=160, blank=True)
    load_capacity = models.CharField(max_length=120, blank=True)
    finish = models.CharField(max_length=160, blank=True)
    wheel_details = models.CharField(max_length=200, blank=True)
    estimated_material_cost_inr = models.DecimalField(max_digits=14, decimal_places=2, default=Decimal("0.00"), validators=[MinValueValidator(Decimal("0.00"))])
    estimated_labor_cost_inr = models.DecimalField(max_digits=14, decimal_places=2, default=Decimal("0.00"), validators=[MinValueValidator(Decimal("0.00"))])
    estimated_outside_processing_cost_inr = models.DecimalField(max_digits=14, decimal_places=2, default=Decimal("0.00"), validators=[MinValueValidator(Decimal("0.00"))])
    selling_price_inr = models.DecimalField(max_digits=14, decimal_places=2, validators=[MinValueValidator(Decimal("0.01"))])
    promised_delivery_date = models.DateField(null=True, blank=True)
    status = models.CharField(max_length=24, choices=STATUS_CHOICES, default=STATUS_DRAFT, db_index=True)
    notes = models.TextField(blank=True)
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL, related_name="+")
    approved_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    approved_at = models.DateTimeField(null=True, blank=True)
    submitted_at = models.DateTimeField(null=True, blank=True)
    # Set when the Owner sends a quotation back to Sales; the quote returns to Draft.
    rejection_reason = models.TextField(blank=True)
    rejected_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    rejected_at = models.DateTimeField(null=True, blank=True)
    # Header boxes on the printed quotation.
    enquiry_ref = models.CharField(max_length=80, blank=True)
    enquiry_date = models.DateField(null=True, blank=True)
    delivery_term = models.CharField(max_length=120, blank=True)
    despatch_mode = models.CharField(max_length=80, blank=True, default="Transport")
    vendor_code = models.CharField(max_length=60, blank=True)
    payment_mode = models.CharField(max_length=80, blank=True, default="Bank Transfer, DD")
    payment_term = models.CharField(max_length=160, blank=True)
    quote_validity = models.CharField(max_length=80, blank=True)
    destination = models.CharField(max_length=120, blank=True)
    ship_to = models.TextField(blank=True)  # blank = same as Quote To
    # Lines after the main item, e.g. transport: [{"description": str, "amount": "5000.00"}].
    # selling_price_inr is the total INCLUDING these.
    extra_lines = models.JSONField(default=list, blank=True)
    created_at = models.DateTimeField(default=timezone.now)
    is_demo = models.BooleanField(default=True, db_index=True)

    PRINT_FIELDS = (
        "enquiry_ref", "enquiry_date", "delivery_term", "despatch_mode", "vendor_code", "payment_mode",
        "payment_term", "quote_validity", "destination", "ship_to", "extra_lines",
    )

    class Meta:
        unique_together = ("quote_number", "version")
        ordering = ["-created_at", "-version"]

    def __str__(self) -> str:
        return f"{self.quote_number} v{self.version} ({self.status})"

    @property
    def total_estimated_cost_inr(self) -> Decimal:
        return (
            self.estimated_material_cost_inr
            + self.estimated_labor_cost_inr
            + self.estimated_outside_processing_cost_inr
        )

    @property
    def extra_total_inr(self) -> Decimal:
        return sum((Decimal(str(x["amount"])) for x in self.extra_lines or []), Decimal("0.00"))


class QuotationSettings(models.Model):
    """Single row: the letterhead, bank details and terms printed on every quotation."""

    company_name = models.CharField(max_length=120, default="Creative Enterprises")
    address = models.TextField(default="Gat No.1323/1, Matruchaya Building, Zenda Chowk\nKudalwadi Chikhali Pune 411062")
    phone = models.CharField(max_length=40, blank=True, default="08421355227")
    gstin = models.CharField(max_length=20, blank=True, default="27BKQPP0760H1ZT")
    bank_name = models.CharField(max_length=120, blank=True, default="HDFC Bank")
    bank_account_no = models.CharField(max_length=40, blank=True)
    bank_branch_ifsc = models.CharField(max_length=120, blank=True, default="Thermax, HDFC0001795")
    gst_text = models.CharField(max_length=40, blank=True, default="EXTRA")
    terms = models.TextField(blank=True, default=STANDARD_TERMS)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name = "Quotation settings"
        verbose_name_plural = "Quotation settings"

    @classmethod
    def load(cls) -> "QuotationSettings":
        obj, _ = cls.objects.get_or_create(pk=1)
        return obj

    def __str__(self) -> str:
        return "Quotation settings"


class SalesOrder(models.Model):
    STATUS_CONFIRMED = "Confirmed"
    STATUS_IN_PRODUCTION = "In Production"
    STATUS_READY = "Ready for Dispatch"
    STATUS_PARTIALLY_SHIPPED = "Partially Shipped"
    STATUS_DISPATCHED = "Dispatched"
    STATUS_COMPLETED = "Completed"
    STATUS_CANCELLED = "Cancelled"
    STATUS_CHOICES = [
        (STATUS_CONFIRMED, "Confirmed"),
        (STATUS_IN_PRODUCTION, "In Production"),
        (STATUS_READY, "Ready for Dispatch"),
        (STATUS_PARTIALLY_SHIPPED, "Partially Shipped"),
        (STATUS_DISPATCHED, "Dispatched"),
        (STATUS_COMPLETED, "Completed"),
        (STATUS_CANCELLED, "Cancelled"),
    ]

    order_number = models.CharField(max_length=32, unique=True)
    source_quotation = models.OneToOneField(
        Quotation,
        null=True,
        blank=True,
        on_delete=models.PROTECT,
        related_name="converted_order",
    )
    project = models.ForeignKey(Project, on_delete=models.PROTECT, related_name="sales_orders")
    customer = models.ForeignKey(Customer, on_delete=models.PROTECT, related_name="sales_orders")
    product = models.ForeignKey(Product, null=True, blank=True, on_delete=models.SET_NULL, related_name="sales_orders")
    title = models.CharField(max_length=200)
    quantity = models.DecimalField(max_digits=14, decimal_places=3, validators=[MinValueValidator(Decimal("0.001"))])
    unit = models.ForeignKey(Unit, on_delete=models.PROTECT, related_name="+")
    committed_delivery_date = models.DateField(null=True, blank=True)
    selling_price_inr = models.DecimalField(max_digits=14, decimal_places=2, validators=[MinValueValidator(Decimal("0.01"))])
    specs_snapshot = models.JSONField(default=dict, blank=True)
    cost_estimate_snapshot = models.JSONField(default=dict, blank=True)
    status = models.CharField(max_length=32, choices=STATUS_CHOICES, default=STATUS_CONFIRMED, db_index=True)
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL, related_name="+")
    created_at = models.DateTimeField(default=timezone.now)
    is_demo = models.BooleanField(default=True, db_index=True)

    class Meta:
        ordering = ["-created_at", "-id"]

    def __str__(self) -> str:
        return f"{self.order_number} - {self.title} ({self.quantity} {self.unit.code})"


class BOM(models.Model):
    STATUS_DRAFT = "Draft"
    STATUS_WITH_OWNER = "With Owner"
    STATUS_APPROVED = "Approved"
    STATUS_ARCHIVED = "Archived"
    STATUS_CHOICES = [
        (STATUS_DRAFT, "Draft"),
        (STATUS_WITH_OWNER, "With Owner"),
        (STATUS_APPROVED, "Approved"),
        (STATUS_ARCHIVED, "Archived"),
    ]

    bom_code = models.CharField(max_length=40, db_index=True)
    version = models.PositiveIntegerField(default=1)
    product = models.ForeignKey(Product, null=True, blank=True, on_delete=models.SET_NULL, related_name="boms")
    sales_order = models.ForeignKey(SalesOrder, null=True, blank=True, on_delete=models.CASCADE, related_name="boms")
    # Set when the BOM was made in the Design department. Only the Design API changes those.
    design_job = models.ForeignKey("design.DesignJob", null=True, blank=True, on_delete=models.PROTECT, related_name="boms")
    drawing_revision = models.PositiveIntegerField(null=True, blank=True)
    title = models.CharField(max_length=200)
    status = models.CharField(max_length=24, choices=STATUS_CHOICES, default=STATUS_DRAFT, db_index=True)
    notes = models.TextField(blank=True)
    submitted_at = models.DateTimeField(null=True, blank=True)
    sent_back_reason = models.TextField(blank=True)
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    approved_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    approved_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(default=timezone.now)
    is_demo = models.BooleanField(default=True, db_index=True)

    class Meta:
        unique_together = ("bom_code", "version")
        ordering = ["-version", "-id"]

    def __str__(self) -> str:
        return f"{self.bom_code} v{self.version} ({self.status})"


class BOMLine(models.Model):
    bom = models.ForeignKey(BOM, on_delete=models.CASCADE, related_name="lines")
    item = models.ForeignKey(Item, on_delete=models.PROTECT, related_name="bom_lines")
    qty_per_unit = models.DecimalField(max_digits=14, decimal_places=3, validators=[MinValueValidator(Decimal("0.001"))])
    unit = models.ForeignKey(Unit, on_delete=models.PROTECT, related_name="+")
    # qty_per_unit already includes this wastage; it is kept so the line can be recalculated.
    wastage_percent = models.DecimalField(max_digits=5, decimal_places=2, default=Decimal("0.00"))
    base_qty = models.DecimalField(max_digits=14, decimal_places=3, default=Decimal("0.000"))
    coated = models.BooleanField(default=False)
    operation_step = models.CharField(max_length=64, default="Cutting")
    notes = models.CharField(max_length=200, blank=True)
    is_demo = models.BooleanField(default=True, db_index=True)

    class Meta:
        ordering = ["id"]

    def clean(self):
        from django.core.exceptions import ValidationError as DjangoValidationError
        if self.item_id and self.unit_id and self.item.unit_id != self.unit_id:
            raise DjangoValidationError(f"BOM line unit ({self.unit.code}) must match item unit ({self.item.unit.code}).")


class BOMPiece(models.Model):
    """One cut size on a pipe or sheet line: 2 pieces of 1000 mm, 1 piece of 1000 x 600 mm."""

    line = models.ForeignKey(BOMLine, on_delete=models.CASCADE, related_name="pieces")
    label = models.CharField(max_length=80, blank=True)
    length_mm = models.DecimalField(max_digits=9, decimal_places=2, validators=[MinValueValidator(Decimal("0.01"))])
    width_mm = models.DecimalField(max_digits=9, decimal_places=2, default=0, validators=[MinValueValidator(Decimal("0"))])
    count = models.PositiveIntegerField(default=1, validators=[MinValueValidator(1)])

    class Meta:
        ordering = ["id"]


class BOMOperation(models.Model):
    bom = models.ForeignKey(BOM, on_delete=models.CASCADE, related_name="operations")
    sequence = models.PositiveIntegerField(default=10)
    name = models.CharField(max_length=100)
    estimated_hours = models.DecimalField(max_digits=10, decimal_places=2, default=Decimal("1.00"))
    labor_rate_inr = models.DecimalField(max_digits=12, decimal_places=2, default=Decimal("450.00"))
    is_outside_processing = models.BooleanField(default=False)
    estimated_outside_cost_inr = models.DecimalField(max_digits=14, decimal_places=2, default=Decimal("0.00"))
    instructions = models.TextField(blank=True)
    is_demo = models.BooleanField(default=True, db_index=True)

    class Meta:
        ordering = ["sequence", "id"]


class SalesContact(models.Model):
    """Individual contact person at a Domestic or Industrial company or prospect."""

    company = models.ForeignKey(
        Customer,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="contacts",
    )
    company_name_text = models.CharField(max_length=200, blank=True)
    company_type = models.CharField(
        max_length=24,
        choices=Customer.COMPANY_TYPE_CHOICES,
        default=Customer.COMPANY_TYPE_INDUSTRIAL,
        db_index=True,
    )
    first_name = models.CharField(max_length=70, blank=True)
    last_name = models.CharField(max_length=70, blank=True)
    full_name = models.CharField(max_length=140)
    designation = models.CharField(max_length=100, blank=True)
    department = models.CharField(max_length=100, blank=True)
    phone = models.CharField(max_length=40)
    whatsapp = models.CharField(max_length=40, blank=True)
    email = models.EmailField(blank=True)
    date_of_birth = models.DateField(null=True, blank=True)
    anniversary_date = models.DateField(null=True, blank=True)
    country = models.CharField(max_length=100, default="India")
    state = models.CharField(max_length=100, blank=True)
    city = models.CharField(max_length=80, default="Pune")
    pincode = models.CharField(max_length=20, blank=True)
    address = models.TextField(blank=True)
    linkedin_url = models.CharField(max_length=500, blank=True)
    twitter_url = models.CharField(max_length=500, blank=True)
    youtube_url = models.CharField(max_length=500, blank=True)
    facebook_url = models.CharField(max_length=500, blank=True)
    instagram_url = models.CharField(max_length=500, blank=True)
    tags = models.JSONField(default=list, blank=True)
    alternate_phone_1 = models.CharField(max_length=40, blank=True)
    alternate_phone_2 = models.CharField(max_length=40, blank=True)
    is_primary = models.BooleanField(default=False)
    notes = models.TextField(blank=True)
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="created_contacts",
    )
    created_at = models.DateTimeField(default=timezone.now)
    updated_at = models.DateTimeField(auto_now=True)
    is_demo = models.BooleanField(default=False, db_index=True)

    class Meta:
        ordering = ["-is_primary", "full_name", "-id"]

    def save(self, *args, **kwargs):
        if not self.first_name and not self.last_name and self.full_name.strip():
            name_parts = self.full_name.strip().split(maxsplit=1)
            self.first_name = name_parts[0]
            self.last_name = name_parts[1] if len(name_parts) > 1 else ""
        super().save(*args, **kwargs)

    def __str__(self) -> str:
        comp = self.company.name if self.company else self.company_name_text or self.company_type
        return f"{self.full_name} ({comp})"


# A lead's value in totals; the same rule as Lead.value_inr.
LEAD_VALUE = Coalesce("deal_value_inr", "estimated_value_inr")


class Lead(models.Model):
    """Sales pipeline lead tracked by a salesman from enquiry to Won/Lost."""

    STAGE_NEW = "New"
    STAGE_CONTACTED = "Contacted"
    STAGE_QUALIFIED = "Qualified"
    STAGE_PROPOSAL = "Proposal Sent"
    STAGE_NEGOTIATION = "Negotiation"
    STAGE_WON = "Won"
    STAGE_LOST = "Lost"
    STAGE_CHOICES = [
        (STAGE_NEW, "New"),
        (STAGE_CONTACTED, "Contacted"),
        (STAGE_QUALIFIED, "Qualified"),
        (STAGE_PROPOSAL, "Proposal Sent"),
        (STAGE_NEGOTIATION, "Negotiation"),
        (STAGE_WON, "Won"),
        (STAGE_LOST, "Lost"),
    ]

    SOURCE_CHOICES = [
        ("Website", "Website"),
        ("IndiaMART", "IndiaMART"),
        ("Referral", "Referral"),
        ("Cold Call", "Cold Call"),
        ("Trade Show", "Trade Show"),
        ("Walk-in", "Walk-in"),
        ("Repeat Client", "Repeat Client"),
    ]

    PRIORITY_CHOICES = [
        ("Low", "Low"),
        ("Medium", "Medium"),
        ("High", "High"),
        ("Urgent", "Urgent"),
    ]

    lead_code = models.CharField(max_length=32, unique=True)
    title = models.CharField(max_length=200)
    pipeline = models.CharField(max_length=80, default="Online Leads")
    company = models.ForeignKey(
        Customer,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="leads",
    )
    company_name = models.CharField(max_length=200, blank=True)
    company_type = models.CharField(
        max_length=24,
        choices=Customer.COMPANY_TYPE_CHOICES,
        default=Customer.COMPANY_TYPE_INDUSTRIAL,
        db_index=True,
    )
    contact = models.ForeignKey(
        SalesContact,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="leads",
    )
    contact_name = models.CharField(max_length=140, blank=True)
    contact_phone = models.CharField(max_length=40, blank=True)
    contact_email = models.EmailField(blank=True)
    additional_contacts = models.ManyToManyField(
        SalesContact,
        blank=True,
        related_name="additional_leads",
    )
    product = models.ForeignKey(
        Product,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="leads",
    )
    quantity = models.DecimalField(
        max_digits=14,
        decimal_places=3,
        default=Decimal("1.000"),
        validators=[MinValueValidator(Decimal("0.001"))],
    )
    estimated_value_inr = models.DecimalField(
        max_digits=14,
        decimal_places=2,
        default=Decimal("0.00"),
        validators=[MinValueValidator(Decimal("0.00"))],
    )
    # Must name an active LeadSource; SOURCE_CHOICES are the built-in sources seeded into that list.
    source = models.CharField(max_length=60, default="Cold Call", db_index=True)
    # When the stage last changed, and when the salesperson last chose "Keep open" after 3 unanswered calls.
    # Completed Call follow-ups after the later of the two count toward the 3-call rule.
    stage_changed_at = models.DateTimeField(null=True, blank=True)
    call_count_reset_at = models.DateTimeField(null=True, blank=True)
    # Deal terms agreed with the client (set from the Change Stage form from Negotiation onwards).
    deal_value_inr = models.DecimalField(max_digits=14, decimal_places=2, null=True, blank=True)
    advance_percent = models.DecimalField(max_digits=5, decimal_places=2, null=True, blank=True)
    advance_asked_inr = models.DecimalField(max_digits=14, decimal_places=2, null=True, blank=True)
    stage = models.CharField(max_length=24, choices=STAGE_CHOICES, default=STAGE_NEW, db_index=True)
    priority = models.CharField(max_length=16, choices=PRIORITY_CHOICES, default="Medium")
    next_followup_date = models.DateField(null=True, blank=True)
    expected_close_date = models.DateField(null=True, blank=True)
    actual_close_date = models.DateField(null=True, blank=True)
    estimated_delivery_date = models.DateField(null=True, blank=True)
    # How far a won order has come; the steps are in work_progress.py.
    work_step = models.CharField(max_length=24, default="Order confirmed")
    work_step_at = models.DateTimeField(null=True, blank=True)
    # Old single document. Files now live in LeadDocument; migration 0018 copied these over.
    document = models.FileField(
        upload_to="lead-documents/%Y/%m/",
        blank=True,
        null=True,
        validators=[
            FileExtensionValidator(["pdf", "doc", "docx", "xls", "xlsx", "txt", "png", "jpg", "jpeg"]),
            validate_lead_document_size,
        ],
    )
    assigned_to = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="assigned_leads",
    )
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="created_leads",
    )
    notes = models.TextField(blank=True)
    tags = models.JSONField(default=list, blank=True)
    lost_reason = models.CharField(max_length=255, blank=True)
    created_at = models.DateTimeField(default=timezone.now)
    updated_at = models.DateTimeField(auto_now=True)
    is_demo = models.BooleanField(default=False, db_index=True)

    class Meta:
        ordering = ["-updated_at", "-id"]

    @property
    def value_inr(self) -> Decimal:
        """The agreed deal value once there is one, otherwise the first estimate."""
        return self.estimated_value_inr if self.deal_value_inr is None else self.deal_value_inr

    def __str__(self) -> str:
        return f"{self.lead_code} - {self.title} ({self.stage})"


class LeadProduct(models.Model):
    lead = models.ForeignKey(Lead, on_delete=models.CASCADE, related_name="product_lines")
    product = models.ForeignKey(
        Product,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="lead_product_lines",
    )
    # A made-to-order item that is not in the catalogue, typed by the salesperson,
    # e.g. "SS 304 tray trolley, 6 trays, 1200 x 600". Used only when product is empty.
    custom_name = models.CharField(max_length=200, blank=True)
    quantity = models.DecimalField(
        max_digits=14,
        decimal_places=3,
        default=Decimal("1.000"),
        validators=[MinValueValidator(Decimal("0.001"))],
    )

    # The price agreed for this lead only; the catalogue price never changes. Empty means the catalogue price.
    unit_price_inr = models.DecimalField(
        max_digits=14, decimal_places=2, null=True, blank=True, validators=[MinValueValidator(Decimal("0.00"))]
    )

    @property
    def price_inr(self) -> Decimal:
        if self.unit_price_inr is not None:
            return self.unit_price_inr
        return self.product.base_selling_price_inr if self.product else Decimal("0.00")

    @property
    def display_name(self) -> str:
        return self.product.name if self.product else self.custom_name

    def __str__(self) -> str:
        return f"{self.lead.lead_code} - {self.display_name or 'Custom product'} x {self.quantity}"


class FollowUp(models.Model):
    """Scheduled salesman follow-up (call, visit, WhatsApp, email, quotation follow-up)."""

    TYPE_CALL = "Call"
    TYPE_EMAIL = "Email"
    TYPE_WHATSAPP = "WhatsApp"
    TYPE_SITE_VISIT = "Site Visit"
    TYPE_MEETING = "Demo / Meeting"
    TYPE_QUOTE = "Quotation Followup"
    TYPE_CHOICES = [
        (TYPE_CALL, "Call"),
        (TYPE_EMAIL, "Email"),
        (TYPE_WHATSAPP, "WhatsApp"),
        (TYPE_SITE_VISIT, "Site Visit"),
        (TYPE_MEETING, "Demo / Meeting"),
        (TYPE_QUOTE, "Quotation Followup"),
    ]

    STATUS_PENDING = "Pending"
    STATUS_COMPLETED = "Completed"
    STATUS_RESCHEDULED = "Rescheduled"
    STATUS_CANCELLED = "Cancelled"
    STATUS_CHOICES = [
        (STATUS_PENDING, "Pending"),
        (STATUS_COMPLETED, "Completed"),
        (STATUS_RESCHEDULED, "Rescheduled"),
        (STATUS_CANCELLED, "Cancelled"),
    ]

    lead = models.ForeignKey(
        Lead,
        null=True,
        blank=True,
        on_delete=models.CASCADE,
        related_name="followups",
    )
    company = models.ForeignKey(
        Customer,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="followups",
    )
    contact = models.ForeignKey(
        SalesContact,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="followups",
    )
    followup_type = models.CharField(max_length=32, choices=TYPE_CHOICES, default=TYPE_CALL)
    subject = models.CharField(max_length=200)
    due_date = models.DateField(db_index=True)
    due_time = models.CharField(max_length=16, blank=True, default="11:00")
    status = models.CharField(max_length=24, choices=STATUS_CHOICES, default=STATUS_PENDING, db_index=True)
    outcome = models.TextField(blank=True)
    completed_at = models.DateTimeField(null=True, blank=True)
    assigned_to = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="assigned_followups",
    )
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="created_followups",
    )
    created_at = models.DateTimeField(default=timezone.now)
    updated_at = models.DateTimeField(auto_now=True)
    is_demo = models.BooleanField(default=False, db_index=True)

    class Meta:
        ordering = ["due_date", "due_time", "-id"]

    def __str__(self) -> str:
        return f"{self.followup_type}: {self.subject} ({self.due_date})"


class SalesPaymentCollection(models.Model):
    """Customer payment / booking advance logged by a salesman against an order, invoice, or lead."""

    TYPE_ADVANCE = "Booking Advance"
    TYPE_INVOICE = "Invoice Payment"
    TYPE_MILESTONE = "Milestone Payment"
    TYPE_CHOICES = [
        (TYPE_ADVANCE, "Booking Advance"),
        (TYPE_INVOICE, "Invoice Payment"),
        (TYPE_MILESTONE, "Milestone Payment"),
    ]

    METHOD_CHOICES = [
        ("NEFT", "NEFT"),
        ("RTGS", "RTGS"),
        ("UPI", "UPI"),
        ("Cheque", "Cheque"),
        ("Cash", "Cash"),
    ]

    UPI_APP_CHOICES = [(app, app) for app in ("PhonePe", "Google Pay", "Paytm", "BHIM", "Other")]

    STATUS_COLLECTED = "Collected"
    STATUS_PENDING = "Pending Verification"
    STATUS_VERIFIED = "Verified"
    STATUS_CHOICES = [
        (STATUS_COLLECTED, "Collected"),
        (STATUS_PENDING, "Pending Verification"),
        (STATUS_VERIFIED, "Verified"),
    ]

    collection_number = models.CharField(max_length=32, unique=True)
    customer = models.ForeignKey(Customer, on_delete=models.PROTECT, related_name="sales_collections")
    lead = models.ForeignKey(Lead, null=True, blank=True, on_delete=models.SET_NULL, related_name="sales_collections")
    sales_order = models.ForeignKey(SalesOrder, null=True, blank=True, on_delete=models.SET_NULL, related_name="sales_collections")
    invoice = models.ForeignKey("finance.Invoice", null=True, blank=True, on_delete=models.SET_NULL, related_name="sales_collections")
    payment_type = models.CharField(max_length=24, choices=TYPE_CHOICES, default=TYPE_ADVANCE)
    amount_inr = models.DecimalField(max_digits=14, decimal_places=2, validators=[MinValueValidator(Decimal("0.01"))])
    payment_date = models.DateField(default=get_effective_today)
    method = models.CharField(max_length=24, choices=METHOD_CHOICES, default="NEFT")
    reference_no = models.CharField(max_length=80, blank=True)
    upi_app = models.CharField(max_length=16, choices=UPI_APP_CHOICES, blank=True, default="")
    # Whose account the money reached, or who took the cash: a name only, never an account number.
    paid_to = models.CharField(max_length=80, blank=True, default="")
    status = models.CharField(max_length=24, choices=STATUS_CHOICES, default=STATUS_COLLECTED, db_index=True)
    notes = models.TextField(blank=True)
    recorded_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="sales_collections",
    )
    created_at = models.DateTimeField(default=timezone.now)
    is_demo = models.BooleanField(default=False, db_index=True)

    class Meta:
        ordering = ["-payment_date", "-id"]

    @property
    def method_label(self) -> str:
        """"UPI (PhonePe)" when the app is known, else just the mode."""
        return f"{self.method} ({self.upi_app})" if self.upi_app else self.method

    def __str__(self) -> str:
        return f"{self.collection_number} - {self.customer.name} (INR {self.amount_inr})"


class LeadDocument(models.Model):
    """One of the files on a lead: the enquiry, a drawing, photos, the PO."""

    lead = models.ForeignKey(Lead, on_delete=models.CASCADE, related_name="documents")
    file = models.FileField(
        upload_to="lead-documents/%Y/%m/", validators=[FileExtensionValidator(LEAD_DOCUMENT_TYPES), validate_lead_document_size]
    )
    name = models.CharField(max_length=200)
    size = models.PositiveIntegerField(default=0)
    uploaded_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        ordering = ["id"]

    def __str__(self) -> str:
        return self.name


class SalesTask(models.Model):
    """Jira-style task / issue board item for Sales & Marketing execution."""

    TYPE_TASK = "Task"
    TYPE_CAMPAIGN = "Campaign"
    TYPE_PROPOSAL = "Proposal"
    TYPE_SITE_VISIT = "Site Visit"
    TYPE_CLIENT_ISSUE = "Client Issue"
    TYPE_FOLLOWUP = "Follow-up"
    TYPE_CHOICES = [
        (TYPE_TASK, "Task"),
        (TYPE_CAMPAIGN, "Campaign"),
        (TYPE_PROPOSAL, "Proposal"),
        (TYPE_SITE_VISIT, "Site Visit"),
        (TYPE_CLIENT_ISSUE, "Client Issue"),
        (TYPE_FOLLOWUP, "Follow-up"),
    ]

    STATUS_BACKLOG = "Backlog"
    STATUS_TODO = "To Do"
    STATUS_IN_PROGRESS = "In Progress"
    STATUS_IN_REVIEW = "In Review"
    STATUS_DONE = "Done"
    STATUS_CHOICES = [
        (STATUS_BACKLOG, "Backlog"),
        (STATUS_TODO, "To Do"),
        (STATUS_IN_PROGRESS, "In Progress"),
        (STATUS_IN_REVIEW, "In Review"),
        (STATUS_DONE, "Done"),
    ]

    PRIORITY_LOW = "Low"
    PRIORITY_MEDIUM = "Medium"
    PRIORITY_HIGH = "High"
    PRIORITY_CRITICAL = "Critical"
    PRIORITY_CHOICES = [
        (PRIORITY_LOW, "Low"),
        (PRIORITY_MEDIUM, "Medium"),
        (PRIORITY_HIGH, "High"),
        (PRIORITY_CRITICAL, "Critical"),
    ]

    task_key = models.CharField(max_length=24, unique=True)
    title = models.CharField(max_length=220)
    description = models.TextField(blank=True)
    task_type = models.CharField(max_length=24, choices=TYPE_CHOICES, default=TYPE_TASK)
    status = models.CharField(max_length=24, choices=STATUS_CHOICES, default=STATUS_TODO, db_index=True)
    priority = models.CharField(max_length=16, choices=PRIORITY_CHOICES, default=PRIORITY_MEDIUM)
    labels = models.CharField(max_length=200, blank=True)
    story_points = models.PositiveSmallIntegerField(default=2)
    due_date = models.DateField(null=True, blank=True, db_index=True)
    lead = models.ForeignKey(Lead, null=True, blank=True, on_delete=models.SET_NULL, related_name="tasks")
    company = models.ForeignKey(Customer, null=True, blank=True, on_delete=models.SET_NULL, related_name="sales_tasks")
    assignee = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="assigned_sales_tasks",
    )
    reporter = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="reported_sales_tasks",
    )
    checklist = models.JSONField(default=list, blank=True)
    completed_at = models.DateTimeField(null=True, blank=True)
    created_at = models.DateTimeField(default=timezone.now)
    updated_at = models.DateTimeField(auto_now=True)
    is_demo = models.BooleanField(default=False, db_index=True)

    class Meta:
        ordering = ["-updated_at", "-id"]

    def __str__(self) -> str:
        return f"{self.task_key} - {self.title} ({self.status})"


class SalesTaskComment(models.Model):
    task = models.ForeignKey(SalesTask, on_delete=models.CASCADE, related_name="comments")
    author = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="+",
    )
    body = models.TextField()
    created_at = models.DateTimeField(default=timezone.now)
    is_demo = models.BooleanField(default=False, db_index=True)

    class Meta:
        ordering = ["created_at", "id"]


class IndiaMartSettings(models.Model):
    """Single row holding the IndiaMART Lead Manager connection and lead routing rules."""

    MODE_WEEK = "week"
    MODE_LEAD = "lead"
    MODE_CHOICES = [(MODE_WEEK, "One person per week"), (MODE_LEAD, "One lead each, in turn")]

    crm_key = models.CharField(max_length=200, blank=True)
    is_enabled = models.BooleanField(default=False)
    test_mode = models.BooleanField(default=True)
    sync_interval_minutes = models.PositiveSmallIntegerField(default=15)
    alert_after_hours = models.PositiveSmallIntegerField(default=2)
    assignment_pool = models.ManyToManyField(
        settings.AUTH_USER_MODEL,
        blank=True,
        related_name="indiamart_pools",
    )
    assignment_mode = models.CharField(max_length=8, choices=MODE_CHOICES, default=MODE_WEEK)
    # Weekly turns: week_first has the week starting on week_anchor; the pool takes turns from there.
    week_start_day = models.PositiveSmallIntegerField(default=0)  # 0 = Monday … 6 = Sunday, chosen by the Owner
    week_anchor = models.DateField(null=True, blank=True)
    week_first = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="+",
    )
    last_assigned = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="+",
    )
    last_synced_at = models.DateTimeField(null=True, blank=True)
    last_sync_ok = models.BooleanField(default=True)
    last_sync_message = models.CharField(max_length=255, blank=True)
    last_window_end = models.DateTimeField(null=True, blank=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        verbose_name = "IndiaMART settings"
        verbose_name_plural = "IndiaMART settings"

    @classmethod
    def load(cls) -> "IndiaMartSettings":
        obj, _ = cls.objects.get_or_create(pk=1)
        return obj

    def __str__(self) -> str:
        return "IndiaMART settings"


class IndiaMartEnquiry(models.Model):
    """One buyer enquiry received from IndiaMART, linked to the lead it created or joined."""

    REASON_REPEAT_BUYER = "repeat_buyer"
    REASON_OPEN_LEAD = "open_lead"
    REASON_ROUND_ROBIN = "round_robin"
    REASON_WEEKLY = "weekly"
    REASON_NO_POOL = "no_pool"
    REASON_MANUAL = "manual"
    REASON_CHOICES = [
        (REASON_REPEAT_BUYER, "Repeat buyer"),
        (REASON_OPEN_LEAD, "Joined open lead"),
        (REASON_ROUND_ROBIN, "Round-robin"),
        (REASON_WEEKLY, "Weekly turn"),
        (REASON_NO_POOL, "Waiting for Owner"),
        (REASON_MANUAL, "Reassigned by Owner"),
    ]

    unique_query_id = models.CharField(max_length=64, unique=True)
    query_type = models.CharField(max_length=8, blank=True)
    query_time = models.DateTimeField(null=True, blank=True)
    sender_name = models.CharField(max_length=140, blank=True)
    sender_mobile = models.CharField(max_length=40, blank=True)
    sender_email = models.CharField(max_length=200, blank=True)
    sender_company = models.CharField(max_length=200, blank=True)
    sender_city = models.CharField(max_length=80, blank=True)
    sender_state = models.CharField(max_length=100, blank=True)
    sender_pincode = models.CharField(max_length=20, blank=True)
    sender_address = models.TextField(blank=True)
    product_name = models.CharField(max_length=255, blank=True)
    mcat_name = models.CharField(max_length=255, blank=True)
    message = models.TextField(blank=True)
    receiver_mobile = models.CharField(max_length=40, blank=True)
    call_duration = models.CharField(max_length=20, blank=True)
    raw = models.JSONField(default=dict, blank=True)
    lead = models.ForeignKey(
        Lead,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="indiamart_enquiries",
    )
    contact = models.ForeignKey(
        SalesContact,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="indiamart_enquiries",
    )
    assigned_to = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="indiamart_enquiries",
    )
    assignment_reason = models.CharField(max_length=24, choices=REASON_CHOICES, blank=True)
    is_test = models.BooleanField(default=False, db_index=True)
    received_at = models.DateTimeField(default=timezone.now, db_index=True)
    first_contacted_at = models.DateTimeField(null=True, blank=True)
    overdue_alerted_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["-received_at", "-id"]
        verbose_name = "IndiaMART enquiry"
        verbose_name_plural = "IndiaMART enquiries"

    def __str__(self) -> str:
        return f"{self.unique_query_id} - {self.sender_name}"


class LeadSource(models.Model):
    """Where a lead came from (IndiaMART, Referral, ...). Sales can add new ones from the lead form."""

    name = models.CharField(max_length=60, unique=True)
    is_active = models.BooleanField(default=True)
    is_builtin = models.BooleanField(default=False)
    created_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="+",
    )
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["name"]

    def __str__(self) -> str:
        return self.name

    @classmethod
    def active_names(cls) -> list[str]:
        return list(cls.objects.filter(is_active=True).order_by("name").values_list("name", flat=True))


class SalesTarget(models.Model):
    """What each salesperson should win in a month. It holds for later months until the Owner changes it."""

    month = models.DateField(unique=True)  # first day of the month it starts from
    amount_inr = models.DecimalField(max_digits=14, decimal_places=2, validators=[MinValueValidator(Decimal("1.00"))])
    set_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-month"]

    def __str__(self) -> str:
        return f"INR {self.amount_inr} from {self.month:%b %Y}"
