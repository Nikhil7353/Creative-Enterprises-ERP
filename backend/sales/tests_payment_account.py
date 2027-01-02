from django.contrib.auth.models import Group, User
from rest_framework.test import APIClient, APITestCase

from core.models import AuditLog, get_effective_today
from masters.models import Customer
from sales.models import Lead, SalesPaymentCollection

URL = "/api/sales/crm/payments/"


class PaymentAccountTests(APITestCase):
    def _client(self, name, role):
        user = User.objects.create_user(name, password="x")
        user.groups.add(Group.objects.get_or_create(name=role)[0])
        client = APIClient()
        client.force_authenticate(user)
        return client, user

    def setUp(self):
        self.owner, _ = self._client("pa_owner", "Owner")
        self.rep, self.user = self._client("pa_rep", "Sales")
        self.other, _ = self._client("pa_other", "Sales")
        self.company = Customer.objects.create(code="PAC", name="Pay Co")
        self.lead = Lead.objects.create(lead_code="LD-PA", title="Rack", stage="Won", company=self.company, assigned_to=self.user, created_by=self.user)

    def _deal(self, **received):
        return self.rep.post(f"/api/sales/crm/leads/{self.lead.id}/deal/", {
            "deal_value_inr": "50000", "received": {"amount_inr": "1000", "method": "UPI", "paid_to": "Vishal Rathod", **received}}, format="json")

    def _pay(self, **extra):
        return self.rep.post(URL, {
            "customer": self.company.id, "lead": self.lead.id, "payment_type": "Booking Advance", "amount_inr": "2000",
            "payment_date": get_effective_today().isoformat(), "method": "UPI", "paid_to": "Vishal Rathod", **extra}, format="json")

    def test_reference_is_optional_and_app_and_name_are_kept(self):
        res = self._deal(upi_app="PhonePe")
        self.assertEqual(res.status_code, 200, res.json())
        row = res.json()["payment_summary"]["payments"][0]
        self.assertEqual((row["method"], row["paid_to"], row["reference_no"]), ("UPI (PhonePe)", "Vishal Rathod", ""))
        res = self._pay(upi_app="Google Pay")
        self.assertEqual((res.status_code, res.json()["method_label"], res.json()["paid_to"]), (201, "UPI (Google Pay)", "Vishal Rathod"))
        pending = self.owner.get("/api/admin/receivables/").json()["pending"]
        self.assertIn("Vishal Rathod", [p["paid_to"] for p in pending])

    def test_same_payment_without_reference_is_not_saved_twice(self):
        self.assertEqual(self._deal().status_code, 200)
        self.assertIn("already recorded", self._deal().json()["received_reference_no"])
        self.assertEqual(self._deal(reference_no="A1").status_code, 200)
        self.assertEqual(self._pay().status_code, 201)
        self.assertIn("already recorded", str(self._pay().json()["reference_no"]))
        self.assertEqual(self._pay(amount_inr="2001").status_code, 201)

    def test_name_is_needed_and_never_an_account_number(self):
        for client_call, name in ((self._deal, ""), (self._pay, "  "), (self._deal, "HDFC 50100234567890"), (self._pay, "9876543210")):
            res = client_call(paid_to=name)
            self.assertEqual(res.status_code, 400, name)
            self.assertIn("paid_to", res.json())
        self.assertEqual(SalesPaymentCollection.objects.filter(customer=self.company).count(), 0)

    def test_one_spelling_and_a_list_to_pick_from(self):
        self._pay()
        self.assertEqual(self._pay(amount_inr="1", paid_to="vishal   RATHOD").json()["paid_to"], "Vishal Rathod")
        self.assertIn("Vishal Rathod", self.other.get(f"{URL}accounts/").json()["names"])

    def test_app_only_for_upi(self):
        self.assertEqual(self._pay(method="NEFT", upi_app="Paytm").json()["upi_app"], "")
        self.assertEqual(self._pay(amount_inr="3", upi_app="Nonsense").status_code, 400)

    def test_reference_can_be_added_until_verified(self):
        pid = self._pay().json()["id"]
        url = f"{URL}{pid}/details/"
        body = {"reference_no": "UPI-77", "upi_app": "Paytm", "paid_to": "Laxman"}
        self.assertEqual(self.other.post(url, body, format="json").status_code, 404)
        res = self.rep.post(url, body, format="json").json()
        self.assertEqual((res["reference_no"], res["method_label"], res["paid_to"]), ("UPI-77", "UPI (Paytm)", "Laxman"))
        self.assertTrue(AuditLog.objects.filter(action="EDIT_PAYMENT_DETAILS", entity_id=pid).exists())
        other = self._pay(amount_inr="9").json()["id"]
        self.assertEqual(self.rep.post(f"{URL}{other}/details/", body, format="json").status_code, 400)
        SalesPaymentCollection.objects.filter(pk=pid).update(status="Verified")
        self.assertEqual(self.rep.post(url, body, format="json").status_code, 400)
        self.assertEqual(self.owner.post(url, {**body, "reference_no": "UPI-78"}, format="json").status_code, 200)
