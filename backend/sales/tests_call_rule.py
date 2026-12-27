from datetime import timedelta

from django.test import TestCase

from core.models import ROLE_SALES, get_effective_today
from masters.models import Customer

from .models import FollowUp, Lead
from .tests_scoping import client_for, make_user


class ThreeCallRuleTests(TestCase):
    """After 3 completed calls with no stage change the salesperson is asked to move the lead to Lost."""

    def setUp(self):
        self.user = make_user("vishal", ROLE_SALES)
        self.c = client_for(self.user)
        company = Customer.objects.create(code="CUST-T2", name="Call Works", company_type="Industrial")
        self.lead = self.c.post("/api/sales/crm/leads/", {"title": "Racks", "company": company.id, "contact_name": "A", "source": "Cold Call"}, format="json").data
        self.today = get_effective_today()

    def call(self, kind="Call", days=1):
        fu = self.c.post("/api/sales/crm/followups/", {
            "lead": self.lead["id"], "followup_type": kind, "subject": "Call buyer",
            "due_date": (self.today + timedelta(days=days)).isoformat(),
        }, format="json").data
        return self.c.post(f"/api/sales/crm/followups/{fu['id']}/complete/", {"outcome": "No answer"}, format="json")

    def calls(self):
        return self.c.get(f"/api/sales/crm/leads/{self.lead['id']}/").data["call_attempts"]["count"]

    def test_prompt_after_third_call_only(self):
        self.assertIsNone(self.call().data["suggest_lost"])
        self.assertIsNone(self.call("WhatsApp").data["suggest_lost"])  # not a call
        self.assertIsNone(self.call().data["suggest_lost"])
        self.assertEqual(self.calls(), 2)
        res = self.call()
        self.assertEqual(res.data["suggest_lost"]["calls"], 3)
        self.assertEqual(Lead.objects.get(pk=self.lead["id"]).stage, "New")  # nothing moves on its own

    def test_stage_change_and_keep_open_reset_the_count(self):
        self.call(); self.call()
        self.c.post(f"/api/sales/crm/leads/{self.lead['id']}/change_stage/", {"stage": "Contacted"}, format="json")
        self.assertEqual(self.calls(), 0)
        self.call(); self.call()
        self.assertIsNotNone(self.call().data["suggest_lost"])
        res = self.c.post(f"/api/sales/crm/leads/{self.lead['id']}/keep_open/", {"note": "Buyer travelling"}, format="json")
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.data["call_attempts"]["count"], 0)
        res = self.c.post(f"/api/sales/crm/leads/{self.lead['id']}/change_stage/", {"stage": "Lost", "lost_reason": "No response after 3 call follow-ups"}, format="json")
        self.assertEqual(res.data["stage"], "Lost")
        self.assertEqual(self.c.post(f"/api/sales/crm/leads/{self.lead['id']}/keep_open/").status_code, 400)

    def test_completed_follow_up_is_final_and_next_date_refreshes(self):
        fu = self.c.post("/api/sales/crm/followups/", {"lead": self.lead["id"], "followup_type": "Call", "subject": "x",
                         "due_date": (self.today + timedelta(days=2)).isoformat()}, format="json").data
        self.c.post(f"/api/sales/crm/followups/{fu['id']}/complete/", {"outcome": "done"}, format="json")
        self.assertIsNone(Lead.objects.get(pk=self.lead["id"]).next_followup_date)
        self.assertEqual(self.c.post(f"/api/sales/crm/followups/{fu['id']}/complete/", {"outcome": "again"}, format="json").status_code, 400)
        r = self.c.post(f"/api/sales/crm/followups/{fu['id']}/reschedule/", {"due_date": (self.today + timedelta(days=5)).isoformat()}, format="json")
        self.assertEqual(r.status_code, 400)
        self.assertEqual(FollowUp.objects.get(pk=fu["id"]).status, "Completed")
