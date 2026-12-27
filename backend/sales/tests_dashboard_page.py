from datetime import timedelta
from decimal import Decimal

from django.test import TestCase
from django.utils import timezone

from core.models import ROLE_OWNER, ROLE_SALES, get_effective_today
from core.services import log_audit
from masters.models import Customer
from sales.models import FollowUp, Lead
from sales.tests_scoping import client_for, make_user

URL = "/api/sales/crm/dashboard/"


class DashboardPageTests(TestCase):
    """Activity privacy, Owner-only people reports, won deals by close date and the Today panel."""

    def setUp(self):
        self.owner = make_user("boss", ROLE_OWNER)
        self.vishal = make_user("vishal", ROLE_SALES)
        self.laxman = make_user("laxman", ROLE_SALES)
        self.v = client_for(self.vishal)
        self.o = client_for(self.owner)
        self.today = get_effective_today()
        self.company = Customer.objects.create(code="CU-D1", name="Chakan Works")
        self.lead = Lead.objects.create(lead_code="LD-D1", title="Trolleys", company=self.company, assigned_to=self.vishal,
                                        estimated_value_inr=Decimal("50000"))
        log_audit(actor=self.vishal, module="sales_crm", entity_type="Lead", entity_id=self.lead.id,
                  entity_label="LD-D1", action="UPDATE_LEAD", is_demo=False)
        log_audit(actor=self.laxman, module="sales_crm", entity_type="Lead", entity_id=self.lead.id,
                  entity_label="LD-D1", action="UPDATE_LEAD", is_demo=False)

    def test_salesperson_sees_only_own_activity(self):
        names = {row["actor_username"] for row in self.v.get(URL).json()["recent_logs"]}
        self.assertEqual(names, {"vishal"})
        owner_names = {row["actor_username"] for row in self.o.get(URL).json()["recent_logs"]}
        self.assertTrue({"vishal", "laxman"} <= owner_names)

    def test_people_reports_are_owner_only(self):
        FollowUp.objects.create(lead=self.lead, company=self.company, subject="Call back", due_date=self.today,
                                assigned_to=self.vishal)
        sales = self.v.get(URL).json()["reports"]
        self.assertEqual(sales["followup_by_person"], [])
        self.assertEqual(sales["activity_by_person"], [])
        owner = self.o.get(URL).json()["reports"]
        self.assertTrue(owner["followup_by_person"])

    def test_won_counts_by_close_date(self):
        long_ago = timezone.now() - timedelta(days=70)
        Lead.objects.create(lead_code="LD-D2", title="Won now", company=self.company, assigned_to=self.vishal,
                            stage=Lead.STAGE_WON, actual_close_date=self.today, estimated_value_inr=Decimal("215000"),
                            created_at=long_ago)
        Lead.objects.create(lead_code="LD-D3", title="Won earlier", company=self.company, assigned_to=self.vishal,
                            stage=Lead.STAGE_WON, actual_close_date=self.today - timedelta(days=60),
                            estimated_value_inr=Decimal("99000"), created_at=long_ago)
        data = self.v.get(URL, {"date_range": "this_month"}).json()
        self.assertEqual(data["summary_strip"]["won"]["count"], 1)
        self.assertEqual(data["summary_strip"]["won"]["value_inr"], "215000.00")
        won_row = next(s for s in data["stage_breakdown"] if s["stage"] == Lead.STAGE_WON)
        self.assertEqual(won_row["count"], 1)
        self.assertEqual(self.v.get(URL).json()["summary_strip"]["won"]["count"], 2)

    def test_today_panel(self):
        FollowUp.objects.create(lead=self.lead, company=self.company, subject="Old call", due_date=self.today - timedelta(days=5),
                                assigned_to=self.vishal)
        FollowUp.objects.create(lead=self.lead, company=self.company, subject="Today call", due_date=self.today,
                                assigned_to=self.vishal)
        today = self.v.get(URL, {"company": self.company.id}).json()["today"]
        self.assertEqual(today["overdue_followups"], 1)
        self.assertEqual(today["oldest_overdue"]["days_late"], 5)
        self.assertEqual(today["oldest_overdue"]["lead"], self.lead.id)
        self.assertEqual(today["due_today_followups"], 1)
        self.assertEqual(today["quotations_waiting"], 0)
        # Laxman has none of Vishal's follow-ups.
        self.assertEqual(client_for(self.laxman).get(URL).json()["today"]["overdue_followups"], 0)
