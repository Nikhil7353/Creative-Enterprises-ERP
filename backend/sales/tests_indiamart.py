import json
from datetime import datetime, timedelta
from unittest import mock

from django.test import TestCase
from django.utils import timezone

from core.models import ROLE_OWNER, ROLE_SALES, Notification

from .indiamart import IST, import_enquiry, send_overdue_alerts, sync
from .models import IndiaMartEnquiry, IndiaMartSettings, Lead
from .tests_scoping import client_for, make_user


def row(query_id, mobile="+91-9876543210", name="Rakesh Patil", product="Platform Trolley", email="rakesh@example.com"):
    return {
        "UNIQUE_QUERY_ID": query_id,
        "QUERY_TYPE": "W",
        "QUERY_TIME": "2026-12-21 10:15:00",
        "SENDER_NAME": name,
        "SENDER_MOBILE": mobile,
        "SENDER_EMAIL": email,
        "SENDER_COMPANY": f"{name} Works",
        "SENDER_CITY": "Pune",
        "SENDER_STATE": "Maharashtra",
        "QUERY_PRODUCT_NAME": product,
        "QUERY_MESSAGE": "Need 6 trolleys",
    }


class IndiaMartRoutingTests(TestCase):
    def setUp(self):
        self.owner = make_user("owner1", ROLE_OWNER)
        self.vishal = make_user("vishal", ROLE_SALES)
        self.laxman = make_user("laxman", ROLE_SALES)
        self.settings = IndiaMartSettings.load()
        self.assertEqual(self.settings.assignment_mode, "week")  # what the Owner asked for
        self.settings.assignment_mode = "lead"
        self.settings.save()
        self.settings.assignment_pool.set([self.vishal, self.laxman])

    def _weekly(self):
        self.settings.assignment_mode = "week"
        self.settings.save()

    def _on(self, day, hour=11):
        """Pretend it is this day (IST)."""
        moment = datetime(*day, hour, 0, tzinfo=IST)
        return mock.patch("sales.indiamart.timezone.now", return_value=moment)

    def _import(self, qid, day, hour=11, asked=None):
        n = qid.strip("W").zfill(3)
        data = {**row(qid, mobile=f"9100000{n}", email=f"w{n}@x.com"), "QUERY_TIME": asked or ""}
        with self._on(day, hour):
            import_enquiry(data, self.settings, is_test=False)
        enquiry = IndiaMartEnquiry.objects.get(unique_query_id=qid)
        return enquiry.assigned_to.username, enquiry.assignment_reason

    def test_one_person_gets_the_whole_week(self):
        self._weekly()
        got = [self._import(f"W{i}", day)[0] for i, day in enumerate([
            (2026, 12, 28), (2026, 12, 31), (2027, 1, 3),  # Monday, Thursday, Sunday
            (2027, 1, 4), (2027, 1, 10), (2027, 1, 11),
        ])]
        self.assertEqual(got, ["vishal", "vishal", "vishal", "laxman", "laxman", "vishal"])
        self.assertEqual(IndiaMartEnquiry.objects.first().assignment_reason, "weekly")

    def test_sunday_night_lead_fetched_on_monday_stays_with_that_week(self):
        self._weekly()
        self.assertEqual(self._import("W1", (2027, 1, 4), 0, asked="2027-01-03 23:50:00")[0], "vishal")
        self.assertEqual(self._import("W2", (2027, 1, 4), 1, asked="2027-01-04 00:10:00")[0], "laxman")

    def test_owner_gives_the_week_to_someone_else_and_turns_carry_on(self):
        self._weekly()
        c = client_for(self.owner)
        url = "/api/admin/indiamart/settings/"
        with self._on((2026, 12, 29)):
            data = c.get(url).json()
            self.assertEqual([w["name"] for w in data["week_plan"]], ["Vishal", "Laxman", "Vishal", "Laxman"])
            self.assertEqual((data["week_plan"][0]["start"], data["week_plan"][0]["end"]), ("2026-12-28", "2027-01-03"))
            data = c.patch(url, {"week_person": self.laxman.id}, format="json").json()
            self.assertEqual([w["name"] for w in data["week_plan"]], ["Laxman", "Vishal", "Laxman", "Vishal"])
            self.assertEqual(c.patch(url, {"week_person": self.owner.id}, format="json").status_code, 400)
            self.assertEqual(c.patch(url, {"assignment_mode": "daily"}, format="json").status_code, 400)
            # A third person joins mid-week: Laxman keeps this week.
            third = make_user("third", ROLE_SALES)
            data = c.patch(url, {"assignment_pool": [self.vishal.id, self.laxman.id, third.id]}, format="json").json()
            self.assertEqual(data["week_plan"][0]["name"], "Laxman")
            self.assertEqual({w["name"] for w in data["week_plan"][:3]}, {"Vishal", "Laxman", "Third"})
        self.assertEqual(client_for(self.vishal).patch(url, {"week_person": self.vishal.id}, format="json").status_code, 403)

    def test_owner_chooses_the_day_the_week_starts(self):
        self._weekly()
        c = client_for(self.owner)
        url = "/api/admin/indiamart/settings/"
        with self._on((2026, 12, 29)):  # Tuesday, Vishal's week
            data = c.patch(url, {"week_start_day": 3}, format="json").json()  # Thursday
            self.assertEqual((data["week_plan"][0]["start"], data["week_plan"][0]["name"]), ("2026-12-24", "Vishal"))
            for bad in (7, -1, "x", None, True):
                self.assertEqual(c.patch(url, {"week_start_day": bad}, format="json").status_code, 400, bad)
        self.settings.refresh_from_db()
        got = [self._import(f"W{i}", day)[0] for i, day in enumerate([(2026, 12, 30), (2026, 12, 31), (2027, 1, 6), (2027, 1, 7)])]
        self.assertEqual(got, ["vishal", "laxman", "laxman", "vishal"])

    def test_round_robin_alternates_and_duplicates_are_skipped(self):
        outcomes = [
            import_enquiry(row("Q1", mobile="9000000001", email="a@x.com"), self.settings, is_test=False),
            import_enquiry(row("Q2", mobile="9000000002", email="b@x.com"), self.settings, is_test=False),
            import_enquiry(row("Q3", mobile="9000000003", email="c@x.com"), self.settings, is_test=False),
            import_enquiry(row("Q1", mobile="9000000001", email="a@x.com"), self.settings, is_test=False),
        ]
        self.assertEqual(outcomes, ["created", "created", "created", "skipped"])
        owners = list(IndiaMartEnquiry.objects.order_by("id").values_list("assigned_to__username", flat=True))
        self.assertEqual(owners, ["vishal", "laxman", "vishal"])
        lead = Lead.objects.get(indiamart_enquiries__unique_query_id="Q1")
        self.assertEqual((lead.source, lead.stage, lead.assigned_to), ("IndiaMART", "New", self.vishal))
        self.assertTrue(Notification.objects.filter(recipient=self.laxman, title__startswith="New IndiaMART lead").exists())

    def test_repeat_buyer_goes_back_to_their_salesperson(self):
        import_enquiry(row("Q1", mobile="+91-98765 43210"), self.settings, is_test=False)
        first = Lead.objects.get()
        self.assertEqual(first.assigned_to, self.vishal)

        # Same buyer again while the lead is open: the enquiry joins that lead.
        self.assertEqual(import_enquiry(row("Q2", mobile="09876543210"), self.settings, is_test=False), "joined")
        self.assertEqual(Lead.objects.count(), 1)

        # After the lead is closed, a new lead still goes to Vishal, not the next in the pool.
        first.stage = Lead.STAGE_WON
        first.save()
        self.assertEqual(import_enquiry(row("Q3", mobile="9876543210"), self.settings, is_test=False), "created")
        newest = IndiaMartEnquiry.objects.get(unique_query_id="Q3")
        self.assertEqual((newest.assigned_to, newest.assignment_reason), (self.vishal, "repeat_buyer"))

    def test_empty_pool_waits_for_owner(self):
        self.settings.assignment_pool.clear()
        self.assertEqual(import_enquiry(row("Q1"), self.settings, is_test=False), "unassigned")
        self.assertIsNone(Lead.objects.get().assigned_to)
        self.assertTrue(Notification.objects.filter(recipient=self.owner, title__contains="needs a salesperson").exists())

    def test_overdue_alert_only_for_uncalled_leads(self):
        import_enquiry(row("Q1", mobile="9000000001", email="a@x.com"), self.settings, is_test=False)
        import_enquiry(row("Q2", mobile="9000000002", email="b@x.com"), self.settings, is_test=False)
        IndiaMartEnquiry.objects.update(received_at=timezone.now() - timedelta(hours=3))
        called = Lead.objects.get(indiamart_enquiries__unique_query_id="Q2")
        called.stage = Lead.STAGE_CONTACTED
        called.save()

        self.assertEqual(send_overdue_alerts(), 1)
        self.assertEqual(send_overdue_alerts(), 0)  # never alerts twice
        self.assertTrue(Notification.objects.filter(recipient=self.owner, title__contains="not called").exists())
        self.assertTrue(Notification.objects.filter(recipient=self.vishal, title__startswith="Overdue").exists())

    def test_live_pull_parses_indiamart_response(self):
        self.settings.test_mode = False
        self.settings.crm_key = "abcdefghijklmnop"
        self.settings.save()
        body = json.dumps({"CODE": 200, "STATUS": "SUCCESS", "TOTAL_RECORDS": 1, "RESPONSE": [row("LIVE1")]}).encode()
        fake = mock.MagicMock()
        fake.__enter__.return_value.read.return_value = body
        with mock.patch("sales.indiamart.urllib.request.urlopen", return_value=fake) as opened:
            result = sync()
        self.assertEqual(result.created, 1)
        url = opened.call_args[0][0]
        self.assertIn("glusr_crm_key=abcdefghijklmnop", url)
        self.assertIn("start_time=", url)
        # IndiaMART allows one call every 5 minutes.
        with self.assertRaisesMessage(Exception, "one call every 5 minutes"):
            sync()


