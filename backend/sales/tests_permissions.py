"""One salesperson must not be able to see, change or take over another's work, and Sales cannot change Owner decisions."""

from datetime import timedelta
from decimal import Decimal

from django.utils import timezone
from rest_framework.test import APITestCase

from core.models import ROLE_OWNER, ROLE_SALES, ROLE_STORES
from masters.models import Customer, Unit
from projects.models import Project
from sales.models import Lead, Quotation, SalesContact, SalesOrder, SalesTask
from sales.tests_scoping import client_for, make_user


class SalesPermissionTests(APITestCase):
    def setUp(self):
        self.owner = make_user("owner_p", ROLE_OWNER)
        self.vishal = make_user("vishal_p", ROLE_SALES)
        self.laxman = make_user("laxman_p", ROLE_SALES)
        self.stores = make_user("stores_p", ROLE_STORES)
        self.o, self.v, self.l, self.s = (client_for(u) for u in (self.owner, self.vishal, self.laxman, self.stores))
        self.company = Customer.objects.create(code="PERM", name="Perm Customer")
        self.unit = Unit.objects.get_or_create(code="nos", defaults={"name": "Numbers"})[0]
        self.project = Project.objects.create(project_code="PRJ-P-1", title="Racks", customer=self.company, owner=self.owner)
        self.v_contact = SalesContact.objects.create(full_name="Vishal Contact", phone="9811122233", created_by=self.vishal)
        self.v_lead = Lead.objects.create(lead_code="LD-P-1", title="V lead", company=self.company, assigned_to=self.vishal, created_by=self.vishal, contact=self.v_contact)
        self.l_lead = Lead.objects.create(lead_code="LD-P-2", title="L lead", company=self.company, assigned_to=self.laxman, created_by=self.laxman)
        self.quote = self._quote("QTN-P-1", Quotation.STATUS_ACCEPTED)
        self.tomorrow = (timezone.localdate() + timedelta(days=1)).isoformat()

    def _quote(self, number, status, **extra):
        return Quotation.objects.create(
            quote_number=number, project=self.project, customer=self.company, title="Rack", quantity=1, unit=self.unit,
            selling_price_inr=Decimal("70000"), status=status, created_by=self.vishal, **extra,
        )

    def test_orders_are_private_and_only_the_owner_changes_them(self):
        convert = f"/api/sales/quotations/{self.quote.id}/convert_to_order/"
        self.assertEqual(self.l.post(convert).status_code, 404)
        res = self.v.post(convert)
        self.assertEqual(res.status_code, 201, res.data)
        url = f"/api/sales/orders/{res.data['id']}/"
        self.assertEqual([len(c.get("/api/sales/orders/").data) for c in (self.v, self.l, self.o, self.s)], [1, 0, 1, 1])
        self.assertEqual(self.l.get(url).status_code, 404)
        for client in (self.v, self.l, self.s):
            self.assertEqual(client.patch(url, {"selling_price_inr": "1"}, format="json").status_code, 403)
            self.assertEqual(client.delete(url).status_code, 403)
        self.assertEqual(SalesOrder.objects.get().selling_price_inr, Decimal("70000"))
        self.assertEqual(self.o.patch(url, {"title": "Rack A"}, format="json").status_code, 200)

    def test_only_the_owner_sets_credit_and_deletes_companies(self):
        url = f"/api/masters/customers/{self.company.id}/"
        self.assertEqual(self.v.patch(url, {"credit_limit_inr": "900000"}, format="json").status_code, 400)
        self.assertEqual(self.v.patch(url, {"credit_limit_inr": "0.00", "city": "Nashik"}, format="json").status_code, 200)
        self.assertEqual(self.v.delete(url).status_code, 403)
        self.assertEqual(self.o.patch(url, {"credit_limit_inr": "900000"}, format="json").status_code, 200)
        new = {"code": "NEWCO", "name": "New Co", "credit_limit_inr": "0.00"}
        self.assertEqual(self.v.post("/api/masters/customers/", new, format="json").status_code, 201)

    def test_revision_values_are_checked(self):
        quote = self._quote("QTN-P-2", Quotation.STATUS_APPROVED, extra_lines=[{"description": "Transport", "amount": "5000.00"}])
        url = f"/api/sales/quotations/{quote.id}/create_revision/"
        for bad in ({"selling_price_inr": "abc"}, {"selling_price_inr": "4000"}, {"selling_price_inr": "-1"}, {"quantity": "0"}):
            self.assertEqual(self.v.post(url, bad, format="json").status_code, 400, bad)
        quote.refresh_from_db()
        self.assertEqual(quote.status, Quotation.STATUS_APPROVED)
        res = self.v.post(url, {"selling_price_inr": "65000"}, format="json")
        self.assertEqual((res.status_code, res.data["selling_price_inr"], res.data["status"], res.data["title"]), (201, "65000.00", "Draft", "Rack"))

    def test_colleagues_contacts_and_leads_cannot_be_linked(self):
        lead = {"title": "Mine", "company": self.company.id, "contact": self.v_contact.id}
        res = self.l.post("/api/sales/crm/leads/", lead, format="json")
        self.assertEqual(res.status_code, 400)
        self.assertNotIn("9811122233", str(res.data))
        mine = f"/api/sales/crm/leads/{self.l_lead.id}/"
        self.assertEqual(self.l.patch(mine, {"additional_contacts": [self.v_contact.id]}, format="json").status_code, 400)
        self.assertEqual(self.l.get(f"/api/sales/crm/contacts/{self.v_contact.id}/").status_code, 404)
        followup = {"lead": self.v_lead.id, "subject": "x", "due_date": self.tomorrow}
        self.assertEqual(self.l.post("/api/sales/crm/followups/", followup, format="json").status_code, 400)
        self.assertEqual(self.l.post("/api/sales/crm/tasks/", {"title": "x", "lead": self.v_lead.id}, format="json").status_code, 400)
        self.assertEqual(self.v.post("/api/sales/crm/followups/", followup, format="json").status_code, 201)

    def test_a_lead_given_by_the_owner_can_still_be_edited(self):
        self.o.patch(f"/api/sales/crm/leads/{self.v_lead.id}/", {"assigned_to": self.laxman.id}, format="json")
        url = f"/api/sales/crm/leads/{self.v_lead.id}/"
        self.assertEqual(self.l.patch(url, {"title": "Edited", "contact": self.v_contact.id}, format="json").status_code, 200)

    def test_only_the_owner_gives_work_to_others(self):
        followup = {"lead": self.v_lead.id, "subject": "x", "due_date": self.tomorrow, "assigned_to": self.laxman.id}
        self.assertEqual(self.v.post("/api/sales/crm/followups/", followup, format="json").status_code, 400)
        self.assertEqual(self.o.post("/api/sales/crm/followups/", followup, format="json").status_code, 201)
        task = SalesTask.objects.create(task_key="TSK-P-1", title="t", assignee=self.vishal, reporter=self.vishal)
        url = f"/api/sales/crm/tasks/{task.id}/"
        self.assertEqual(self.v.patch(url, {"assignee": self.laxman.id}, format="json").status_code, 400)
        self.assertEqual(self.v.patch(url, {"title": "t2"}, format="json").status_code, 200)
        self.assertEqual(self.o.patch(url, {"assignee": self.laxman.id}, format="json").status_code, 200)

    def test_quotation_maker_cannot_be_changed(self):
        draft = self._quote("QTN-P-3", Quotation.STATUS_DRAFT)
        self.v.patch(f"/api/sales/quotations/{draft.id}/", {"created_by": self.laxman.id}, format="json")
        draft.refresh_from_db()
        self.assertEqual(draft.created_by, self.vishal)

    def test_won_and_lost_leads_are_kept(self):
        Lead.objects.filter(pk=self.v_lead.pk).update(stage=Lead.STAGE_WON)
        url = f"/api/sales/crm/leads/{self.v_lead.id}/"
        self.assertEqual(self.v.delete(url).status_code, 400)
        self.assertEqual(self.o.delete(url).status_code, 204)
        self.assertEqual(self.l.delete(f"/api/sales/crm/leads/{self.l_lead.id}/").status_code, 204)
