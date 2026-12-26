import shutil
import tempfile
from decimal import Decimal

from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase, override_settings

from core.models import ROLE_OWNER, ROLE_SALES, Notification
from sales.models import Lead, LeadProduct
from sales.tests_scoping import client_for, make_user

from .models import Customer, Product, ProductCategory, ProductPriceChange, Unit

TINY_PNG = (
    b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01\x08\x06\x00\x00\x00\x1f\x15\xc4\x89"
    b"\x00\x00\x00\rIDATx\x9cc\xf8\x0f\x00\x00\x01\x01\x00\x05\x18\xd8N\x00\x00\x00\x00IEND\xaeB`\x82"
)


def png(name="photo.png"):
    return SimpleUploadedFile(name, TINY_PNG, content_type="image/png")


class ProductCatalogueTests(TestCase):
    """Categories the team can extend, price history, single-photo edits and how a product is selling."""

    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.media = tempfile.mkdtemp()
        cls.override = override_settings(MEDIA_ROOT=cls.media)
        cls.override.enable()

    @classmethod
    def tearDownClass(cls):
        cls.override.disable()
        shutil.rmtree(cls.media, ignore_errors=True)
        super().tearDownClass()

    def setUp(self):
        self.owner = make_user("boss", ROLE_OWNER)
        self.sales = make_user("vishal", ROLE_SALES)
        self.o = client_for(self.owner)
        self.s = client_for(self.sales)
        self.unit = Unit.objects.get_or_create(code="nos", defaults={"name": "Numbers"})[0]
        self.product = Product.objects.create(
            code="PT-1", name="Platform Trolley", category="Trolley", unit=self.unit,
            base_selling_price_inr=Decimal("4500.00"), is_demo=False,
        )

    def patch(self, client, data, multipart=False):
        return client.patch(f"/api/masters/products/{self.product.id}/", data, format="multipart" if multipart else "json")

    # ---- categories

    def test_starting_categories_are_seeded(self):
        names = set(ProductCategory.objects.values_list("name", flat=True))
        self.assertTrue({"Trolley", "Metal Rack", "Custom Fabricated"} <= names)

    def test_sales_adds_a_category_but_cannot_rename_it(self):
        res = self.s.post("/api/masters/product-categories/", {"name": "  Wire Mesh   Trolley "}, format="json")
        self.assertEqual(res.status_code, 201, res.data)
        self.assertEqual(res.data["name"], "Wire Mesh Trolley")
        dup = self.s.post("/api/masters/product-categories/", {"name": "wire mesh trolley"}, format="json")
        self.assertEqual(dup.status_code, 400)
        rename = self.s.patch(f"/api/masters/product-categories/{res.data['id']}/", {"name": "Mesh"}, format="json")
        self.assertEqual(rename.status_code, 403)

    def test_owner_rename_carries_over_to_products(self):
        cat = ProductCategory.objects.get(name="Trolley")
        res = self.o.patch(f"/api/masters/product-categories/{cat.id}/", {"name": "Platform Trolley"}, format="json")
        self.assertEqual(res.status_code, 200, res.data)
        self.product.refresh_from_db()
        self.assertEqual(self.product.category, "Platform Trolley")

    def test_product_needs_an_active_category(self):
        payload = {"code": "x-2", "name": "Thing", "category": "Spaceships", "unit": self.unit.id, "base_selling_price_inr": "10"}
        res = self.s.post("/api/masters/products/", payload, format="json")
        self.assertEqual(res.status_code, 400)
        self.assertIn("category", res.data)
        payload["category"] = "metal rack"  # case does not matter; saved with the list's spelling
        res = self.s.post("/api/masters/products/", payload, format="json")
        self.assertEqual(res.status_code, 201, res.data)
        self.assertEqual(res.data["category"], "Metal Rack")
        self.assertEqual(res.data["code"], "X-2")

    def test_retired_category_stays_on_existing_products(self):
        ProductCategory.objects.filter(name="Trolley").update(is_active=False)
        res = self.patch(self.s, {"category": "Trolley", "name": "Platform Trolley (folding)"})
        self.assertEqual(res.status_code, 200, res.data)
        listed = self.s.get("/api/masters/product-categories/").data
        self.assertNotIn("Trolley", [c["name"] for c in listed])

    def test_duplicate_code_names_the_other_product(self):
        res = self.s.post("/api/masters/products/", {
            "code": "pt-1", "name": "Copy", "category": "Trolley", "unit": self.unit.id, "base_selling_price_inr": "1",
        }, format="json")
        self.assertEqual(res.status_code, 400)
        self.assertIn("Platform Trolley", str(res.data["code"]))

    # ---- price history

    def test_salesperson_price_change_is_recorded_and_owner_told(self):
        res = self.patch(self.s, {"base_selling_price_inr": "4800.00"})
        self.assertEqual(res.status_code, 200, res.data)
        change = ProductPriceChange.objects.get(product=self.product)
        self.assertEqual((change.old_price_inr, change.new_price_inr), (Decimal("4500.00"), Decimal("4800.00")))
        self.assertEqual(change.changed_by, self.sales)
        self.assertEqual(res.data["price_history"][0]["new_price_inr"], "4800.00")
        self.assertTrue(Notification.objects.filter(recipient=self.owner, title="Price changed: PT-1").exists())

    def test_owner_price_change_is_recorded_without_alert(self):
        self.patch(self.o, {"base_selling_price_inr": "5000.00"})
        self.assertEqual(ProductPriceChange.objects.filter(product=self.product).count(), 1)
        self.assertFalse(Notification.objects.filter(title__startswith="Price changed").exists())

    def test_other_edits_do_not_add_price_history(self):
        self.patch(self.s, {"name": "Platform Trolley 300 kg", "base_selling_price_inr": "4500.00"})
        self.assertFalse(ProductPriceChange.objects.exists())

    # ---- photos

    def test_photos_are_added_and_removed_one_at_a_time(self):
        res = self.patch(self.s, {"images": [png("a.png"), png("b.png")]}, multipart=True)
        self.assertEqual(res.status_code, 200, res.data)
        self.assertEqual(len(res.data["images"]), 2)
        first = res.data["images"][0]["id"]
        res = self.patch(self.s, {"images": [png("c.png")], "remove_image_ids": [str(first)]}, multipart=True)
        self.assertEqual(res.status_code, 200, res.data)
        ids = [img["id"] for img in res.data["images"]]
        self.assertEqual(len(ids), 2)
        self.assertNotIn(first, ids)

    def test_no_more_than_five_photos(self):
        self.patch(self.s, {"images": [png(f"{i}.png") for i in range(4)]}, multipart=True)
        res = self.patch(self.s, {"images": [png("e.png"), png("f.png")]}, multipart=True)
        self.assertEqual(res.status_code, 400)
        self.assertIn("1 more", str(res.data["images"]))

    def test_a_plain_edit_keeps_the_photos(self):
        self.patch(self.s, {"images": [png("a.png")]}, multipart=True)
        res = self.patch(self.s, {"default_finish": "Powder coated"}, multipart=True)
        self.assertEqual(len(res.data["images"]), 1)

    # ---- usage

    def test_usage_counts_open_leads_only(self):
        company = Customer.objects.create(code="CU-1", name="Hospital", company_type="Industrial")
        open_lead = Lead.objects.create(lead_code="LD-T1", title="Open", company=company, source="Referral", assigned_to=self.sales, stage="Qualified")
        won_lead = Lead.objects.create(lead_code="LD-T2", title="Won", company=company, source="Referral", assigned_to=self.sales, stage="Won")
        LeadProduct.objects.create(lead=open_lead, product=self.product, quantity=2)
        LeadProduct.objects.create(lead=won_lead, product=self.product, quantity=1)
        row = next(p for p in self.s.get("/api/masters/products/").data if p["id"] == self.product.id)
        self.assertEqual(row["usage"]["open_leads"], 1)
        self.assertEqual(row["usage"]["quotations"], 0)
