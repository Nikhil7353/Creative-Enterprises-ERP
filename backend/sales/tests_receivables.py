from django.test import TestCase

from core.models import ROLE_OWNER, ROLE_SALES, Notification
from masters.models import Customer

from .models import SalesPaymentCollection
from .tests_scoping import client_for, make_user


class ReceivablesTests(TestCase):
    def setUp(self):
        self.owner = make_user("owner1", ROLE_OWNER)
        self.vishal = make_user("vishal", ROLE_SALES)
        self.o, self.v = client_for(self.owner), client_for(self.vishal)
        self.company = Customer.objects.create(code="CUST-T4", name="Recv Works", company_type="Industrial")
        self.lead = self.v.post("/api/sales/crm/leads/", {"title": "Racks", "company": self.company.id, "contact_name": "A", "source": "Referral"}, format="json").data
        self.v.post(f"/api/sales/crm/leads/{self.lead['id']}/change_stage/", {"stage": "Won", "deal": {
            "deal_value_inr": "100000", "advance_mode": "percent", "advance_percent": "50",
            "received": {"amount_inr": "30000", "method": "UPI", "reference_no": "UPI-1"}}}, format="json")

    def test_owner_sees_totals_and_verifies(self):
        self.assertEqual(self.v.get("/api/admin/receivables/").status_code, 403)
        data = self.o.get("/api/admin/receivables/").data
        s = data["summary"]
        self.assertEqual((s["deal_value_inr"], s["received_inr"], s["remaining_inr"], s["advance_due_inr"], s["pending_count"]),
                         ("100000.00", "30000.00", "70000.00", "20000.00", 1))
        self.assertEqual(data["deals"][0]["age_bucket"], "0–30 days")
        pid = data["pending"][0]["id"]
        self.assertEqual(self.v.post(f"/api/admin/receivables/payments/{pid}/verify/").status_code, 403)
        res = self.o.post(f"/api/admin/receivables/payments/{pid}/verify/", {"note": "Seen in bank"}, format="json")
        self.assertEqual(res.status_code, 200)
        self.assertEqual(SalesPaymentCollection.objects.get(pk=pid).status, "Verified")
        self.assertTrue(Notification.objects.filter(recipient=self.vishal, title__startswith="Payment verified").exists())
        self.assertEqual(self.o.post(f"/api/admin/receivables/payments/{pid}/verify/").status_code, 400)
        self.assertEqual(self.o.get("/api/admin/approvals/count/").data["payments_pending"], 0)

    def test_sales_cannot_self_verify_or_delete(self):
        res = self.v.post("/api/sales/crm/payments/", {"customer": self.company.id, "amount_inr": "500", "method": "Cash", "status": "Verified"}, format="json")
        self.assertEqual(res.status_code, 201, res.data)
        self.assertEqual(res.data["status"], "Pending Verification")
        self.assertEqual(self.v.delete(f"/api/sales/crm/payments/{res.data['id']}/").status_code, 403)
        self.assertEqual(self.v.patch(f"/api/sales/crm/payments/{res.data['id']}/", {"status": "Verified"}, format="json").status_code, 403)
