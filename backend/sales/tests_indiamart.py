import json
from datetime import timedelta
from unittest import mock

from django.test import TestCase
from django.utils import timezone

from core.models import ROLE_OWNER, ROLE_SALES, Notification

from .indiamart import import_enquiry, send_overdue_alerts, sync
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
        self.settings.assignment_pool.set([self.vishal, self.laxman])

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
            {"assignment_pool": [self.vishal.id, self.laxman.id], "alert_after_hours": 2, "crm_key": "secretkey1234567"},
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
