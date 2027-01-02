from datetime import timedelta

from django.contrib.auth.models import Group, User
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from core.models import ROLE_OWNER, ROLE_SALES
from masters.models import Customer, Unit
from projects.models import Project


def make_user(username, *roles):
    user = User.objects.create_user(username, password="x", first_name=username.title())
    for role in roles:
        user.groups.add(Group.objects.get_or_create(name=role)[0])
    return user


def client_for(user):
    c = APIClient()
    c.force_authenticate(user)
    return c


class SalespersonVisibilityTests(TestCase):
    """Each salesperson sees only their own work; the Owner sees everyone's."""

    def setUp(self):
        self.owner = make_user("owner1", ROLE_OWNER)
        self.vishal = make_user("vishal", ROLE_SALES)
        self.laxman = make_user("laxman", ROLE_SALES)
        self.v, self.l, self.o = client_for(self.vishal), client_for(self.laxman), client_for(self.owner)
        self.company = Customer.objects.create(code="SHARED", name="Shared Customer Pvt Ltd")
        self.unit = Unit.objects.get_or_create(code="nos", defaults={"name": "Numbers"})[0]
        self.project = Project.objects.create(project_code="PRJ-S-1", title="Racks", customer=self.company, owner=self.owner)

    def _lead(self, client, title):
        res = client.post(
            "/api/sales/crm/leads/",
            {"title": title, "company": self.company.id, "estimated_value_inr": "100000.00", "stage": "New", "confirm_duplicate": True},
            format="json",
        )
        self.assertEqual(res.status_code, 201, res.data)
        return res.data

    def test_leads_followups_tasks_contacts_quotes_are_private(self):
        v_lead = self._lead(self.v, "Vishal's lead")
        l_lead = self._lead(self.l, "Laxman's lead")
        self.assertEqual(v_lead["assigned_to"], self.vishal.id)

        # Leads
        self.assertEqual([x["id"] for x in self.v.get("/api/sales/crm/leads/").data], [v_lead["id"]])
        self.assertEqual([x["id"] for x in self.l.get("/api/sales/crm/leads/").data], [l_lead["id"]])
        self.assertEqual(len(self.o.get("/api/sales/crm/leads/").data), 2)
        # Opening, editing or deleting someone else's lead looks like it doesn't exist.
        self.assertEqual(self.v.get(f"/api/sales/crm/leads/{l_lead['id']}/").status_code, 404)
        self.assertEqual(self.v.patch(f"/api/sales/crm/leads/{l_lead['id']}/", {"title": "x"}, format="json").status_code, 404)
        self.assertEqual(self.v.delete(f"/api/sales/crm/leads/{l_lead['id']}/").status_code, 404)

        # Follow-ups
        due = (timezone.localdate() + timedelta(days=1)).isoformat()
        self.v.post("/api/sales/crm/followups/", {"lead": v_lead["id"], "subject": "Call V", "due_date": due}, format="json")
        self.l.post("/api/sales/crm/followups/", {"lead": l_lead["id"], "subject": "Call L", "due_date": due}, format="json")
        self.assertEqual([f["subject"] for f in self.v.get("/api/sales/crm/followups/").data], ["Call V"])
        self.assertEqual(len(self.o.get("/api/sales/crm/followups/").data), 2)

        # Tasks
        self.l.post("/api/sales/crm/tasks/", {"title": "Laxman task"}, format="json")
        self.assertEqual(self.v.get("/api/sales/crm/tasks/").data, [])
        self.assertEqual(len(self.l.get("/api/sales/crm/tasks/").data), 1)

        # Contacts
        self.l.post("/api/sales/crm/contacts/", {"full_name": "Laxman Contact", "phone": "9000000001", "company": self.company.id}, format="json")
        self.assertEqual(self.v.get("/api/sales/crm/contacts/").data, [])
        self.assertEqual(len(self.o.get("/api/sales/crm/contacts/").data), 1)

        # Companies stay shared so nobody creates a duplicate customer.
        self.assertTrue(any(c["id"] == self.company.id for c in self.v.get("/api/masters/customers/").data))

        # Quotations
        q = self.l.post(
            "/api/sales/quotations/",
            {"lead": l_lead["id"], "project": self.project.id, "customer": self.company.id, "title": "L quote",
             "quantity": "1", "unit": self.unit.id, "selling_price_inr": "5000.00"},
            format="json",
        )
        self.assertEqual(q.status_code, 201, q.data)
        self.assertEqual(self.v.get("/api/sales/quotations/").data, [])
        self.assertEqual(self.v.post(f"/api/sales/quotations/{q.data['id']}/submit/", {}, format="json").status_code, 404)
        self.assertEqual(len(self.o.get("/api/sales/quotations/").data), 1)

        # Dashboard and trend only count your own leads.
        self.assertEqual(self.v.get("/api/sales/crm/dashboard/").data["kpis"]["total_leads"], 1)
        self.assertEqual(self.o.get("/api/sales/crm/dashboard/").data["kpis"]["total_leads"], 2)
        self.assertEqual(self.v.get("/api/sales/crm/dashboard/trend/?metric=leads&range=1m").data["totals"]["count"], 1)
        opts = self.v.get("/api/sales/crm/dashboard/").data["filter_options"]["salespeople"]
        self.assertEqual([p["id"] for p in opts], [self.vishal.id])

        # Search doesn't reveal a colleague's lead.
        found = self.v.get("/api/search/?q=Laxman").data["results"]
        self.assertFalse(any(r["type"] == "Lead" for r in found))

        # Activity log shows only your own actions.
        actors = {row["actor_username"] for row in self.v.get("/api/audit-logs/").data}
        self.assertEqual(actors, {"vishal"})

    def test_only_owner_can_assign_to_someone_else(self):
        res = self.v.post(
            "/api/sales/crm/leads/",
            {"title": "Sneaky", "company": self.company.id, "assigned_to": self.laxman.id},
            format="json",
        )
        self.assertEqual(res.status_code, 400)

        # The Owner hands a lead to Laxman; now Laxman sees it and Vishal doesn't.
        lead = self.o.post(
            "/api/sales/crm/leads/",
            {"title": "From owner", "company": self.company.id, "assigned_to": self.laxman.id},
            format="json",
        )
        self.assertEqual(lead.status_code, 201, lead.data)
        self.assertEqual(len(self.l.get("/api/sales/crm/leads/").data), 1)
        self.assertEqual(self.v.get("/api/sales/crm/leads/").data, [])

        # Vishal can't take it over.
        mine = self._lead(self.v, "Mine")
        res = self.v.patch(f"/api/sales/crm/leads/{mine['id']}/", {"assigned_to": self.laxman.id}, format="json")
        self.assertEqual(res.status_code, 400)
        # The Owner can move it.
        res = self.o.patch(f"/api/sales/crm/leads/{mine['id']}/", {"assigned_to": self.laxman.id}, format="json")
        self.assertEqual(res.status_code, 200, res.data)
