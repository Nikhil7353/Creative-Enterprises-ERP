from decimal import Decimal
from django.conf import settings
from django.core.validators import MinValueValidator
from django.db import models
from django.utils import timezone


class Unit(models.Model):
    code = models.CharField(max_length=16, unique=True)
    name = models.CharField(max_length=64)
    decimal_places = models.PositiveSmallIntegerField(default=3)
    is_demo = models.BooleanField(default=True, db_index=True)

    class Meta:
        ordering = ["code"]

    def __str__(self) -> str:
        return f"{self.code} ({self.name})"


class StoreLocation(models.Model):
    TYPE_STORES = "STORES"
    TYPE_FLOOR = "WIP_FLOOR"
    TYPE_FG = "FINISHED_GOODS"
    LOCATION_TYPE_CHOICES = [
        (TYPE_STORES, "Raw Material / Hardware Store"),
        (TYPE_FLOOR, "Shop Floor WIP"),
        (TYPE_FG, "Finished Goods / Dispatch Bay"),
    ]

    code = models.CharField(max_length=32, unique=True)
    name = models.CharField(max_length=128)
    location_type = models.CharField(max_length=24, choices=LOCATION_TYPE_CHOICES, default=TYPE_STORES)
    description = models.TextField(blank=True)
    is_active = models.BooleanField(default=True)
    is_demo = models.BooleanField(default=True, db_index=True)

    class Meta:
        ordering = ["code"]

    def __str__(self) -> str:
        return f"{self.code} - {self.name}"


class Customer(models.Model):
    COMPANY_TYPE_DOMESTIC = "Domestic"
    COMPANY_TYPE_INDUSTRIAL = "Industrial"
    COMPANY_TYPE_CHOICES = [
        (COMPANY_TYPE_DOMESTIC, "Domestic"),
        (COMPANY_TYPE_INDUSTRIAL, "Industrial"),
    ]

    code = models.CharField(max_length=32, unique=True)
    name = models.CharField(max_length=200)
    company_type = models.CharField(
        max_length=24,
        choices=COMPANY_TYPE_CHOICES,
        default=COMPANY_TYPE_INDUSTRIAL,
        db_index=True,
    )
    industry_segment = models.CharField(max_length=120, blank=True)
    tax_name = models.CharField(max_length=200, blank=True)
    contact_person = models.CharField(max_length=120, blank=True)
    phone = models.CharField(max_length=40, blank=True)
    email = models.EmailField(blank=True)
    gstin = models.CharField(max_length=20, blank=True)
    country = models.CharField(max_length=100, default="India")
    state = models.CharField(max_length=100, blank=True)
    city = models.CharField(max_length=80, default="Pune")
    pincode = models.CharField(max_length=20, blank=True)
    address = models.TextField(blank=True)
    billing_address = models.TextField(blank=True)
    shipping_address = models.TextField(blank=True)
    website = models.CharField(max_length=200, blank=True)
    credit_limit_inr = models.DecimalField(
        max_digits=14,
        decimal_places=2,
        default=Decimal("0.00"),
        validators=[MinValueValidator(Decimal("0.00"))],
    )
    assigned_to = models.ForeignKey(
        "auth.User",
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="assigned_customers",
    )
    is_active = models.BooleanField(default=True)
    is_demo = models.BooleanField(default=False, db_index=True)
    # Who added the company, so a second salesperson can be told whose it is. Empty on very old rows.
    created_by = models.ForeignKey("auth.User", null=True, blank=True, on_delete=models.SET_NULL, related_name="+")
    created_at = models.DateTimeField(null=True, blank=True, default=timezone.now)

    class Meta:
        ordering = ["name"]

    def __str__(self) -> str:
        return f"{self.code} - {self.name}"


class Vendor(models.Model):
    code = models.CharField(max_length=32, unique=True)
    name = models.CharField(max_length=200)
    contact_person = models.CharField(max_length=120, blank=True)
    phone = models.CharField(max_length=40, blank=True)
    email = models.EmailField(blank=True)
    gstin = models.CharField(max_length=20, blank=True)
    city = models.CharField(max_length=80, default="Pune")
    lead_time_days = models.PositiveIntegerField(default=3)
    is_active = models.BooleanField(default=True)
    is_demo = models.BooleanField(default=True, db_index=True)

    class Meta:
        ordering = ["name"]

    def __str__(self) -> str:
        return f"{self.code} - {self.name}"


