from django.test import TestCase

from core.models import ROLE_OWNER, ROLE_SALES
from masters.models import Customer
from projects.models import Project

from .models import LeadSource
from .tests_scoping import client_for, make_user


class QuickAddTests(TestCase):
    """Add New Contact / Source / Project straight from the lead and quotation forms."""

    def setUp(self):
        self.owner = make_user("owner1", ROLE_OWNER)
        self.vishal = make_user("vishal", ROLE_SALES)
        self.laxman = make_user("laxman", ROLE_SALES)
        self.o, self.v, self.l = client_for(self.owner), client_for(self.vishal), client_for(self.laxman)
        self.company = Customer.objects.create(code="CUST-T1", name="Test Works", company_type="Industrial")

    def test_lead_sources(self):
        names = [s["name"] for s in self.v.get("/api/sales/crm/lead-sources/").data]
        self.assertIn("IndiaMART", names)  # built-ins are seeded

        res = self.v.post("/api/sales/crm/lead-sources/", {"name": "  Justdial  "}, format="json")
        self.assertEqual(res.status_code, 201, res.data)
        self.assertEqual(res.data["name"], "Justdial")
        res = self.l.post("/api/sales/crm/lead-sources/", {"name": "JUSTDIAL"}, format="json")
        self.assertEqual(res.status_code, 400)
        self.assertIn("already exists", str(res.data["name"]))

        res = self.v.post("/api/sales/crm/leads/", {"title": "From Justdial", "company": self.company.id, "contact_name": "A", "source": "justdial"}, format="json")
        self.assertEqual(res.status_code, 201, res.data)
        self.assertEqual(res.data["source"], "Justdial")
        res = self.v.post("/api/sales/crm/leads/", {"title": "Bad", "company": self.company.id, "contact_name": "A", "source": "Pigeon"}, format="json")
        self.assertEqual(res.status_code, 400)

        sid = LeadSource.objects.get(name="Justdial").id
        self.assertEqual(self.v.patch(f"/api/sales/crm/lead-sources/{sid}/", {"is_active": False}, format="json").status_code, 403)
        self.assertEqual(self.o.patch(f"/api/sales/crm/lead-sources/{sid}/", {"is_active": False}, format="json").status_code, 200)
        self.assertNotIn("Justdial", [s["name"] for s in self.v.get("/api/sales/crm/lead-sources/").data])

    def test_add_contact_checks_mobile(self):
        body = {"full_name": "Rakesh Patil", "phone": "+91 98765 43210", "company": self.company.id}
        res = self.v.post("/api/sales/crm/contacts/", body, format="json")
        self.assertEqual(res.status_code, 201, res.data)
        first_id = res.data["id"]

        res = self.v.post("/api/sales/crm/contacts/", {**body, "full_name": "Rakesh P", "phone": "09876543210"}, format="json")
        self.assertEqual(res.status_code, 400)
        self.assertEqual(int(res.data["existing_contact_id"][0] if isinstance(res.data["existing_contact_id"], list) else res.data["existing_contact_id"]), first_id)

        # A colleague is told the number exists, but not whose contact it is.
        res = self.l.post("/api/sales/crm/contacts/", {**body, "phone": "9876543210"}, format="json")
        self.assertEqual(res.status_code, 400)
        self.assertNotIn("existing_contact_id", res.data)
        self.assertNotIn("Rakesh", str(res.data))

        res = self.v.post("/api/sales/crm/contacts/", {**body, "phone": "abc123"}, format="json")
        self.assertEqual(res.status_code, 400)

        # Editing a contact without changing its number is fine.
        res = self.v.patch(f"/api/sales/crm/contacts/{first_id}/", {"designation": "Buyer", "phone": "+91 98765 43210"}, format="json")
        self.assertEqual(res.status_code, 200, res.data)

    def test_add_project_from_quotation_form(self):
        res = self.v.post(
            "/api/projects/list/",
            {"customer": self.company.id, "title": "40 platform trolleys", "owner": self.vishal.id},
            format="json",
        )
        self.assertEqual(res.status_code, 201, res.data)
        project = Project.objects.get(pk=res.data["id"])
        self.assertFalse(project.is_demo)
        self.assertTrue(project.project_code)
