from datetime import timedelta

from django.test import TestCase

from core.models import AuditLog, Notification, ROLE_OWNER, ROLE_SALES, get_effective_today
from masters.models import Customer, Unit
from projects.models import Project
from sales.models import Lead, Quotation
from sales.tests_scoping import client_for, make_user


class QuotationPageRulesTests(TestCase):
    """Delete, revise, lead and date rules behind the Quotations page."""

    def setUp(self):
        self.owner = make_user("boss", ROLE_OWNER)
        self.vishal = make_user("vishal", ROLE_SALES)
        self.laxman = make_user("laxman", ROLE_SALES)
        self.v = client_for(self.vishal)
        self.l = client_for(self.laxman)
        self.o = client_for(self.owner)
        self.unit = Unit.objects.first() or Unit.objects.create(code="NOS", name="Numbers")
        self.chakan = Customer.objects.create(code="CU-1", name="Chakan Works")
        self.aundh = Customer.objects.create(code="CU-2", name="Aundh Kitchens")
        self.project = Project.objects.create(project_code="PRJ-Q-1", title="Trolleys", customer=self.chakan, owner=self.owner)
        self.other_project = Project.objects.create(project_code="PRJ-Q-2", title="Racks", customer=self.aundh, owner=self.owner)
        self.lead = Lead.objects.create(lead_code="LD-Q1", title="Trolleys", company=self.chakan, assigned_to=self.vishal)
        self.aundh_lead = Lead.objects.create(lead_code="LD-Q2", title="Racks", company=self.aundh, assigned_to=self.vishal)
        self.laxmans_lead = Lead.objects.create(lead_code="LD-Q3", title="Bins", company=self.chakan, assigned_to=self.laxman)

    def body(self, **extra):
        body = {
            "project": self.project.id, "customer": self.chakan.id, "title": "Wire-mesh trolley",
            "quantity": "2.000", "unit": self.unit.id, "selling_price_inr": "20000.00",
        }
        body.update(extra)
        return body

    def create(self, client=None, **extra):
        return (client or self.v).post("/api/sales/quotations/", self.body(**extra), format="json")

    def approved(self):
        quote_id = self.create().data["id"]
        self.v.post(f"/api/sales/quotations/{quote_id}/submit/", {}, format="json")
        self.o.post(f"/api/sales/quotations/{quote_id}/approve/", {}, format="json")
        return quote_id

    # Lead, project and date checks
    def test_lead_is_saved_when_it_matches(self):
        res = self.create(lead=self.lead.id)
        self.assertEqual(res.status_code, 201, res.data)
        self.assertEqual(res.data["lead_code"], "LD-Q1")

    def test_lead_must_be_for_the_same_company(self):
        res = self.create(lead=self.aundh_lead.id)
        self.assertEqual(res.status_code, 400)
        self.assertIn("Aundh Kitchens", str(res.data["lead"]))

    def test_cannot_use_someone_elses_lead(self):
        res = self.create(lead=self.laxmans_lead.id)
        self.assertEqual(res.status_code, 400)
        self.assertIn("lead", res.data)
        self.assertEqual(self.create(client=self.o, lead=self.laxmans_lead.id).status_code, 201)

    def test_project_must_belong_to_the_customer(self):
        res = self.create(project=self.other_project.id)
        self.assertEqual(res.status_code, 400)
        self.assertIn("project", res.data)

    def test_no_past_delivery_date(self):
        res = self.create(promised_delivery_date=(get_effective_today() - timedelta(days=1)).isoformat())
        self.assertEqual(res.status_code, 400)
        self.assertIn("promised_delivery_date", res.data)
        self.assertEqual(self.create(promised_delivery_date=get_effective_today().isoformat()).status_code, 201)

    # Delete
    def test_creator_can_delete_a_fresh_draft(self):
        quote_id = self.create().data["id"]
        res = self.v.delete(f"/api/sales/quotations/{quote_id}/")
        self.assertEqual(res.status_code, 204)
        self.assertFalse(Quotation.objects.filter(pk=quote_id).exists())
        self.assertTrue(AuditLog.objects.filter(action="DELETE_QUOTATION", entity_id=str(quote_id)).exists())

    def test_sent_back_draft_cannot_be_deleted_by_sales_but_owner_can(self):
        quote_id = self.create().data["id"]
        self.v.post(f"/api/sales/quotations/{quote_id}/submit/", {}, format="json")
        self.o.post(f"/api/sales/quotations/{quote_id}/reject/", {"reason": "Add powder coating"}, format="json")
        self.assertEqual(self.v.delete(f"/api/sales/quotations/{quote_id}/").status_code, 400)
        self.assertEqual(self.o.delete(f"/api/sales/quotations/{quote_id}/").status_code, 204)

    def test_other_salesperson_cannot_delete(self):
        quote_id = self.create(lead=self.laxmans_lead.id, client=self.o).data["id"]
        # Laxman sees it through his lead, but he did not make it.
        self.assertEqual(self.l.delete(f"/api/sales/quotations/{quote_id}/").status_code, 403)

    def test_approved_cannot_be_deleted(self):
        quote_id = self.approved()
        self.assertEqual(self.o.delete(f"/api/sales/quotations/{quote_id}/").status_code, 400)

    # Revise
    def test_revise_approved_makes_a_new_draft_version(self):
        quote_id = self.approved()
        res = self.v.post(f"/api/sales/quotations/{quote_id}/create_revision/", {}, format="json")
        self.assertEqual(res.status_code, 201, res.data)
        self.assertEqual(res.data["version"], 2)
        self.assertEqual(res.data["status"], Quotation.STATUS_DRAFT)
        self.assertEqual(Quotation.objects.get(pk=quote_id).status, Quotation.STATUS_SUPERSEDED)
        # The old version cannot be revised again.
        again = self.v.post(f"/api/sales/quotations/{quote_id}/create_revision/", {}, format="json")
        self.assertEqual(again.status_code, 400)

    def test_draft_cannot_be_revised(self):
        quote_id = self.create().data["id"]
        res = self.v.post(f"/api/sales/quotations/{quote_id}/create_revision/", {}, format="json")
        self.assertEqual(res.status_code, 400)

    def test_approval_notice_opens_the_quotation(self):
        quote_id = self.approved()
        note = Notification.objects.filter(recipient=self.vishal, entity_id=quote_id).latest("id")
        self.assertEqual(note.link_path, f"/sales/quotations?quote={quote_id}")