class Product(models.Model):
    CATEGORY_TROLLEY = "Trolley"
    CATEGORY_RACK = "Metal Rack"
    CATEGORY_CUSTOM = "Custom Fabricated"
    CATEGORY_TOOL_WORKSTATION = "Tool & Workstation"
    CATEGORY_CYLINDER_DRUM = "Cylinder & Drum Cart"
    CATEGORY_SHOE_CABINET = "Shoe Rack & Cabinet"
    CATEGORY_PALLET_HYDRAULIC = "Pallet & Hydraulic"
    CATEGORY_SITE_SHED = "Site Shed & Fabrication"
    CATEGORY_CHOICES = [
        (CATEGORY_TROLLEY, "Industrial Trolley"),
        (CATEGORY_RACK, "Metal Rack"),
        (CATEGORY_TOOL_WORKSTATION, "Tool Trolley / Workstation"),
        (CATEGORY_CYLINDER_DRUM, "Cylinder / Drum Handling Cart"),
        (CATEGORY_SHOE_CABINET, "Shoe Rack / Locker / Cabinet"),
        (CATEGORY_PALLET_HYDRAULIC, "Pallet / Hand Pallet Truck"),
        (CATEGORY_SITE_SHED, "Industrial Shed / Site Fabrication"),
        (CATEGORY_CUSTOM, "Custom Fabricated Product"),
    ]

    code = models.CharField(max_length=40, unique=True)
    name = models.CharField(max_length=200)
    # Must name an active ProductCategory (checked in ProductSerializer). The constants above are the starting list.
    category = models.CharField(max_length=60, default=CATEGORY_TROLLEY, db_index=True)
    unit = models.ForeignKey(Unit, on_delete=models.PROTECT, related_name="products")
    default_dimensions = models.CharField(max_length=120, blank=True)
    default_load_capacity = models.CharField(max_length=80, blank=True)
    default_finish = models.CharField(max_length=120, blank=True)
    default_wheel_details = models.CharField(max_length=160, blank=True)
    base_selling_price_inr = models.DecimalField(
        max_digits=14,
        decimal_places=2,
        default=Decimal("0.00"),
        validators=[MinValueValidator(Decimal("0.00"))],
    )
    description = models.TextField(blank=True)
    is_active = models.BooleanField(default=True)
    is_demo = models.BooleanField(default=True, db_index=True)

    class Meta:
        ordering = ["code"]

    def __str__(self) -> str:
        return f"{self.code} - {self.name}"


class ProductCategory(models.Model):
    """Product categories. Sales and the Owner add them from the product form; only the Owner renames or retires one."""

    name = models.CharField(max_length=60, unique=True)
    is_active = models.BooleanField(default=True)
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
        verbose_name_plural = "product categories"

    def __str__(self) -> str:
        return self.name


class ProductPriceChange(models.Model):
    """One row each time a product's base selling price changes, so the Owner can see who changed it."""

    product = models.ForeignKey(Product, on_delete=models.CASCADE, related_name="price_changes")
    old_price_inr = models.DecimalField(max_digits=14, decimal_places=2)
    new_price_inr = models.DecimalField(max_digits=14, decimal_places=2)
    changed_by = models.ForeignKey(
        settings.AUTH_USER_MODEL,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="+",
    )
    changed_at = models.DateTimeField(default=timezone.now)

    class Meta:
        ordering = ["-changed_at", "-id"]

    def __str__(self) -> str:
        return f"{self.product.code}: {self.old_price_inr} -> {self.new_price_inr}"


class ProductImage(models.Model):
    product = models.ForeignKey(Product, on_delete=models.CASCADE, related_name="images")
    image = models.FileField(upload_to="products/")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["created_at", "id"]

    def __str__(self) -> str:
        return f"{self.product.code} image {self.id}"


