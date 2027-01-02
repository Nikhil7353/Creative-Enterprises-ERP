from datetime import timedelta

from django.contrib.auth.models import Group, User
from rest_framework.test import APIClient, APITestCase

from core.models import get_effective_today
from sales.models import Lead, SalesTarget

URL = "/api/sales/crm/team-target/"


class TeamTargetTests(APITestCase):
    def _client(self, name, role):
        user = User.objects.create_user(name, password="x", first_name=name.title())
        user.groups.add(Group.objects.get_or_create(name=role)[0])
        client = APIClient()
        client.force_authenticate(user)
        return client, user

    def setUp(self):
        SalesTarget.objects.all().delete()
        self.owner, _ = self._client("ttowner", "Owner")
        self.a, self.user_a = self._client("ttvishal", "Sales")
        self.b, self.user_b = self._client("ttlaxman", "Sales")
        self.today = get_effective_today()
        self.n = 0

    def _lead(self, user, value, stage="Won", closed=None, **extra):
        self.n += 1
        return Lead.objects.create(
            lead_code=f"LD-TT-{self.n}", title="Secret customer job", stage=stage, assigned_to=user, created_by=user,
            estimated_value_inr=value, actual_close_date=closed or (self.today if stage == "Won" else None), **extra)

    def _row(self, data, user):
        return next(p for p in data["people"] if p["user_id"] == user.id)

    def test_amount_leads_and_percent_for_each_person(self):
        self.owner.post(URL, {"amount_inr": "700000"}, format="json")
        for _ in range(5):
            self._lead(self.user_a, 80000)
        self._lead(self.user_a, 1, deal_value_inr=100000)  # the agreed deal value counts, not the estimate
        for _ in range(7):
            self._lead(self.user_b, 100000)
        self._lead(self.user_b, 999999, stage="Negotiation")
        data = self.a.get(URL).json()
        a, b = self._row(data, self.user_a), self._row(data, self.user_b)
        self.assertEqual((a["amount_inr"], a["count"], a["percent"]), ("500000.00", 6, 71))
        self.assertEqual((b["amount_inr"], b["count"], b["percent"]), ("700000.00", 7, 100))
        self.assertEqual((len(a["points"]), a["points"][-1]["amount"]), (self.today.day, 500000.0))
        self.assertNotIn("Secret", str(data))

    def test_months_are_separate_and_target_carries_forward(self):
        last_month = self.today.replace(day=1) - timedelta(days=1)
        self._lead(self.user_a, 50000, closed=last_month)
        SalesTarget.objects.create(month=last_month.replace(day=1), amount_inr=400000)
        now, before = self.a.get(URL).json(), self.a.get(URL, {"offset": 1}).json()
        self.assertEqual((now["target_inr"], self._row(now, self.user_a)["amount_inr"]), ("400000.00", "0.00"))
        self.assertEqual(self._row(before, self.user_a)["amount_inr"], "50000.00")
        self.owner.post(URL, {"amount_inr": "7,00,000"}, format="json")
        self.assertEqual(self.a.get(URL).json()["target_inr"], "700000.00")
        self.assertEqual(self.a.get(URL, {"offset": 1}).json()["target_inr"], "400000.00")

    def test_only_owner_sets_a_sensible_target(self):
        self.assertEqual(self.a.post(URL, {"amount_inr": "1"}, format="json").status_code, 403)
        for bad in ("", "abc", "0", "-5", "NaN", None):
            self.assertEqual(self.owner.post(URL, {"amount_inr": bad}, format="json").status_code, 400, bad)
        self.assertIsNone(self.a.get(URL).json()["target_inr"])
        self.assertEqual((self.a.get(URL).json()["can_set"], self.owner.get(URL).json()["can_set"]), (False, True))

    def test_bad_offset_and_outsiders(self):
        for bad in ("-1", "x", "9999"):
            self.assertEqual(self.a.get(URL, {"offset": bad}).status_code, 400)
        store, _ = self._client("ttstore", "Stores")
        self.assertEqual(store.get(URL).status_code, 403)
