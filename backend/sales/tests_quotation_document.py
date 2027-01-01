from django.contrib.auth.models import Group, User
from rest_framework.test import APIClient, APITestCase

from masters.models import Customer, Unit
from projects.models import Project
from sales.models import QuotationSettings
from sales.quotation_pdf import amount_in_words, indian_amount


class QuotationDocumentTests(APITestCase):
    def _client(self, name, role):
        user = User.objects.create_user(name, password="x")
        user.groups.add(Group.objects.get_or_create(name=role)[0])
        client = APIClient()
        client.force_authenticate(user)
        return client, user

    def setUp(self):
        self.owner, _ = self._client("own_q", "Owner")
        self.rep, rep = self._client("rep_q", "Sales")
        self.other, _ = self._client("oth_q", "Sales")
        self.unit = Unit.objects.first() or Unit.objects.create(code="NOS", name="Numbers")
        self.customer = Customer.objects.create(
            code="HPP", name="Hp Pelzer Automotive Pvt Ltd", state="Maharashtra", address="Gat No.298/301, Chakan"
        )
        self.project = Project.objects.create(
            project_code="PRJ-Q-1", customer=self.customer, title="Cabin", owner=rep, committed_delivery_date="2027-01-31"
        )

    def _create(self, **extra):
        body = {
            "project": self.project.id, "customer": self.customer.id, "title": "MS Waterjet pump Cabin",
            "dimensions": "8 X 4.5 X 7 Feet", "quantity": "1", "unit": self.unit.id, "selling_price_inr": "70000",
            "extra_lines": [{"description": "Transport Charges", "amount": 5000}], "payment_term": "50% advance", **extra,
        }
        return self.rep.post("/api/sales/quotations/", body, format="json")

    def test_document_matches_the_sample_quotation(self):
        res = self._create()
        self.assertEqual(res.status_code, 201, res.content)
        doc = self.rep.get(f"/api/sales/quotations/{res.json()['id']}/document/").json()
        self.assertEqual([(x["description"], x["rate"], x["amount"]) for x in doc["lines"]],
                         [("MS Waterjet pump Cabin", "65000.00", "65000.00"), ("Transport Charges", "5000.00", "5000.00")])
        self.assertEqual(doc["total"], "70000.00")
        self.assertEqual(doc["customer"]["state_code"], "27")
        self.assertEqual((doc["despatch_mode"], doc["payment_mode"]), ("Transport", "Bank Transfer, DD"))
        self.assertEqual(doc["letterhead"]["gstin"], "27BKQPP0760H1ZT")

    def test_round_quantities_print_plainly(self):
        qid = self._create(quantity="10", selling_price_inr="105000").json()["id"]
        line = self.rep.get(f"/api/sales/quotations/{qid}/document/").json()["lines"][0]
        self.assertEqual((line["quantity"], line["rate"], line["amount"]), ("10", "10000.00", "100000.00"))

    def test_bad_extra_lines_are_refused(self):
        for lines in ([{"description": "", "amount": 5}], [{"description": "X", "amount": "abc"}], [{"description": "X", "amount": -1}],
                      [{"description": "X", "amount": "NaN"}], ["x"], [{"description": "X", "amount": 70000}]):
            self.assertEqual(self._create(extra_lines=lines).status_code, 400, lines)

    def test_revision_keeps_terms_and_colleague_cannot_open(self):
        qid = self._create().json()["id"]
        self.assertEqual(self.other.get(f"/api/sales/quotations/{qid}/document/").status_code, 404)
        self.owner.post(f"/api/sales/quotations/{qid}/approve/", {}, format="json")
        # Only an approved quotation can be revised.
        rev = self.rep.post(f"/api/sales/quotations/{qid}/create_revision/", {}, format="json").json()
        self.assertEqual(rev["payment_term"], "50% advance")
        self.assertEqual(rev["extra_lines"][0]["description"], "Transport Charges")

    def test_only_owner_changes_letterhead(self):
        url = "/api/sales/quotation-settings/"
        self.assertEqual(self.rep.get(url).status_code, 200)
        self.assertEqual(self.rep.patch(url, {"phone": "1"}, format="json").status_code, 403)
        self.assertEqual(self.owner.patch(url, {"phone": "020 1234"}, format="json").status_code, 200)
        self.assertEqual(QuotationSettings.load().phone, "020 1234")

    def _pdf(self, client, qid):
        return client.get(f"/api/sales/quotations/{qid}/document/pdf/")

    def test_pdf_downloads_before_and_after_approval(self):
        qid = self._create(title="Cabin <b> & frame").json()["id"]
        for approve in (False, True):
            if approve:
                self.assertEqual(self.owner.post(f"/api/sales/quotations/{qid}/approve/", {}, format="json").status_code, 200)
            res = self._pdf(self.rep, qid)
            self.assertEqual((res.status_code, res["Content-Type"]), (200, "application/pdf"))
            self.assertTrue(b"".join(res.streaming_content).startswith(b"%PDF"))
            self.assertIn("Hp Pelzer Automotive Pvt Ltd.pdf", res["Content-Disposition"])

    def test_colleague_cannot_download(self):
        self.assertEqual(self._pdf(self.other, self._create().json()["id"]).status_code, 404)

    def test_letters_the_pdf_cannot_show_are_explained(self):
        res = self._pdf(self.rep, self._create(title="ट्रॉली").json()["id"])
        self.assertEqual(res.status_code, 422)
        self.assertIn("Press Print", res.json()["detail"])

    def test_amounts_read_like_the_print_page(self):
        self.assertEqual([indian_amount(x) for x in ("5", "1234.5", "107500", "12345678")], ["5", "1,234.50", "1,07,500", "1,23,45,678"])
        self.assertEqual(amount_in_words("107500.50"), "One Lakh Seven Thousand Five Hundred and Fifty Paise Only")
        self.assertEqual(amount_in_words("0"), "Zero Only")
