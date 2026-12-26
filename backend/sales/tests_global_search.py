from decimal import Decimal

from django.contrib.auth.models import Group, User
from rest_framework.test import APIClient, APITestCase

from masters.models import Product, Unit
from sales.models import Lead, LeadProduct, SalesContact


class GlobalSearchProductTests(APITestCase):
    def setUp(self):
        self.owner = User.objects.create_user("own_s", password="x")
        self.owner.groups.add(Group.objects.get_or_create(name="Owner")[0])
        unit = Unit.objects.first() or Unit.objects.create(code="NOS", name="Numbers")
        self.main = Product.objects.create(code="ZT-1", name="Zebra Shoe Rack", unit=unit)
        self.extra = Product.objects.create(code="ZT-2", name="Quokka Trolley", unit=unit)
        self.contact = SalesContact.objects.create(full_name="Ravi Test", phone="9811100099")
        self.lead = Lead.objects.create(lead_code="LD-T-1", title="Shoe racks", product=self.main, contact=self.contact)
        LeadProduct.objects.create(lead=self.lead, product=self.extra, quantity=Decimal("2"))
        self.c = APIClient()
        self.c.force_authenticate(self.owner)

    def _types(self, q):
        res = self.c.get("/api/search/", {"q": q})
        self.assertEqual(res.status_code, 200)
        return res.json()["results"]

    def test_lead_found_by_main_and_line_product(self):
        for q in ["zebra", "quokka"]:
            leads = [r for r in self._types(q) if r["type"] == "Lead"]
            self.assertEqual(len(leads), 1, q)
            self.assertEqual(leads[0]["link"], f"/sales/leads?lead={self.lead.id}")
            self.assertIn("Zebra Shoe Rack", leads[0]["sub"])

    def test_contact_found_by_product_on_their_lead(self):
        contacts = [r for r in self._types("quokka") if r["type"] == "Contact"]
        self.assertEqual([c["label"] for c in contacts], ["Ravi Test"])

    def test_contacts_list_gives_products_for_the_page_search(self):
        res = self.c.get("/api/sales/crm/contacts/")
        self.assertEqual(res.status_code, 200)
        data = res.json()
        rows = data["results"] if isinstance(data, dict) else data
        row = next(r for r in rows if r["full_name"] == "Ravi Test")
        self.assertEqual(sorted(row["product_names"]), ["Quokka Trolley", "Zebra Shoe Rack"])

    def test_colleague_products_stay_hidden(self):
        """A shared contact must not reveal which products a colleague is quoting them."""
        rep = User.objects.create_user("rep_s", password="x")
        rep.groups.add(Group.objects.get_or_create(name="Sales")[0])
        self.contact.created_by = rep
        self.contact.save()
        self.c.force_authenticate(rep)
        self.assertEqual([r for r in self._types("quokka") if r["type"] in ("Lead", "Contact")], [])
        data = self.c.get("/api/sales/crm/contacts/").json()
        rows = data["results"] if isinstance(data, dict) else data
        self.assertEqual([r["product_names"] for r in rows if r["full_name"] == "Ravi Test"], [[]])
