from datetime import timedelta

from django.contrib.auth.models import Group, User
from rest_framework.test import APIClient, APITestCase

from core.models import AuditLog, get_effective_today
from masters.models import Customer
from sales.models import Lead


class DeliveryDateTests(APITestCase):
    def setUp(self):
        self.user = User.objects.create_user("rep_dd", password="x")
        self.user.groups.add(Group.objects.get_or_create(name="Sales")[0])
        self.client = APIClient()
        self.client.force_authenticate(self.user)
        self.lead = Lead.objects.create(
            lead_code="LD-DD-1", title="Rack", stage="Negotiation", assigned_to=self.user, created_by=self.user,
            company=Customer.objects.create(code="DDC", name="Delivery Co"),
        )
        self.day = get_effective_today() + timedelta(days=20)

    def _win(self, **deal):
        return self.client.post(f"/api/sales/crm/leads/{self.lead.id}/change_stage/", {
            "stage": "Won", "deal": {"deal_value_inr": "15000", **deal}}, format="json")

    def _deal(self, **extra):
        return self.client.post(f"/api/sales/crm/leads/{self.lead.id}/deal/", {"deal_value_inr": "15000", **extra}, format="json")

    def test_is_optional_when_winning(self):
        for extra in ({}, {"estimated_delivery_date": None}, {"estimated_delivery_date": ""}):
            res = self._win(**extra)
            self.assertEqual((res.status_code, res.json()["estimated_delivery_date"]), (200, None))

    def test_set_change_keep_and_remove(self):
        self.assertEqual(self._win(estimated_delivery_date=self.day.isoformat()).json()["estimated_delivery_date"], self.day.isoformat())
        self.assertEqual(self._deal().json()["estimated_delivery_date"], self.day.isoformat())  # not sent: kept
        later = (self.day + timedelta(days=5)).isoformat()
        self.assertEqual(self._deal(estimated_delivery_date=later).json()["estimated_delivery_date"], later)
        self.assertIsNone(self._deal(estimated_delivery_date=None).json()["estimated_delivery_date"])
        self.assertEqual(AuditLog.objects.filter(action="SET_DELIVERY_DATE", entity_id=self.lead.id).count(), 3)

    def test_past_or_wrong_date_is_refused_and_nothing_is_saved(self):
        past = (get_effective_today() - timedelta(days=1)).isoformat()
        for bad in (past, "31-12-2027", 5):
            res = self._win(estimated_delivery_date=bad)
            self.assertEqual(res.status_code, 400)
            self.assertIn("estimated_delivery_date", res.json())
        self.lead.refresh_from_db()
        self.assertEqual(self.lead.stage, "Negotiation")

    def test_a_date_that_has_since_passed_can_stay(self):
        past = get_effective_today() - timedelta(days=3)
        Lead.objects.filter(pk=self.lead.pk).update(stage="Won", deal_value_inr=15000, estimated_delivery_date=past)
        self.assertEqual(self._deal(estimated_delivery_date=past.isoformat()).status_code, 200)
