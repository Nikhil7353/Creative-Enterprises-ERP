from datetime import timedelta

from django.test import TestCase
from django.utils import timezone

from core.models import ROLE_OWNER, ROLE_SALES, AuditLog
from core.services import log_audit
from masters.models import Customer
from sales.models import FollowUp, Lead
from sales.tests_scoping import client_for, make_user


class ActivityPageTests(TestCase):
    """The Activity page: real names, links to the record, paging, date filters and the Owner seeing everything."""

    def setUp(self):
        self.owner = make_user("boss", ROLE_OWNER)
        self.owner.first_name, self.owner.last_name = "Sandeep", "Phadatare"
        self.owner.save()
        self.vishal = make_user("vishal", ROLE_SALES)
        self.vishal.first_name, self.vishal.last_name = "Vishal", "Rathod"
        self.vishal.save()
        self.laxman = make_user("laxman", ROLE_SALES)
        self.o, self.v = client_for(self.owner), client_for(self.vishal)
        company = Customer.objects.create(code="CU-1", name="Chakan Works")
        self.lead = Lead.objects.create(lead_code="LD-T1", title="40 trolleys", company=company, assigned_to=self.vishal)
        self.other_lead = Lead.objects.create(lead_code="LD-T2", title="Racks", company=company, assigned_to=self.laxman)
        self.followup = FollowUp.objects.create(lead=self.lead, subject="Call back", due_date=timezone.localdate(), assigned_to=self.vishal)

        log_audit(actor=self.vishal, module="sales_crm", entity_type="Lead", entity_id=self.lead.id,
                  entity_label="LD-T1 — 40 trolleys", action="CREATE_LEAD", new_state="New", is_demo=False)
        log_audit(actor=self.vishal, module="sales_crm", entity_type="FollowUp", entity_id=self.followup.id,
                  entity_label="Call back", action="SCHEDULE_FOLLOWUP", new_state="Pending", is_demo=False)
        log_audit(actor=self.laxman, module="sales_crm", entity_type="Lead", entity_id=self.other_lead.id,
                  entity_label="LD-T2 — Racks", action="CREATE_LEAD", is_demo=False)
        log_audit(actor=self.owner, module="admin", entity_type="User", entity_id=self.laxman.id,
                  entity_label="laxman", action="UPDATE_USER", new_state="roles: Sales", is_demo=False)
        old = log_audit(actor=self.vishal, module="sales", entity_type="Quotation", entity_id=1,
                        entity_label="QTN-1", action="CREATE_QUOTATION", is_demo=False)
        AuditLog.objects.filter(pk=old.pk).update(timestamp=timezone.now() - timedelta(days=40))

    def test_owner_sees_everyone_including_admin_changes(self):
        rows = self.o.get("/api/audit-logs/").data
        self.assertEqual({r["action"] for r in rows}, {"CREATE_LEAD", "SCHEDULE_FOLLOWUP", "UPDATE_USER", "CREATE_QUOTATION"})
        self.assertEqual(len(rows), 5)

    def test_salesperson_sees_only_their_own(self):
        rows = self.v.get("/api/audit-logs/").data
        self.assertEqual({r["actor_name"] for r in rows}, {"Vishal Rathod"})
        self.assertEqual(len(rows), 3)

    def test_names_and_links(self):
        rows = {r["action"]: r for r in self.o.get("/api/audit-logs/").data}
        self.assertEqual(rows["UPDATE_USER"]["actor_name"], "Sandeep Phadatare")
        self.assertEqual(rows["UPDATE_USER"]["link"], "/admin/users")
        self.assertEqual(rows["SCHEDULE_FOLLOWUP"]["link"], f"/sales/leads?lead={self.lead.id}")
        self.assertEqual(rows["CREATE_QUOTATION"]["link"], "/sales/quotations?quote=1")

    def test_paging_filters_and_person(self):
        first = self.o.get("/api/audit-logs/?limit=2").data
        rest = self.o.get("/api/audit-logs/?limit=2&offset=2").data
        self.assertEqual(len(first), 2)
        self.assertEqual(len(rest), 2)
        self.assertFalse({r["id"] for r in first} & {r["id"] for r in rest})
        since = (timezone.localdate() - timedelta(days=7)).isoformat()
        self.assertNotIn("CREATE_QUOTATION", {r["action"] for r in self.o.get(f"/api/audit-logs/?date_from={since}").data})
        by_laxman = self.o.get(f"/api/audit-logs/?actor={self.laxman.id}").data
        self.assertEqual([r["entity_label"] for r in by_laxman], ["LD-T2 — Racks"])
        self.assertEqual(self.o.get("/api/audit-logs/?date_from=yesterday").status_code, 400)

    def test_overview_counts_and_people(self):
        owner_view = self.o.get("/api/audit-logs/overview/").data
        self.assertEqual(owner_view["today"], 4)
        self.assertIn("Vishal Rathod", [p["name"] for p in owner_view["people"]])
        self.assertIn("User", owner_view["types"])
        sales_view = self.v.get("/api/audit-logs/overview/").data
        self.assertEqual([p["name"] for p in sales_view["people"]], ["Vishal Rathod"])
        self.assertEqual(sales_view["today"], 2)

    def test_logged_visit_can_be_filed_on_a_lead(self):
        res = self.v.post("/api/sales/crm/activity-note/", {
            "activity_type": "Field Visit", "subject": "Showed the trolley sample", "lead": self.lead.id,
        }, format="json")
        self.assertEqual(res.status_code, 201, res.data)
        self.assertEqual(res.data["entity_type"], "Lead")
        self.assertEqual(res.data["link"], f"/sales/leads?lead={self.lead.id}")
        history = self.v.get(f"/api/sales/crm/leads/{self.lead.id}/activity/").data
        self.assertIn("FIELD_VISIT", [r["action"] for r in history])

    def test_cannot_file_on_someone_elses_lead(self):
        res = self.v.post("/api/sales/crm/activity-note/", {
            "activity_type": "Cold Call", "subject": "Called", "lead": self.other_lead.id,
        }, format="json")
        self.assertEqual(res.status_code, 400)
        self.assertIn("lead", res.data)

    def test_numbered_pages_with_total(self):
        first = self.o.get("/api/audit-logs/?page=1&page_size=2").data
        self.assertEqual((first["count"], first["page"], first["pages"]), (5, 1, 3))
        self.assertEqual(len(first["results"]), 2)
        last = self.o.get("/api/audit-logs/?page=9&page_size=2").data
        self.assertEqual(last["page"], 3)
        self.assertEqual(len(last["results"]), 1)
