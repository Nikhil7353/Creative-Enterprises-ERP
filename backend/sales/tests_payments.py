from datetime import timedelta

from django.test import TestCase

from core.models import ROLE_OWNER, ROLE_SALES, get_effective_today
from masters.models import Customer
from sales.models import Lead, SalesPaymentCollection
from sales.tests_scoping import client_for, make_user


class PaymentEntryChecksTests(TestCase):
    """A recorded payment must match its company's lead and cannot be dated in the future."""

    def setUp(self):
        self.owner = make_user("boss", ROLE_OWNER)
        self.vishal = make_user("vishal", ROLE_SALES)
        self.laxman = make_user("laxman", ROLE_SALES)
        self.v = client_for(self.vishal)
        self.o = client_for(self.owner)
        self.chakan = Customer.objects.create(code="CU-1", name="Chakan Works")
        self.aundh = Customer.objects.create(code="CU-2", name="Aundh Kitchens")
        self.lead = Lead.objects.create(lead_code="LD-T1", title="Trolleys", company=self.chakan, assigned_to=self.vishal)
        self.others = Lead.objects.create(lead_code="LD-T2", title="Racks", company=self.chakan, assigned_to=self.laxman)

    def post(self, client=None, **extra):
        body = {
            "customer": self.chakan.id, "lead": self.lead.id, "payment_type": "Booking Advance",
            "amount_inr": "25000.00", "payment_date": get_effective_today().isoformat(), "method": "UPI",
            "reference_no": "UPI-1",
        }
        body.update(extra)
        return (client or self.v).post("/api/sales/crm/payments/", body, format="json")

    def test_salesperson_payment_waits_for_owner(self):
        res = self.post()
        self.assertEqual(res.status_code, 201, res.data)
        self.assertEqual(res.data["status"], SalesPaymentCollection.STATUS_PENDING)

    def test_lead_must_be_for_the_same_company(self):
        res = self.post(customer=self.aundh.id)
        self.assertEqual(res.status_code, 400)
        self.assertIn("Chakan Works", str(res.data["lead"]))

    def test_cannot_use_someone_elses_lead(self):
        res = self.post(lead=self.others.id)
        self.assertEqual(res.status_code, 400)
        self.assertIn("lead", res.data)
        self.assertEqual(self.post(client=self.o, lead=self.others.id).status_code, 201)

    def test_no_future_dates(self):
        res = self.post(payment_date=(get_effective_today() + timedelta(days=1)).isoformat())
        self.assertEqual(res.status_code, 400)
        self.assertIn("payment_date", res.data)