class Item(models.Model):
    CATEGORY_RAW_STEEL = "Raw Steel"
    CATEGORY_MESH = "Wire Mesh & Sheet"
    CATEGORY_CASTORS = "Castors & Wheels"
    CATEGORY_CONSUMABLE = "Consumables & Coating"
    CATEGORY_HARDWARE = "Fasteners & Hardware"
    CATEGORY_CHOICES = [
        (CATEGORY_RAW_STEEL, "Raw Steel"),
        (CATEGORY_MESH, "Wire Mesh & Sheet"),
        (CATEGORY_CASTORS, "Castors & Wheels"),
        (CATEGORY_CONSUMABLE, "Consumables & Coating"),
        (CATEGORY_HARDWARE, "Fasteners & Hardware"),
    ]

    code = models.CharField(max_length=40, unique=True)
    name = models.CharField(max_length=200)
    category = models.CharField(max_length=40, choices=CATEGORY_CHOICES, default=CATEGORY_RAW_STEEL)
    unit = models.ForeignKey(Unit, on_delete=models.PROTECT, related_name="items")
    default_location = models.ForeignKey(
        StoreLocation,
        on_delete=models.PROTECT,
        related_name="default_items",
    )
    preferred_vendor = models.ForeignKey(
        Vendor,
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="preferred_items",
    )
    # Shape and size, so a BOM can work out weight, painted area and whole pipes or sheets (design/calc.py).
    FORM_CHOICES = [
        ("count", "Counted (wheels, bolts)"),
        ("square_pipe", "Square pipe"),
        ("rect_pipe", "Rectangular pipe"),
        ("round_pipe", "Round pipe"),
        ("round_bar", "Round bar"),
        ("square_bar", "Square bar"),
        ("flat", "Flat"),
        ("angle", "Angle"),
        ("sheet", "Sheet"),
        ("mesh", "Wire mesh"),
        ("powder", "Powder coating"),
    ]
    form = models.CharField(max_length=16, choices=FORM_CHOICES, default="count")
    grade = models.CharField(max_length=40, blank=True)
    size_a_mm = models.DecimalField(max_digits=9, decimal_places=2, default=0, validators=[MinValueValidator(Decimal("0"))])
    size_b_mm = models.DecimalField(max_digits=9, decimal_places=2, default=0, validators=[MinValueValidator(Decimal("0"))])
    thickness_mm = models.DecimalField(max_digits=7, decimal_places=2, default=0, validators=[MinValueValidator(Decimal("0"))])
    density_kg_m3 = models.DecimalField(max_digits=8, decimal_places=2, default=7850, validators=[MinValueValidator(Decimal("0"))])
    # kg per metre (or per m2 for sheet and mesh) from the supplier's chart. 0 = worked out from the size.
    chart_weight = models.DecimalField(max_digits=10, decimal_places=4, default=0, validators=[MinValueValidator(Decimal("0"))])
    stock_length_mm = models.DecimalField(max_digits=9, decimal_places=2, default=0, validators=[MinValueValidator(Decimal("0"))])
    stock_width_mm = models.DecimalField(max_digits=9, decimal_places=2, default=0, validators=[MinValueValidator(Decimal("0"))])
    coat_microns = models.DecimalField(max_digits=7, decimal_places=2, default=0, validators=[MinValueValidator(Decimal("0"))])
    wastage_percent = models.DecimalField(max_digits=5, decimal_places=2, default=0, validators=[MinValueValidator(Decimal("0"))])
    min_stock = models.DecimalField(
        max_digits=14,
        decimal_places=3,
        default=Decimal("0.000"),
        validators=[MinValueValidator(Decimal("0.000"))],
    )
    reorder_qty = models.DecimalField(
        max_digits=14,
        decimal_places=3,
        default=Decimal("0.000"),
        validators=[MinValueValidator(Decimal("0.000"))],
    )
    standard_cost_inr = models.DecimalField(
        max_digits=14,
        decimal_places=2,
        default=Decimal("0.00"),
        validators=[MinValueValidator(Decimal("0.00"))],
    )
    is_active = models.BooleanField(default=True)
    is_demo = models.BooleanField(default=True, db_index=True)

    class Meta:
        ordering = ["code"]

    def __str__(self) -> str:
        return f"{self.code} - {self.name} ({self.unit.code})"
