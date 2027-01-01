"""Files on a lead. With a file attached the form is sent as multipart, where every value is text."""

import json
import shutil
import tempfile

from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import override_settings
from rest_framework.test import APITestCase

from core.models import ROLE_OWNER, ROLE_SALES, AuditLog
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

    def pdf(self, name="enquiry.pdf", data=b"%PDF-1.4 test"):
        return SimpleUploadedFile(name, data, content_type="application/pdf")

    def send(self, method, url, files=None, **changes):
        """The same fields, in the same form, as SalesLeadsPage sends them."""
        values = {
            "title": "Trolley enquiry", "pipeline": "Online Leads", "company": None, "company_name": "ABC Motors", "company_type": "Industrial",
            "contact": None, "contact_name": "Mr. Patil", "contact_phone": "9800000000", "contact_email": "", "additional_contacts": [],
            "product_lines": [{"product": self.product.id, "custom_name": "", "quantity": "2.000"}], "product": self.product.id, "quantity": "2.000",
            "estimated_value_inr": "0.00", "stage": "Qualified", "priority": "Medium", "next_followup_date": None, "expected_close_date": None,
            "assigned_to": None, "notes": "", "tags": [], **changes,
        }
        body = {k: "" if v is None else json.dumps(v) if isinstance(v, (list, dict)) else v for k, v in values.items()}
        body["documents"] = files or [self.pdf()]
        return getattr(self.api, method)(url, body, format="multipart")

    def test_create_without_tags_or_dates(self):
        res = self.send("post", "/api/sales/crm/leads/")
        self.assertEqual(res.status_code, 201, res.data)
        lead = Lead.objects.get(pk=res.data["id"])
        self.assertEqual((lead.tags, lead.expected_close_date, lead.product_lines.count()), ([], None, 1))
        self.assertEqual(lead.documents.count(), 1)

    def test_create_and_edit_with_tags_and_dates(self):
        res = self.send("post", "/api/sales/crm/leads/", tags=["VIP", "Pune"], expected_close_date="2027-01-31")
        self.assertEqual((res.status_code, res.data["tags"], res.data["expected_close_date"]), (201, ["VIP", "Pune"], "2027-01-31"), res.data)
        res = self.send("patch", f"/api/sales/crm/leads/{res.data['id']}/", tags=[])
        self.assertEqual((res.status_code, res.data["tags"], res.data["expected_close_date"]), (200, [], None), res.data)

    def test_broken_tags_are_refused(self):
        self.assertEqual(self.send("post", "/api/sales/crm/leads/", tags="VIP").status_code, 400)

    def test_many_documents_on_one_lead(self):
        res = self.send("post", "/api/sales/crm/leads/", files=[self.pdf("drawing.pdf"), self.pdf("photo.jpg"), self.pdf("po.xlsx")])
        self.assertEqual(([d["name"] for d in res.data["documents"]], res.status_code), (["drawing.pdf", "photo.jpg", "po.xlsx"], 201))
        url = f"/api/sales/crm/leads/{res.data['id']}/"
        # Editing adds to the files that are there; it never replaces them.
        res = self.send("patch", url, files=[self.pdf("revised.pdf")])
        self.assertEqual(len(res.data["documents"]), 4)
        res = self.api.post(url + "documents/", {"documents": [self.pdf("a.pdf"), self.pdf("b.pdf")]}, format="multipart")
        self.assertEqual((res.status_code, len(res.data["documents"])), (201, 6))
        self.assertEqual(self.api.post(url + "documents/", {}, format="multipart").status_code, 400)
        first = res.data["documents"][0]["id"]
        self.assertEqual(self.api.delete(f"{url}documents/{first}/").status_code, 204)
        self.assertEqual(self.api.get(f"{url}documents/{first}/").status_code, 404)
        self.assertEqual(len(self.api.get(url).data["documents"]), 5)
        self.assertEqual(AuditLog.objects.filter(action="REMOVE_LEAD_DOCUMENT", entity_id=str(res.data["id"])).count(), 1)

    def test_one_bad_file_saves_nothing(self):
        for bad in (self.pdf("run.exe"), self.pdf("page.html"), self.pdf("big.pdf", b"x" * (10 * 1024 * 1024 + 1))):
            res = self.send("post", "/api/sales/crm/leads/", files=[self.pdf(), bad])
            self.assertEqual(res.status_code, 400)
            self.assertIn(bad.name, str(res.data["detail"]))
        self.assertEqual(self.send("post", "/api/sales/crm/leads/", files=[self.pdf(f"{i}.pdf") for i in range(11)]).status_code, 400)
        self.assertEqual(Lead.objects.count(), 0)

    def test_documents_open_only_for_people_who_see_the_lead(self):
        res = self.send("post", "/api/sales/crm/leads/", files=[self.pdf("drawing.pdf"), self.pdf("notes.txt")])
        urls = [f"/api/sales/crm/leads/{res.data['id']}/documents/{d['id']}/" for d in res.data["documents"]]
        opened = self.api.get(urls[0])
        self.assertEqual((opened["Content-Type"], b"".join(opened.streaming_content)), ("application/pdf", b"%PDF-1.4 test"))
        self.assertIn("attachment", self.api.get(urls[1])["Content-Disposition"])
        other, owner = client_for(make_user("doc_other", ROLE_SALES)), client_for(make_user("doc_owner", ROLE_OWNER))
        self.assertEqual([other.get(urls[0]).status_code, other.delete(urls[0]).status_code, owner.get(urls[0]).status_code], [404, 404, 200])
        self.client.credentials()
        self.assertEqual(self.client.get(urls[0]).status_code, 401)
        Lead.objects.get(pk=res.data["id"]).documents.first().file.delete(save=False)
        self.assertEqual(self.api.get(urls[0]).status_code, 404)
