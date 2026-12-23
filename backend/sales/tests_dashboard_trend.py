from datetime import date, datetime, time, timedelta
from decimal import Decimal

from django.contrib.auth.models import Group, User
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from core.models import ROLE_SALES, ROLE_STORES
from sales.dashboard_trend import build_buckets, resolve_window
from sales.models import Lead


class TrendWindowTests(TestCase):
    def test_windows_and_grouping(self):
        today = date(2026, 12, 21)
        self.assertEqual(resolve_window("1m", 0, today)[:3], (date(2026, 12, 1), date(2026, 12, 31), "day"))
        self.assertEqual(resolve_window("1m", 1, today)[3], "Nov 2026")
        self.assertEqual(resolve_window("1m", 12, today)[:2], (date(2025, 12, 1), date(2025, 12, 31)))
        self.assertEqual(resolve_window("7d", 0, today)[:2], (date(2026, 12, 15), date(2026, 12, 21)))
        self.assertEqual(resolve_window("7d", 1, today)[:2], (date(2026, 12, 8), date(2026, 12, 14)))
        self.assertEqual(resolve_window("3m", 0, today)[:3], (date(2026, 10, 1), date(2026, 12, 31), "week"))
        self.assertEqual(resolve_window("6m", 1, today)[:3], (date(2026, 1, 1), date(2026, 6, 30), "month"))
        self.assertEqual(resolve_window("12m", 0, today)[3], "Jan – Dec 2026")

        self.assertEqual(len(build_buckets(date(2026, 12, 1), date(2026, 12, 31), "day")), 31)
        months = build_buckets(date(2026, 1, 1), date(2026, 12, 31), "month")
        self.assertEqual([m[2] for m in months][:2], ["Jan", "Feb"])
        weeks = build_buckets(date(2026, 10, 1), date(2026, 12, 31), "week")
        self.assertEqual(weeks[-1][1], date(2026, 12, 31))  # last week is cut at the window's end


class TrendEndpointTests(TestCase):
    def setUp(self):
        self.user = User.objects.create_user("trend_sales", password="x")
        self.user.groups.add(Group.objects.get_or_create(name=ROLE_SALES)[0])
        self.client = APIClient()
        self.client.force_authenticate(self.user)
        self.today = timezone.localdate()
        self._n = 0

    def _lead(self, created: date, value: str, stage=Lead.STAGE_NEW, closed: date | None = None, source="Website"):
        self._n += 1
        ld = Lead.objects.create(
            lead_code=f"TR-{self._n:03d}", title="t", stage=stage, source=source,
            estimated_value_inr=Decimal(value), actual_close_date=closed,
            assigned_to=self.user, created_by=self.user,
        )
        Lead.objects.filter(pk=ld.pk).update(
            created_at=timezone.make_aware(datetime.combine(created, time(11, 0)))
        )
        return ld

    def test_won_uses_close_date_and_compares_previous_month(self):
        this_month = self.today.replace(day=1)
        last_month = (this_month - timedelta(days=1)).replace(day=1)
        # Created last month but won this month: counts for this month.
        self._lead(last_month, "100000.00", Lead.STAGE_WON, closed=this_month)
        self._lead(last_month, "40000.00", Lead.STAGE_WON, closed=last_month)
        self._lead(this_month, "5000.00")  # open lead, not won

        res = self.client.get("/api/sales/crm/dashboard/trend/?metric=won&range=1m")
        self.assertEqual(res.status_code, 200, res.data)
        self.assertEqual(res.data["granularity"], "day")
        self.assertEqual(res.data["totals"], {"count": 1, "amount": 100000.0})
        self.assertEqual(res.data["previous_totals"], {"count": 1, "amount": 40000.0})
        self.assertEqual(res.data["points"][0]["amount"], 100000.0)
        self.assertEqual(res.data["points"][0]["prev_amount"], 40000.0)

        prev = self.client.get("/api/sales/crm/dashboard/trend/?metric=won&range=1m&offset=1")
        self.assertEqual(prev.data["totals"]["amount"], 40000.0)
        self.assertFalse(prev.data["is_current"])

    def test_leads_monthly_and_source_breakdown(self):
        self._lead(self.today, "1000.00", source="Website")
        self._lead(self.today, "2000.00", source="Referral")
        res = self.client.get("/api/sales/crm/dashboard/trend/?metric=leads&range=12m")
        self.assertEqual(res.data["granularity"], "month")
        self.assertEqual(len(res.data["points"]), 12)
        self.assertEqual(res.data["totals"], {"count": 2, "amount": 3000.0})

        src = self.client.get("/api/sales/crm/dashboard/trend/?metric=source&range=1m")
        labels = {p["label"]: p["amount"] for p in src.data["points"]}
        self.assertEqual(labels, {"Website": 1000.0, "Referral": 2000.0})

        filtered = self.client.get("/api/sales/crm/dashboard/trend/?metric=leads&range=1m&source=Referral")
        self.assertEqual(filtered.data["totals"]["amount"], 2000.0)

    def test_validation_and_roles(self):
        self.assertEqual(self.client.get("/api/sales/crm/dashboard/trend/?range=2y").status_code, 400)
        self.assertEqual(self.client.get("/api/sales/crm/dashboard/trend/?metric=x").status_code, 400)
        self.assertEqual(self.client.get("/api/sales/crm/dashboard/trend/?offset=-1").status_code, 400)
        self.assertEqual(self.client.get("/api/sales/crm/dashboard/trend/?offset=abc").status_code, 400)
        stores = User.objects.create_user("trend_stores", password="x")
        stores.groups.add(Group.objects.get_or_create(name=ROLE_STORES)[0])
        other = APIClient()
        other.force_authenticate(stores)
        self.assertEqual(other.get("/api/sales/crm/dashboard/trend/").status_code, 403)
