from decimal import Decimal
from django.core.validators import MinValueValidator
from django.db import models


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
    code = models.CharField(max_length=32, unique=True)
    name = models.CharField(max_length=200)
    contact_person = models.CharField(max_length=120, blank=True)
    phone = models.CharField(max_length=40, blank=True)
    email = models.EmailField(blank=True)
    gstin = models.CharField(max_length=20, blank=True)
    city = models.CharField(max_length=80, default="Pune")
    address = models.TextField(blank=True)
    is_active = models.BooleanField(default=True)
    is_demo = models.BooleanField(default=True, db_index=True)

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
    category = models.CharField(max_length=40, choices=CATEGORY_CHOICES, default=CATEGORY_TROLLEY)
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
