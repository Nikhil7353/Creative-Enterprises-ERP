"""A lead saved with a document attached is sent as multipart, where every value is text."""

import json
import shutil
import tempfile

from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import override_settings
from rest_framework.test import APITestCase

from core.models import ROLE_SALES
from masters.models import Product, Unit
from sales.models import Lead
from sales.tests_scoping import client_for, make_user

MEDIA = tempfile.mkdtemp()


@override_settings(MEDIA_ROOT=MEDIA)
class LeadWithDocumentTests(APITestCase):
    @classmethod
    def tearDownClass(cls):
        super().tearDownClass()
        shutil.rmtree(MEDIA, ignore_errors=True)

    def setUp(self):
        self.user = make_user("doc_sales", ROLE_SALES)
        self.api = client_for(self.user)
        unit = Unit.objects.get_or_create(code="nos", defaults={"name": "Numbers", "decimal_places": 0})[0]
        self.product = Product.objects.create(code="DOC-1", name="Trolley", unit=unit)

    def send(self, method, url, **changes):
        """The same fields, in the same form, as SalesLeadsPage sends them."""
        values = {
            "title": "Trolley enquiry", "pipeline": "Online Leads", "company": None, "company_name": "ABC Motors", "company_type": "Industrial",
            "contact": None, "contact_name": "Mr. Patil", "contact_phone": "9800000000", "contact_email": "", "additional_contacts": [],
            "product_lines": [{"product": self.product.id, "custom_name": "", "quantity": "2.000"}], "product": self.product.id, "quantity": "2.000",
            "estimated_value_inr": "0.00", "stage": "Qualified", "priority": "Medium", "next_followup_date": None, "expected_close_date": None,
            "assigned_to": None, "notes": "", "tags": [], **changes,
        }
        body = {k: "" if v is None else json.dumps(v) if isinstance(v, (list, dict)) else v for k, v in values.items()}
        body["document"] = SimpleUploadedFile("enquiry.pdf", b"%PDF-1.4 test", content_type="application/pdf")
        return getattr(self.api, method)(url, body, format="multipart")

    def test_create_without_tags_or_dates(self):
        res = self.send("post", "/api/sales/crm/leads/")
        self.assertEqual(res.status_code, 201, res.data)
        lead = Lead.objects.get(pk=res.data["id"])
        self.assertEqual((lead.tags, lead.expected_close_date, lead.product_lines.count()), ([], None, 1))
        self.assertTrue(lead.document)

    def test_create_and_edit_with_tags_and_dates(self):
        res = self.send("post", "/api/sales/crm/leads/", tags=["VIP", "Pune"], expected_close_date="2027-01-31")
        self.assertEqual((res.status_code, res.data["tags"], res.data["expected_close_date"]), (201, ["VIP", "Pune"], "2027-01-31"), res.data)
        res = self.send("patch", f"/api/sales/crm/leads/{res.data['id']}/", tags=[])
        self.assertEqual((res.status_code, res.data["tags"], res.data["expected_close_date"]), (200, [], None), res.data)

    def test_broken_tags_are_refused(self):
        self.assertEqual(self.send("post", "/api/sales/crm/leads/", tags="VIP").status_code, 400)
