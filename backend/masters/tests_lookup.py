from django.contrib.auth.models import Group, User
from rest_framework.test import APIClient, APITestCase

from masters.models import Customer


class CompanyLookupTests(APITestCase):
    def test_lookup_has_the_contact_the_lead_form_fills_in(self):
        user = User.objects.create_user("rep_lk", password="x")
        user.groups.add(Group.objects.get_or_create(name="Sales")[0])
        Customer.objects.create(code="LKP", name="Lookup Co", contact_person="Meena Rao", phone="9000000003")
        client = APIClient()
        client.force_authenticate(user)
        row = client.get("/api/masters/customers/lookup/", {"q": "Lookup Co"}).json()[0]
        self.assertEqual((row["contact_person"], row["phone"]), ("Meena Rao", "9000000003"))
