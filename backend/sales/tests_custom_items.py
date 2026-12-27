from django.test import TestCase

from core.models import ROLE_SALES
from masters.models import Customer, Product, Unit

from .models import Lead, LeadProduct
from .tests_scoping import client_for, make_user


class CustomItemTests(TestCase):
    """A salesperson can put a made-to-order item on a lead without adding it to the catalogue."""

    def setUp(self):
        self.user = make_user("ravi", ROLE_SALES)
        self.c = client_for(self.user)
        self.company = Customer.objects.create(code="CUST-CI", name="Custom Works", company_type="Industrial")
        unit = Unit.objects.first() or Unit.objects.create(code="NOS", name="Numbers")
        self.product = Product.objects.create(code="CI-1", name="Platform Trolley", unit=unit)

    def create(self, lines):
        return self.c.post("/api/sales/crm/leads/", {
            "title": "Hospital order", "company": self.company.id, "contact_name": "A", "source": "Referral",
            "product_lines": lines,
        }, format="json")

    def test_custom_and_catalogue_lines_together(self):
        res = self.create([
            {"product": None, "custom_name": "SS 304 tray trolley, 6 trays", "quantity": "4"},
            {"product": self.product.id, "custom_name": "ignored", "quantity": "2"},
        ])
        self.assertEqual(res.status_code, 201, res.data)
        names = [(l["product"], l["product_name"], l["custom_name"]) for l in res.data["product_lines"]]
        self.assertIn((None, "SS 304 tray trolley, 6 trays", "SS 304 tray trolley, 6 trays"), names)
        self.assertIn((self.product.id, "Platform Trolley", ""), names)  # custom text dropped on catalogue lines
        self.assertEqual(Lead.objects.get(pk=res.data["id"]).product_id, self.product.id)  # main product is the catalogue one
        self.assertFalse(Product.objects.exclude(pk=self.product.pk).exists())  # catalogue untouched

    def test_only_custom_item(self):
        res = self.create([{"product": None, "custom_name": "Made-to-order rack", "quantity": "1"}])
        self.assertEqual(res.status_code, 201, res.data)
        lead = Lead.objects.get(pk=res.data["id"])
        self.assertIsNone(lead.product_id)
        self.assertEqual(LeadProduct.objects.get(lead=lead).display_name, "Made-to-order rack")

    def test_line_needs_product_or_text(self):
        res = self.create([{"product": None, "custom_name": "   ", "quantity": "1"}])
        self.assertEqual(res.status_code, 400, res.data)
        self.assertFalse(Lead.objects.exists())
