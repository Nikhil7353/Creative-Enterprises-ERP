from datetime import date

from django.contrib.auth.models import Group, User
from rest_framework.test import APIClient, APITestCase

from core.models import Notification, get_effective_today
from masters.company_identity import name_words, next_company_code, phone_numbers
from masters.models import Customer
from sales.models import Lead, LeadSource

URL = "/api/masters/customers/"
LEADS = "/api/sales/crm/leads/"


class TwoSalespeopleBase(APITestCase):
    def _client(self, username, role, first):
        user = User.objects.create_user(username, password="x", first_name=first, last_name="Test")
        user.groups.add(Group.objects.get_or_create(name=role)[0])
        client = APIClient()
        client.force_authenticate(user)
        return client, user

    def setUp(self):
        self.owner, self.owner_user = self._client("d_owner", "Owner", "Owner")
        self.a, self.user_a = self._client("d_vishal", "Sales", "Vishal")
        self.b, self.user_b = self._client("d_laxman", "Sales", "Laxman")
        LeadSource.objects.get_or_create(name="Cold Call")

    def _add(self, client, name="Chiplun Hotel Pvt Ltd", **extra):
        return client.post(URL, {"name": name, "city": "Pune", **extra}, format="json")

    def _lead(self, client, **extra):
        return client.post(LEADS, {
            "title": "Racks", "company_type": "Industrial", "contact_name": "A", "source": "Cold Call", "stage": "New",
            "priority": "Medium", **extra}, format="json")


class SerialNumberTests(TwoSalespeopleBase):
    def test_industrial_and_domestic_count_separately_each_day(self):
        day = get_effective_today().strftime("%Y%m%d")
        codes = [self._add(self.a, name, company_type=kind).json()["code"] for name, kind in (
            ("Alpha Gears", "Industrial"), ("Rohan Kulkarni", "Domestic"), ("Beta Castings", "Industrial"), ("Sneha Joshi", "Domestic"))]
        self.assertEqual(codes, [f"IN-{day}001", f"DO-{day}001", f"IN-{day}002", f"DO-{day}002"])

    def test_format_next_day_and_past_999(self):
        self.assertEqual(next_company_code("Industrial", date(2027, 1, 1)), "IN-20270101001")
        Customer.objects.create(code="IN-20270101999", name="X")
        self.assertEqual(next_company_code("Industrial", date(2027, 1, 1)), "IN-202701011000")
        self.assertEqual(next_company_code("Domestic", date(2027, 1, 2)), "DO-20270102001")

    def test_code_stays_when_the_company_changes(self):
        row = self._add(self.a).json()
        res = self.a.patch(f"{URL}{row['id']}/", {"company_type": "Domestic", "code": ""}, format="json")
        self.assertEqual((res.status_code, res.json()["code"]), (200, row["code"]))