class IndiaMartAdminApiTests(TestCase):
    def setUp(self):
        self.owner = make_user("owner1", ROLE_OWNER)
        self.vishal = make_user("vishal", ROLE_SALES)
        self.laxman = make_user("laxman", ROLE_SALES)
        self.o, self.v, self.l = client_for(self.owner), client_for(self.vishal), client_for(self.laxman)

    def test_settings_sync_list_reassign(self):
        base = "/api/admin/indiamart"
        self.assertEqual(self.v.get(f"{base}/settings/").status_code, 403)

        res = self.o.patch(f"{base}/settings/", {"assignment_pool": [self.owner.id]}, format="json")
        self.assertEqual(res.status_code, 400)
        res = self.o.patch(f"{base}/settings/", {"is_enabled": True, "test_mode": False}, format="json")
        self.assertEqual(res.status_code, 400)
        self.assertIn("crm_key", res.data)

        res = self.o.patch(
            f"{base}/settings/",
            {"assignment_pool": [self.vishal.id, self.laxman.id], "week_person": self.vishal.id, "alert_after_hours": 2, "crm_key": "secretkey1234567"},
            format="json",
        )
        self.assertEqual(res.status_code, 200, res.data)
        self.assertEqual(res.data["key_hint"], "•••• 4567")
        self.assertNotIn("secretkey1234567", json.dumps(res.data, default=str))

        with mock.patch("sales.indiamart.random.randint", side_effect=lambda a, b: a):
            res = self.o.post(f"{base}/sync/")
        self.assertEqual(res.status_code, 200, res.data)
        self.assertEqual(res.data["created"], 1)

        listing = self.o.get(f"{base}/enquiries/").data
        self.assertEqual(listing["summary"]["today"], 1)
        enquiry = listing["results"][0]
        self.assertEqual((enquiry["status"], enquiry["assigned_to_name"]), ("waiting", "Vishal"))

        # The salesperson sees the lead with its call-by time; the other one does not.
        leads = self.v.get("/api/sales/crm/leads/").data
        self.assertEqual(len(leads), 1)
        self.assertIsNotNone(leads[0]["indiamart"]["due_at"])
        self.assertEqual(self.l.get("/api/sales/crm/leads/").data, [])

        res = self.o.post(f"{base}/enquiries/{enquiry['id']}/reassign/", {"assigned_to": self.laxman.id}, format="json")
        self.assertEqual(res.status_code, 200, res.data)
        self.assertEqual(len(self.l.get("/api/sales/crm/leads/").data), 1)
        self.assertEqual(self.v.get("/api/sales/crm/leads/").data, [])

        res = self.o.post(f"{base}/clear-test/")
        self.assertEqual(res.data, {"enquiries": 1, "leads": 1})
        self.assertFalse(Lead.objects.exists())
