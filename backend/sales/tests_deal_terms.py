from datetime import timedelta

from django.test import TestCase

from core.models import ROLE_SALES, get_effective_today
from masters.models import Customer

from .models import Lead, SalesPaymentCollection
from .tests_scoping import client_for, make_user


class DealTermsTests(TestCase):
    """Deal value, advance asked (% or ₹) and advance received from the Change Stage form."""

    def setUp(self):
        self.user = make_user("vishal", ROLE_SALES)
        self.c = client_for(self.user)
        self.company = Customer.objects.create(code="CUST-T3", name="Deal Works", company_type="Industrial")
        self.lead = self.c.post("/api/sales/crm/leads/", {"title": "Pallet trucks", "company": self.company.id, "contact_name": "A",
                                "source": "Referral", "estimated_value_inr": "215000"}, format="json").data
        self.url = f"/api/sales/crm/leads/{self.lead['id']}/change_stage/"

    def test_percent_advance_then_won_with_payment(self):
        res = self.c.post(self.url, {"stage": "Negotiation", "deal": {"deal_value_inr": "200000", "advance_mode": "percent", "advance_percent": "30"}}, format="json")
        self.assertEqual(res.status_code, 200, res.data)
        s = res.data["payment_summary"]
        self.assertEqual((s["advance_asked_inr"], s["remaining_inr"]), ("60000.00", "200000.00"))

        res = self.c.post(self.url, {"stage": "Won", "deal": {"received": {"amount_inr": "60000", "method": "UPI", "reference_no": "UPI-77"}}}, format="json")
        self.assertEqual(res.status_code, 200, res.data)
        s = res.data["payment_summary"]
        self.assertEqual((s["received_inr"], s["remaining_inr"], s["advance_due_inr"], s["paid_percent"]), ("60000.00", "140000.00", "0.00", 30.0))
        pay = SalesPaymentCollection.objects.get(lead_id=self.lead["id"])
        self.assertEqual((pay.status, pay.customer_id, pay.recorded_by), ("Pending Verification", self.company.id, self.user))

    def test_amount_advance_works_out_percent(self):
        res = self.c.post(f"/api/sales/crm/leads/{self.lead['id']}/deal/", {"deal_value_inr": "215000", "advance_mode": "amount", "advance_asked_inr": "107500"}, format="json")
        self.assertEqual(res.status_code, 200, res.data)
        self.assertEqual(res.data["payment_summary"]["advance_percent"], "50.00")

    def test_rejects_bad_terms_and_keeps_stage(self):
        cases = [
            ({"deal_value_inr": "-5"}, "deal_value_inr"),
            ({"deal_value_inr": "100000", "advance_mode": "percent", "advance_percent": "120"}, "advance_percent"),
            ({"deal_value_inr": "100000", "advance_mode": "amount", "advance_asked_inr": "150000"}, "advance_asked_inr"),
            ({"deal_value_inr": "100000", "received": {"amount_inr": "120000", "method": "UPI", "reference_no": "X1"}}, "received_amount_inr"),
            ({"deal_value_inr": "100000", "received": {"amount_inr": "1000", "method": "NEFT", "paid_to": ""}}, "paid_to"),
            ({"deal_value_inr": "100000", "received": {"amount_inr": "1000", "method": "Cash",
              "payment_date": (get_effective_today() + timedelta(days=3)).isoformat()}}, "received_payment_date"),
        ]
        for deal, field in cases:
            res = self.c.post(self.url, {"stage": "Won", "deal": deal}, format="json")
            self.assertEqual(res.status_code, 400, (deal, res.data))
            self.assertIn(field, res.data)
        self.assertEqual(Lead.objects.get(pk=self.lead["id"]).stage, "New")  # nothing saved
        self.assertFalse(SalesPaymentCollection.objects.exists())

    def test_duplicate_reference_refused(self):
        body = {"stage": "Won", "deal": {"deal_value_inr": "100000", "received": {"amount_inr": "1000", "method": "UPI", "reference_no": "UTR-9"}}}
        self.assertEqual(self.c.post(self.url, body, format="json").status_code, 200)
        again = self.c.post(f"/api/sales/crm/leads/{self.lead['id']}/deal/", {"received": {"amount_inr": "500", "method": "UPI", "reference_no": "utr-9"}}, format="json")
        self.assertEqual(again.status_code, 400)
