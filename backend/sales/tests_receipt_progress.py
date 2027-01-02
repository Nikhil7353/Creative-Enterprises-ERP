from django.contrib.auth.models import Group, User
from rest_framework.test import APIClient, APITestCase

from core.models import AuditLog, get_effective_today
from masters.models import Customer
from sales.models import Lead, SalesPaymentCollection
from sales.receipt_pdf import _so_far


class ReceiptAndProgressTests(APITestCase):
    def _client(self, name, role="Sales"):
        user = User.objects.create_user(name, password="x")
        user.groups.add(Group.objects.get_or_create(name=role)[0])
        client = APIClient()
        client.force_authenticate(user)
        return client, user

    def setUp(self):
        self.a, self.user = self._client("rp_a")
        self.b, _ = self._client("rp_b")
        self.company = Customer.objects.create(code="RPC", name="Receipt <Co> & Sons")
        self.lead = Lead.objects.create(lead_code="LD-RP", title="Rack", stage="Won", company=self.company, assigned_to=self.user,
                                        created_by=self.user, deal_value_inr=20000)

    def _pay(self, amount, **extra):
        return SalesPaymentCollection.objects.create(
            collection_number=f"PAY-RP-{amount}", customer=self.company, lead=self.lead, payment_type="Booking Advance", amount_inr=amount,
            payment_date=get_effective_today(), method="UPI", reference_no=f"R{amount}", recorded_by=self.user, **extra)

    def _receipt(self, client, payment):
        return client.get(f"/api/sales/crm/payments/{payment.id}/receipt/")

    def test_receipt_downloads_and_stays_private(self):
        first, second = self._pay(5000), self._pay(7000)
        for extra in ({}, {"lead": None}):
            SalesPaymentCollection.objects.filter(pk=first.pk).update(**extra or {"status": "Verified"})
            res = self._receipt(self.a, first)
            self.assertEqual((res.status_code, res["Content-Type"]), (200, "application/pdf"))
            self.assertTrue(b"".join(res.streaming_content).startswith(b"%PDF"))
        self.assertEqual(self._receipt(self.b, second).status_code, 404)

    def test_old_receipt_keeps_its_balance(self):
        first, second = self._pay(5000), self._pay(7000)
        self.assertEqual((_so_far(first), _so_far(second)), (5000, 12000))

    def test_letters_it_cannot_show_are_explained(self):
        Customer.objects.filter(pk=self.company.pk).update(name="मराठी")
        res = self._receipt(self.a, self._pay(100))
        self.assertEqual(res.status_code, 422)
        self.assertIn("English letters", res.json()["detail"])

    def test_payments_of_one_lead(self):
        self._pay(5000)
        rows = self.a.get("/api/sales/crm/payments/", {"lead": self.lead.id}).json()
        self.assertEqual(len(rows if isinstance(rows, list) else rows["results"]), 1)

    def test_progress_moves_and_is_logged(self):
        url = f"/api/sales/crm/leads/{self.lead.id}/"
        start = self.a.get(url).json()["work_progress"]
        self.assertEqual((start["step"], start["percent"], start["done"]), ("Order confirmed", 17, False))
        moved = self.a.post(f"{url}work_step/", {"step": "Production"}, format="json").json()["work_progress"]
        self.assertEqual((moved["percent"], moved["index"]), (50, 2))
        self.assertTrue(self.a.post(f"{url}work_step/", {"step": "Delivered"}, format="json").json()["work_progress"]["done"])
        self.assertEqual(AuditLog.objects.filter(action="CHANGE_WORK_STEP", entity_id=self.lead.id).count(), 2)
        self.assertEqual(self.a.post(f"{url}work_step/", {"step": "Nonsense"}, format="json").status_code, 400)
        self.assertEqual(self.b.post(f"{url}work_step/", {"step": "Ready"}, format="json").status_code, 404)

    def test_only_won_leads_have_progress(self):
        Lead.objects.filter(pk=self.lead.pk).update(stage="Negotiation")
        url = f"/api/sales/crm/leads/{self.lead.id}/"
        self.assertIsNone(self.a.get(url).json()["work_progress"])
        self.assertEqual(self.a.post(f"{url}work_step/", {"step": "Ready"}, format="json").status_code, 400)
