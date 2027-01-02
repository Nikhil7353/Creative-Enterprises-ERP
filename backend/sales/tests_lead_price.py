from django.contrib.auth.models import Group, User
from rest_framework.test import APIClient, APITestCase

from masters.models import Product, Unit
from sales.models import Lead, LeadSource


class LeadPriceTests(APITestCase):
    """A price typed on a lead belongs to that lead; the catalogue never changes."""

    def setUp(self):
        self.user = User.objects.create_user("rep_lp", password="x")
        self.user.groups.add(Group.objects.get_or_create(name="Sales")[0])
        self.client = APIClient()
        self.client.force_authenticate(self.user)
        LeadSource.objects.get_or_create(name="Cold Call")
        unit = Unit.objects.get_or_create(code="nos", defaults={"name": "Numbers"})[0]
        self.product = Product.objects.create(code="LP-1", name="Shoe rack", unit=unit, base_selling_price_inr=10000)

    def _create(self, *lines, **extra):
        return self.client.post("/api/sales/crm/leads/", {
            "title": "Racks", "company_type": "Industrial", "contact_name": "A", "source": "Cold Call", "stage": "New",
            "priority": "Medium", "product_lines": list(lines), **extra}, format="json")

    def _line(self, **extra):
        return {"product": self.product.id, "quantity": "2", **extra}

    def test_own_price_is_used_and_catalogue_stays(self):
        for price, total in (("8500", "17000.00"), ("12000.50", "24001.00"), (None, "20000.00"), ("0", "0.00")):
            res = self._create(self._line(unit_price_inr=price))
            self.assertEqual((res.status_code, res.json()["estimated_value_inr"]), (201, total))
        self.product.refresh_from_db()
        self.assertEqual(self.product.base_selling_price_inr, 10000)
        self.assertEqual(self._create(self._line()).json()["estimated_value_inr"], "20000.00")

    def test_custom_item_can_have_a_price(self):
        res = self._create({"product": None, "custom_name": "SS trolley", "quantity": "3", "unit_price_inr": "4000"}, self._line(unit_price_inr="9000"))
        self.assertEqual(res.json()["estimated_value_inr"], "30000.00")

    def test_catalogue_change_does_not_move_a_saved_price(self):
        lead = Lead.objects.get(pk=self._create(self._line(unit_price_inr="8500")).json()["id"])
        self.product.base_selling_price_inr = 15000
        self.product.save()
        self.assertEqual(lead.product_lines.get().price_inr, 8500)

    def test_decimal_quantity_and_negative_price_are_refused(self):
        for bad in ({"quantity": "1.002"}, {"quantity": "0"}, {"unit_price_inr": "-5"}):
            self.assertEqual(self._create(self._line(**bad)).status_code, 400, bad)
        self.assertEqual(self._create(self._line(quantity="3.000")).status_code, 201)
