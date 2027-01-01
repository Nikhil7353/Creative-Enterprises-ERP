from django.contrib.auth.models import Group, User
from rest_framework.test import APIClient, APITestCase

from core.models import get_effective_today
from masters.models import Customer
from sales.models import Lead


class PaymentShowsEverywhereTests(APITestCase):
    """A saved payment must never read as zero on another screen."""

    def _client(self, name, role):
        user = User.objects.create_user(name, password="x")
        user.groups.add(Group.objects.get_or_create(name=role)[0])
        client = APIClient()
        client.force_authenticate(user)
        return client, user

    def setUp(self):
        self.owner, self.owner_user = self._client("own_m", "Owner")
        self.rep, self.rep_user = self._client("rep_m", "Sales")
        self.other, self.other_user = self._client("oth_m", "Sales")
        self.company = Customer.objects.create(code="MNY", name="Money Co")
        self.before = self._dash(self.owner)
        self.lead = self._lead("LD-M-1", self.rep_user)

    def _lead(self, code, user, **extra):
        return Lead.objects.create(lead_code=code, title="Table", stage="Won", company=self.company, assigned_to=user, created_by=user, **extra)

    def _dash(self, client, **params):
        return {k: float(v) for k, v in client.get("/api/sales/crm/dashboard/", params).json()["kpis"].items() if k.endswith("_inr")}

    def _company(self, client):
        row = client.get(f"/api/masters/customers/{self.company.id}/").json()
        return [float(row[k]) for k in ("order_value_inr", "received_inr", "due_inr")]

    def _deal(self, client=None, **body):
        return (client or self.rep).post(f"/api/sales/crm/leads/{self.lead.id}/deal/", {
            "deal_value_inr": "15500", "advance_mode": "amount", "advance_asked_inr": "6490",
            "received": {"amount_inr": "6490", "method": "UPI", "reference_no": "M-1"}, **body}, format="json")

    def _pay(self, client, ref, lead=None, amount="5000"):
        return client.post("/api/sales/crm/payments/", {
            "customer": self.company.id, "lead": lead, "payment_type": "Booking Advance", "amount_inr": amount,
            "payment_date": get_effective_today().isoformat(), "method": "UPI", "reference_no": ref}, format="json")

    def test_deal_payment_shows_on_every_screen(self):
        self.assertEqual(self._deal().status_code, 200)
        self.assertEqual(self._company(self.rep), [15500, 6490, 9010])
        kpis = self.rep.get("/api/sales/crm/payments/overview/").json()["kpis"]
        self.assertEqual((kpis["sales_collections_inr"], kpis["order_value_inr"], kpis["open_receivables_inr"]), ("6490.00", "15500.00", "9010.00"))
        dash = self._dash(self.rep)
        self.assertEqual((dash["sales_collections_inr"], dash["open_receivables_inr"], dash["won_value_inr"]), (6490, 9010, 15500))
        self.assertEqual(self._dash(self.owner)["open_receivables_inr"] - self.before["open_receivables_inr"], 9010)
        self.assertEqual(self.rep.get(f"/api/sales/crm/leads/{self.lead.id}/").json()["value_inr"], "15500.00")

    def test_due_stays_the_same_when_the_period_has_no_payments(self):
        self._deal()
        dash = self._dash(self.rep, date_range="custom", date_from="2020-01-01", date_to="2020-01-02")
        self.assertEqual((dash["sales_collections_inr"], dash["open_receivables_inr"]), (0, 9010))

    def test_payment_typed_by_the_owner_counts_for_the_leads_salesperson(self):
        self.assertEqual(self._deal(self.owner).status_code, 200)
        self.assertEqual(self._dash(self.owner, assigned_to=self.rep_user.id)["sales_collections_inr"], 6490)
        self.assertEqual(self._dash(self.owner, assigned_to=self.owner_user.id)["sales_collections_inr"], 0)

    def test_salesperson_sees_only_their_own_money_on_a_shared_company(self):
        self._deal()
        self.assertEqual(self._company(self.other), [0, 0, 0])
        self.assertEqual(self._company(self.owner), [15500, 6490, 9010])

    def test_payment_without_a_lead_counts_and_can_be_linked(self):
        self._deal(received=None)
        before = self.owner.get("/api/admin/receivables/").json()["summary"]
        pid = self._pay(self.rep, "M-2").json()["id"]
        self.assertEqual(self._company(self.rep), [15500, 5000, 10500])
        after = self.owner.get("/api/admin/receivables/").json()["summary"]
        self.assertEqual(float(after["received_inr"]) - float(before["received_inr"]), 5000)
        self.assertEqual(float(after["unlinked_inr"]) - float(before["unlinked_inr"]), 5000)

        url = f"/api/sales/crm/payments/{pid}/link_lead/"
        theirs = self._lead("LD-M-2", self.other_user)
        self.assertEqual(self.other.post(url, {"lead": theirs.id}, format="json").status_code, 404)
        self.assertEqual(self.rep.post(url, {"lead": theirs.id}, format="json").status_code, 400)
        self.assertEqual(self.rep.post(url, {}, format="json").status_code, 400)
        self.assertEqual(self.rep.post(url, {"lead": self.lead.id}, format="json").status_code, 200)
        self.assertEqual(self.rep.get(f"/api/sales/crm/leads/{self.lead.id}/").json()["payment_summary"]["received_inr"], "5000.00")
        self.assertEqual(self.rep.post(url, {"lead": self.lead.id}, format="json").status_code, 400)
        self.assertEqual(self._company(self.rep), [15500, 5000, 10500])