class DuplicateCompanyTests(TwoSalespeopleBase):
    def test_second_salesperson_is_told_who_added_it(self):
        self.assertEqual(self._add(self.a).status_code, 201)
        res = self._add(self.b, "CHIPLUN HOTEL private limited")
        self.assertEqual(res.status_code, 409)
        self.assertIn("added by Vishal Test", res.json()["detail"])
        self.assertEqual((res.json()["can_confirm"], res.json()["duplicates"][0]["reasons"]), (False, ["Same name"]))
        # A salesperson cannot push a certain match through; the Owner can.
        self.assertEqual(self._add(self.b, confirm_duplicate=True).status_code, 409)
        self.assertEqual(self._add(self.owner).status_code, 409)
        self.assertEqual(self._add(self.owner, confirm_duplicate=True).status_code, 201)

    def test_phone_and_gstin_match_even_with_another_name(self):
        self._add(self.a, phone="+91 98765 43210", gstin="27AABCS1429B1Z5")
        for extra, reason in (({"phone": "09876543210"}, "Same phone number"), ({"gstin": "27aabcs1429b1z5"}, "Same GSTIN")):
            row = self._add(self.b, "Totally Different", **extra).json()["duplicates"][0]
            self.assertEqual((row["reasons"], row["strong"]), ([reason], True))

    def test_branch_person_and_spelling_are_only_warnings(self):
        self._add(self.a, "Tata Motors")
        self._add(self.a, "Rahul Patil", company_type="Domestic")
        for name, extra in (("Tata Motors", {"city": "Lucknow"}), ("Rahul Patil", {"company_type": "Domestic"}), ("Tatta Motors", {})):
            res = self._add(self.b, name, **extra)
            self.assertEqual((res.status_code, res.json().get("can_confirm")), (409, True), name)
            self.assertEqual(self._add(self.b, name, confirm_duplicate=True, **extra).status_code, 201, name)
        self.assertTrue(Notification.objects.filter(recipient=self.owner_user, title__startswith="Possible double entry").exists())

    def test_different_companies_are_left_alone(self):
        self._add(self.a, "Pune Precision Gears", phone="9000000001")
        for name in ("Pune Castings", "Nashik Gears", "AB"):
            self.assertEqual(self._add(self.b, name).status_code, 201, name)

    def test_check_and_helpers(self):
        self._add(self.a)
        data = self.b.post(f"{URL}check/", {"name": "chiplun hotel"}, format="json").json()
        self.assertEqual((len(data["matches"]), data["matches"][0]["created_by_me"], data["can_override"]), (1, False, False))
        self.assertEqual(self.b.post(f"{URL}check/", {}, format="json").json()["matches"], [])
        self.assertEqual(name_words("M/s. H.P. Pelzer (India) Pvt. Ltd."), ["hp", "pelzer", "india"])
        self.assertEqual(phone_numbers("+91 98765 43210, 020-12345"), {"9876543210"})


class LeadOverlapTests(TwoSalespeopleBase):
    def test_second_lead_asks_then_tells_everyone(self):
        company = self._add(self.a).json()["id"]
        self.assertEqual(self._lead(self.a, company=company).status_code, 201)
        res = self._lead(self.b, company=company)
        self.assertEqual(res.status_code, 409)
        self.assertEqual(res.json()["detail"], "Vishal Test already has 1 open lead with this customer.")
        self.assertNotIn("Racks", str(res.json()))
        self.assertEqual(Lead.objects.filter(assigned_to=self.user_b).count(), 0)
        self.assertEqual(self._lead(self.b, company=company, confirm_duplicate=True).status_code, 201)
        told = Notification.objects.filter(title__startswith="Two salespeople on one customer").values_list("recipient_id", flat=True)
        self.assertEqual(set(told), {self.owner_user.id, self.user_a.id})

    def test_typed_name_or_phone_is_caught_too(self):
        self._lead(self.a, company_name="Shree Ganesh Traders", contact_phone="98765 43211")
        self.assertEqual(self._lead(self.b, company_name="shree ganesh traders").status_code, 409)
        self.assertEqual(self._lead(self.b, company_name="Other", contact_phone="+919876543211").status_code, 409)
        self.assertEqual(self._lead(self.b, company_name="Other", contact_phone="9000000009").status_code, 201)

    def test_typed_prospect_that_is_already_a_company(self):
        self._add(self.a)
        res = self._lead(self.b, company_name="Chiplun Hotel")
        self.assertIn("added by Vishal Test. Pick it as the company", res.json()["detail"])

    def test_own_second_lead_and_lost_leads_do_not_ask(self):
        company = self._add(self.a).json()["id"]
        self._lead(self.a, company=company)
        self.assertEqual(self._lead(self.a, company=company).status_code, 201)
        Lead.objects.filter(assigned_to=self.user_a).update(stage="Lost")
        self.assertEqual(self._lead(self.b, company=company).status_code, 201)

    def test_owner_giving_the_lead_to_the_same_person_is_not_asked(self):
        company = self._add(self.a).json()["id"]
        self._lead(self.a, company=company)
        self.assertEqual(self._lead(self.owner, company=company, assigned_to=self.user_a.id).status_code, 201)
        self.assertEqual(self._lead(self.owner, company=company, assigned_to=self.user_b.id).status_code, 409)
