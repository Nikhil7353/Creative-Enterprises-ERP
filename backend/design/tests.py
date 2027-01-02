"""Design department: won lead -> drawing -> Owner -> customer -> BOM -> Production."""

import shutil
import tempfile
from decimal import Decimal

from django.contrib.auth.models import User
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import SimpleTestCase, override_settings
from rest_framework.test import APITestCase

from core.models import ROLE_DESIGN, ROLE_OWNER, ROLE_PRODUCTION, ROLE_SALES, Notification
from inventory.models import StockBalance
from masters.models import Customer, Item, Product, StoreLocation, Unit
from projects.models import Project
from sales.models import BOM, Lead, LeadProduct, Quotation, SalesOrder
from sales.tests_scoping import client_for, make_user

from . import calc
from .calc import Piece, Shape
from .models import DesignFile, DesignJob, revision_letters

MEDIA = tempfile.mkdtemp()


class CalcTests(SimpleTestCase):
    pipe = Shape(calc.SQUARE_PIPE, a=40, t=2, stock_length=6000)
    cuts = [Piece(1000, 0, 2), Piece(520, 0, 4), Piece(900, 0, 2)]

    def test_weights_match_hand_calculation(self):
        self.assertAlmostEqual(calc.unit_weight(self.pipe), 2.3864, 4)  # (40² - 36²) × 7850 / 10⁶
        self.assertAlmostEqual(calc.net_weight(self.pipe, self.cuts), 14.032, 3)  # 5.88 m
        self.assertAlmostEqual(calc.unit_weight(Shape(calc.RECT_PIPE, a=50, b=25, t=2)), (50 * 25 - 46 * 21) * 0.00785, 6)
        self.assertAlmostEqual(calc.unit_weight(Shape(calc.ROUND_PIPE, a=60, t=3)), 4.217, 3)
        self.assertAlmostEqual(calc.unit_weight(Shape(calc.ROUND_BAR, a=12)), 0.888, 3)
        self.assertAlmostEqual(calc.unit_weight(Shape(calc.ANGLE, a=40, b=40, t=5)), 2.944, 3)
        self.assertAlmostEqual(calc.unit_weight(Shape(calc.FLAT, a=50, t=6)), 2.355, 3)
        self.assertAlmostEqual(calc.net_weight(Shape(calc.SHEET, t=2), [Piece(1000, 600)]), 9.42, 3)
        self.assertEqual(calc.unit_weight(Shape(calc.SQUARE_PIPE, a=40, t=2, unit_weight=2.31)), 2.31)

    def test_powder_from_painted_area(self):
        area = calc.painted_area(self.pipe, self.cuts) + calc.painted_area(Shape(calc.SHEET, t=2), [Piece(1000, 600)])
        self.assertAlmostEqual(area, 2.1408, 4)  # 5.88 m × 160 mm + both faces of the deck
        self.assertAlmostEqual(calc.powder_kg(Shape(calc.POWDER, density=1500, microns=70), area, 40), 0.3746, 4)

    def test_whole_pipes(self):
        self.assertEqual(calc.bars_needed(self.cuts, 20, 6000).count, 20)
        # Three 1750 mm pieces fit in a 6 m pipe; the total length alone would say fewer pipes.
        self.assertEqual(calc.bars_needed([Piece(1750)], 10, 6000).count, 4)
        self.assertEqual(calc.bars_needed([Piece(2000)], 3, 6000).count, 2)  # 3 mm per cut is lost
        self.assertEqual(calc.bars_needed([Piece(6000)], 3, 6000).count, 3)
        self.assertIn("longer", calc.bars_needed([Piece(6500)], 1, 6000).problem)
        self.assertEqual(calc.bars_needed(self.cuts, 5000, 6000).count, 5000)

    def test_whole_sheets(self):
        self.assertEqual(calc.sheets_needed([Piece(1000, 600)], 20, 2500, 1250).count, 5)
        self.assertEqual(calc.sheets_needed([Piece(1250, 2500)], 2, 2500, 1250).count, 2)
        self.assertIn("does not fit", calc.sheets_needed([Piece(1300, 1300)], 1, 2500, 1250).problem)

    def test_bad_sizes_are_refused(self):
        self.assertTrue(calc.shape_problem(Shape(calc.SQUARE_PIPE, a=40, t=20)))
        self.assertTrue(calc.shape_problem(Shape(calc.MESH)))
        self.assertFalse(calc.shape_problem(self.pipe))

    def test_revision_letters(self):
        self.assertEqual([revision_letters(n) for n in (1, 2, 26, 27)], ["A", "B", "Z", "AA"])


@override_settings(MEDIA_ROOT=MEDIA)
class DesignFlowTests(APITestCase):
    @classmethod
    def tearDownClass(cls):
        super().tearDownClass()
        shutil.rmtree(MEDIA, ignore_errors=True)

    def setUp(self):
        self.owner, self.vishal = make_user("own_d", ROLE_OWNER), make_user("vis_d", ROLE_SALES)
        self.laxman, self.sachin = make_user("lax_d", ROLE_SALES), make_user("sac_d", ROLE_DESIGN)
        self.prod = make_user("prod_d", ROLE_PRODUCTION)
        self.o, self.v, self.l, self.d, self.p = (client_for(u) for u in (self.owner, self.vishal, self.laxman, self.sachin, self.prod))
        self.nos = Unit.objects.get_or_create(code="nos", defaults={"name": "Numbers", "decimal_places": 0})[0]
        self.kg = Unit.objects.get_or_create(code="kg", defaults={"name": "Kilograms", "decimal_places": 3})[0]
        self.company = Customer.objects.create(code="DSGN", name="Fabtech")
        self.product = Product.objects.create(code="TR-D", name="Platform trolley", unit=self.nos, base_selling_price_inr=Decimal("9000"))
        self.lead = Lead.objects.create(
            lead_code="LD-D-1", title="20 trolleys", company=self.company, stage="Negotiation", product=self.product, quantity=20,
            assigned_to=self.vishal, created_by=self.vishal,
        )
        LeadProduct.objects.create(lead=self.lead, product=self.product, quantity=20)

    def win(self, stage="Won"):
        res = self.v.post(f"/api/sales/crm/leads/{self.lead.id}/change_stage/", {"stage": stage, "lost_reason": "Price"}, format="json")
        self.assertEqual(res.status_code, 200, res.data)
        return DesignJob.objects.filter(lead=self.lead).first()

    def pdf(self, name="trolley.pdf"):
        return SimpleUploadedFile(name, b"%PDF-1.4 test", content_type="application/pdf")

    def upload(self, job, client=None, **extra):
        return (client or self.d).post(f"/api/design/jobs/{job.id}/revisions/", {"files": [self.pdf(), self.pdf("trolley.dwg")], **extra}, format="multipart")

    def approve_drawing(self, job):
        rev = self.upload(job, submit="true").data["revisions"][0]
        self.assertEqual(self.o.post(f"/api/design/revisions/{rev['id']}/approve/").status_code, 200)
        self.assertEqual(self.v.post(f"/api/design/revisions/{rev['id']}/customer/", {"approved": True}, format="json").status_code, 200)

    def material(self, client=None, **data):
        res = (client or self.d).post("/api/design/materials/", data, format="json")
        self.assertEqual(res.status_code, 201, res.data)
        return res.data["id"]

    def sample_lines(self):
        pipe = self.material(name="MS square pipe 40x40x2", form="square_pipe", size_a_mm=40, thickness_mm=2, stock_length_mm=6000)
        sheet = self.material(name="MS sheet 2 mm", form="sheet", thickness_mm=2, stock_length_mm=2500, stock_width_mm=1250)
        wheel = self.material(name="Castor 5 inch", form="count")
        powder = self.material(name="Powder RAL 5015", form="powder", density_kg_m3=1500, coat_microns=70)
        return [
            {"item": pipe, "coated": True, "pieces": [{"length_mm": 1000, "count": 2}, {"length_mm": 520, "count": 4}, {"length_mm": 900, "count": 2}]},
            {"item": sheet, "coated": True, "pieces": [{"label": "Deck", "length_mm": 1000, "width_mm": 600, "count": 1}]},
            {"item": wheel, "base_qty": 4},
            {"item": powder, "wastage_percent": 40},
        ]

    def make_bom(self, job, lines=None):
        res = self.d.post(f"/api/design/jobs/{job.id}/bom/", {}, format="json")
        self.assertEqual(res.status_code, 201, res.data)
        saved = self.d.put(f"/api/design/boms/{res.data['id']}/", {"lines": lines or self.sample_lines()}, format="json")
        self.assertEqual(saved.status_code, 200, saved.data)
        return saved.data

    # ------------------------------------------------------------ jobs

    def test_winning_a_lead_opens_one_job_for_the_designer(self):
        job = self.win()
        self.assertEqual((job.title, job.quantity, job.designer, job.status), ("Platform trolley", 20, self.sachin, "New"))
        self.assertTrue(Notification.objects.filter(recipient=self.sachin, link_path=f"/design/jobs/{job.id}").exists())
        self.win("Won")
        self.assertEqual(DesignJob.objects.count(), 1)

    def test_each_product_gets_its_own_job(self):
        LeadProduct.objects.create(lead=self.lead, custom_name="SS rack 6 shelves", quantity=5)
        self.win()
        self.assertEqual(sorted(DesignJob.objects.values_list("title", flat=True)), ["Platform trolley", "SS rack 6 shelves"])

    def test_lead_created_or_edited_as_won_also_opens_a_job(self):
        res = self.v.post("/api/sales/crm/leads/", {"title": "Quick win", "stage": "Won", "company": self.company.id, "product_lines": [{"product": self.product.id, "quantity": "3"}]}, format="json")
        self.assertEqual(res.status_code, 201, res.data)
        self.assertEqual(DesignJob.objects.get(lead=res.data["id"]).quantity, 3)
        self.assertEqual(self.v.patch(f"/api/sales/crm/leads/{self.lead.id}/", {"stage": "Won"}, format="json").status_code, 200)
        self.assertEqual(self.lead.design_jobs.count(), 1)

    def test_losing_the_order_stops_the_work_and_winning_it_back_resumes(self):
        job = self.win()
        self.win("Negotiation")
        self.assertEqual(self.upload(job).status_code, 400)
        self.win()
        self.assertEqual(self.upload(job).status_code, 201)
        self.assertEqual(self.lead.design_jobs.count(), 1)

    def test_owner_deleting_the_lead_puts_the_job_on_hold(self):
        job = self.win()
        self.assertEqual(self.o.delete(f"/api/sales/crm/leads/{self.lead.id}/").status_code, 204)
        job.refresh_from_db()
        self.assertTrue(job.on_hold)

    def test_old_won_leads_can_be_sent_to_design(self):
        Lead.objects.filter(pk=self.lead.pk).update(stage="Won")
        self.assertEqual([x["id"] for x in self.v.get("/api/design/won-leads/").data], [self.lead.id])
        self.assertEqual(self.l.post("/api/design/won-leads/", {"lead": self.lead.id}, format="json").status_code, 404)
        self.assertEqual(self.v.post("/api/design/won-leads/", {"lead": self.lead.id}, format="json").status_code, 201)
        self.assertEqual(self.v.post("/api/design/won-leads/", {"lead": self.lead.id}, format="json").status_code, 400)

    def test_specs_come_from_the_quotation_without_prices(self):
        project = Project.objects.create(project_code="PRJ-D", title="T", customer=self.company, owner=self.owner)
        Quotation.objects.create(
            quote_number="Q-D", lead=self.lead, project=project, customer=self.company, product=self.product, title="T", quantity=20, unit=self.nos,
            selling_price_inr=Decimal("181818"), status="Accepted", dimensions="1000 x 600", load_capacity="300 kg", created_by=self.vishal,
        )
        job = self.win()
        body = self.d.get(f"/api/design/jobs/{job.id}/")
        self.assertEqual((body.data["dimensions"], body.data["load_capacity"]), ("1000 x 600", "300 kg"))
        self.assertNotIn("181818", str(body.data))

    # ------------------------------------------------------------ drawings

    def test_full_drawing_round_with_changes(self):
        job = self.win()
        body = self.upload(job, note="First version", submit="true").data
        rev = body["revisions"][0]
        self.assertEqual((rev["label"], rev["status"], body["status"], len(rev["files"])), ("Rev A", "With Owner", "Drawing With Owner", 2))
        act = f"/api/design/revisions/{rev['id']}/"
        self.assertEqual(self.d.post(act + "approve/").status_code, 403)
        self.assertEqual(self.v.post(act + "approve/").status_code, 403)
        self.assertEqual(self.o.post(act + "send_back/", {"reason": "x"}, format="json").status_code, 400)
        self.assertEqual(self.upload(job).status_code, 400)  # can't change it while the Owner has it
        self.assertEqual(self.o.post(act + "send_back/", {"reason": "Add wheel brakes"}, format="json").data["status"], "Changes Needed")

        rev = self.upload(job, submit="true").data["revisions"][0]
        act = f"/api/design/revisions/{rev['id']}/"
        self.assertEqual(rev["label"], "Rev B")
        self.assertEqual(self.v.post(act + "customer/", {"approved": True}, format="json").status_code, 400)  # Owner first
        self.assertEqual(self.o.post(act + "approve/").data["status"], "Drawing With Customer")
        self.assertTrue(Notification.objects.filter(recipient=self.vishal, title__startswith="Send drawing to customer").exists())
        self.assertEqual(self.d.post(act + "customer/", {"approved": True}, format="json").status_code, 403)
        self.assertEqual(self.l.post(act + "customer/", {"approved": True}, format="json").status_code, 404)
        self.assertEqual(self.v.post(act + "customer/", {"approved": False, "reason": "Handle higher"}, format="json").data["status"], "Changes Needed")

        self.approve_drawing(job)
        job.refresh_from_db()
        self.assertEqual((job.status, job.revisions.count()), ("Make BOM", 3))

    def test_files_are_private(self):
        job = self.win()
        files = self.upload(job).data["revisions"][0]["files"]
        urls = [f"/api/design/files/{f['id']}/" for f in files]
        seen = self.v.get(urls[0])
        self.assertEqual((seen.status_code, seen["Content-Type"], b"".join(seen.streaming_content)), (200, "application/pdf", b"%PDF-1.4 test"))
        self.assertIn("attachment", self.d.get(urls[1])["Content-Disposition"])
        self.assertEqual([self.l.get(urls[0]).status_code, self.p.get(urls[0]).status_code], [404, 403])
        self.client.credentials()
        self.assertEqual(self.client.get(urls[0]).status_code, 401)
        self.assertEqual(self.v.delete(urls[0]).status_code, 403)
        self.assertEqual(self.d.delete(urls[0]).status_code, 200)
        DesignFile.objects.get(pk=files[1]["id"]).file.delete(save=False)
        self.assertEqual(self.d.get(urls[1]).status_code, 404)  # already gone from the server: a clear message, no crash

    def test_unsafe_or_empty_uploads_are_refused(self):
        job = self.win()
        for bad in ("page.html", "run.exe", "picture.svg"):
            res = self.d.post(f"/api/design/jobs/{job.id}/revisions/", {"files": [self.pdf(bad)]}, format="multipart")
            self.assertEqual(res.status_code, 400, bad)
        self.assertEqual(self.d.post(f"/api/design/jobs/{job.id}/revisions/", {}, format="multipart").status_code, 400)
        self.assertEqual(job.revisions.count(), 0)
        self.assertEqual(self.v.post(f"/api/design/jobs/{job.id}/files/", {"files": [self.pdf("sketch.jpg")]}, format="multipart").status_code, 201)

    # ------------------------------------------------------------ who sees what

    def test_each_person_sees_only_their_jobs(self):
        job = self.win()
        other = make_user("two_d", ROLE_DESIGN)
        counts = [len(c.get("/api/design/jobs/").data) for c in (self.o, self.v, self.l, self.d, client_for(other))]
        self.assertEqual(counts, [1, 1, 0, 1, 0])
        self.assertEqual(self.p.get("/api/design/jobs/").status_code, 403)
        self.assertEqual(self.d.patch(f"/api/design/jobs/{job.id}/", {"designer": other.id}, format="json").status_code, 403)
        self.assertEqual(self.o.patch(f"/api/design/jobs/{job.id}/", {"designer": other.id}, format="json").status_code, 200)
        self.assertEqual(self.d.get(f"/api/design/jobs/{job.id}/").status_code, 404)
        self.assertEqual(self.v.patch(f"/api/design/jobs/{job.id}/", {"brief": "Blue colour", "due_date": "2027-01-15"}, format="json").status_code, 200)

    def test_designer_never_reaches_prices(self):
        blocked = [
            "/api/sales/orders/", "/api/sales/quotations/", "/api/sales/crm/leads/", "/api/masters/products/", "/api/masters/items/", "/api/masters/customers/",
            "/api/finance/invoices/", "/api/purchasing/orders/", "/api/dashboard/", "/api/admin/approvals/", "/api/sales/boms/", "/api/projects/list/", "/api/sales/quotation-settings/",
        ]
        for url in blocked:
            self.assertIn(self.d.get(url).status_code, (403, 404), url)
        self.assertEqual(self.d.get("/api/sales/orders/").status_code, 403)
        self.win()
        found = self.d.get("/api/search/?q=Fabtech").data["results"]
        self.assertEqual({r["type"] for r in found}, {"Design job"})

        job = DesignJob.objects.get()
        bom = self.make_bom(job)
        self.assertNotIn("cost", str(bom))
        self.assertEqual(self.d.patch(f"/api/design/materials/{bom['lines'][0]['item']}/", {"standard_cost_inr": 60}, format="json").status_code, 403)
        for client in (self.v, self.l):
            self.assertEqual(client.get(f"/api/design/boms/{bom['id']}/").status_code, 403)
            self.assertEqual(client.get("/api/design/materials/").status_code, 403)

    # ------------------------------------------------------------ BOM

    def test_bom_is_worked_out_from_sizes(self):
        job = self.win()
        bom = self.make_bom(job)
        pipe, sheet, wheel, powder = bom["calculated"]["lines"]
        self.assertEqual((pipe["qty_per_unit"], pipe["whole_count"], pipe["order_qty"]), ("14.032", 20, "280.640"))
        self.assertEqual((sheet["qty_per_unit"], sheet["whole_count"], sheet["order_qty"]), ("9.420", 5, "188.400"))
        self.assertEqual(sheet["need_qty"], "245.313")
        self.assertEqual((wheel["qty_per_unit"], Decimal(wheel["order_qty"])), ("4.000", 80))
        self.assertEqual(powder["qty_per_unit"], "0.375")
        stored = BOM.objects.get(pk=bom["id"])
        self.assertEqual([str(ln.qty_per_unit) for ln in stored.lines.all()], ["14.032", "9.420", "4.000", "0.375"])
        self.assertEqual(stored.lines.first().pieces.count(), 3)

    def test_wastage_stock_and_owner_cost(self):
        job = self.win()
        lines = self.sample_lines()
        lines[0]["wastage_percent"] = 5
        pipe = Item.objects.get(pk=lines[0]["item"])
        StockBalance.objects.create(item=pipe, store_location=pipe.default_location, quantity_on_hand=Decimal("200"))
        self.o.patch(f"/api/design/materials/{pipe.id}/", {"standard_cost_inr": 60}, format="json")
        url = f"/api/design/jobs/{job.id}/calculate/"
        row = self.d.post(url, {"lines": lines}, format="json").data["lines"][0]
        self.assertEqual((row["qty_per_unit"], row["whole_count"], row["in_stock"]), ("14.734", 21, "200.000"))  # 294.68 kg / 14.318 kg = 20.6 pipes
        self.assertEqual((row["short_qty"], row["short_whole"]), ("100.686", 8))
        totals = self.o.post(url, {"lines": lines}, format="json").data["totals"]
        self.assertEqual((totals["cost"], len(totals["no_price"])), ("884.04", 3))

    def test_bom_waits_for_the_customer_then_the_owner(self):
        job = self.win()
        bom = self.make_bom(job)
        act = f"/api/design/boms/{bom['id']}/"
        self.assertEqual(self.d.post(act + "submit/").status_code, 400)
        self.approve_drawing(job)
        self.assertEqual(self.d.post(act + "submit/").data["status"], "With Owner")
        self.assertEqual(self.d.put(act, {"lines": []}, format="json").status_code, 400)
        self.assertEqual(self.d.post(act + "approve/").status_code, 403)
        waiting = self.o.get("/api/admin/approvals/").data
        self.assertEqual(([x["kind"] for x in waiting["design"]], waiting["counts"]["total"]), (["bom"], 1))
        self.assertEqual(self.o.get("/api/admin/approvals/count/").data["total"], 1)
        self.assertEqual(self.o.post(act + "send_back/", {"reason": "Use 50 mm pipe"}, format="json").data["status"], "Draft")
        self.assertEqual(self.d.post(act + "submit/").status_code, 200)
        self.assertEqual(self.o.post(act + "approve/").data["status"], "Approved")
        job.refresh_from_db()
        self.assertEqual(job.status, "Ready")
        # Sizes under an approved BOM are frozen, and the general BOM API can't touch it either.
        item = bom["lines"][0]["item"]
        self.assertEqual(self.d.patch(f"/api/design/materials/{item}/", {"thickness_mm": 3}, format="json").status_code, 400)
        self.assertEqual(self.d.patch(f"/api/design/materials/{item}/", {"wastage_percent": 3}, format="json").status_code, 200)
        self.assertEqual(self.p.post(f"/api/sales/boms/{bom['id']}/add_line/", {"item": item, "qty_per_unit": 1}, format="json").status_code, 400)
        self.assertEqual(self.v.delete(f"/api/sales/boms/{bom['id']}/").status_code, 400)

    def test_unfinished_bom_cannot_be_sent(self):
        job = self.win()
        self.approve_drawing(job)
        lines = self.sample_lines()
        lines[2]["base_qty"] = 0
        bom = self.make_bom(job, lines)
        self.assertIn("Castor", str(self.d.post(f"/api/design/boms/{bom['id']}/submit/").data))
        twice = [lines[0], lines[0]]
        self.assertEqual(self.d.put(f"/api/design/boms/{bom['id']}/", {"lines": twice}, format="json").status_code, 400)

    def test_drawing_change_after_approval_needs_a_new_bom(self):
        job = self.win()
        self.approve_drawing(job)
        bom = self.make_bom(job)
        self.d.post(f"/api/design/boms/{bom['id']}/submit/")
        self.o.post(f"/api/design/boms/{bom['id']}/approve/")
        self.approve_drawing(job)  # Rev B
        job.refresh_from_db()
        self.assertEqual(job.status, "Make BOM")
        self.assertTrue(self.d.get(f"/api/design/boms/{bom['id']}/").data["drawing_outdated"])
        second = self.d.post(f"/api/design/jobs/{job.id}/bom/", {}, format="json").data
        self.assertEqual((second["version"], len(second["lines"]), second["calculated"]["lines"][0]["qty_per_unit"]), (2, 4, "14.032"))
        self.d.post(f"/api/design/boms/{second['id']}/submit/")
        self.o.post(f"/api/design/boms/{second['id']}/approve/")
        self.assertEqual(list(BOM.objects.order_by("version").values_list("status", flat=True)), ["Archived", "Approved"])

    def test_discarding_a_new_version_brings_the_approved_one_back(self):
        job = self.win()
        self.approve_drawing(job)
        bom = self.make_bom(job)
        self.d.post(f"/api/design/boms/{bom['id']}/submit/")
        self.o.post(f"/api/design/boms/{bom['id']}/approve/")
        self.assertEqual(self.d.delete(f"/api/design/boms/{bom['id']}/").status_code, 400)
        second = self.d.post(f"/api/design/jobs/{job.id}/bom/", {}, format="json").data
        job.refresh_from_db()
        self.assertEqual(job.status, "Make BOM")
        self.assertEqual(self.d.delete(f"/api/design/boms/{second['id']}/").status_code, 204)
        job.refresh_from_db()
        self.assertEqual(job.status, "Ready")

    def test_owner_adds_the_designer_from_users_and_roles(self):
        body = {"username": "new.designer", "first_name": "New", "password": "Factory-floor-42", "roles": ["Design"]}
        self.assertEqual(self.o.post("/api/admin/users/", body, format="json").status_code, 201)
        self.assertIn("Design", [r["name"] for r in self.o.get("/api/admin/roles/").data])

    def test_production_waits_for_the_design(self):
        project = Project.objects.create(project_code="PRJ-D2", title="T", customer=self.company, owner=self.owner)
        job = self.win()
        quote = Quotation.objects.create(
            quote_number="Q-D2", lead=self.lead, project=project, customer=self.company, product=self.product, title="T", quantity=20, unit=self.nos,
            selling_price_inr=Decimal("180000"), status="Accepted", created_by=self.vishal,
        )
        self.assertEqual(self.v.post(f"/api/sales/quotations/{quote.id}/convert_to_order/").status_code, 201)
        order = SalesOrder.objects.get(source_quotation=quote)
        job.refresh_from_db()
        self.assertEqual(job.sales_order, order)
        # A standard BOM on the product must not let the order slip past Design.
        BOM.objects.create(bom_code="STD", product=self.product, title="Standard", status="Approved")
        start = lambda: self.p.post("/api/production/work-orders/", {"sales_order": order.id}, format="json")
        self.assertEqual(start().status_code, 400)
        self.approve_drawing(job)
        bom = self.make_bom(job)
        self.d.post(f"/api/design/boms/{bom['id']}/submit/")
        self.o.post(f"/api/design/boms/{bom['id']}/approve/")
        res = start()
        self.assertEqual((res.status_code, res.data["bom"]), (201, bom["id"]), res.data)

    def test_standard_product_can_skip_design(self):
        job = self.win()
        url = f"/api/design/jobs/{job.id}/skip/"
        self.assertEqual(self.v.post(url, {"reason": "Same as last time"}, format="json").status_code, 403)
        self.assertEqual(self.d.post(url, {}, format="json").status_code, 400)
        self.assertEqual(self.d.post(url, {"reason": "Same as last time"}, format="json").data["status"], "Not Needed")
        self.assertEqual(self.upload(job).status_code, 400)
        self.assertEqual(self.o.post(url, {"reopen": True}, format="json").data["status"], "New")

    def test_material_checks(self):
        bad = self.d.post("/api/design/materials/", {"name": "Bad pipe", "form": "square_pipe", "size_a_mm": 20, "thickness_mm": 12}, format="json")
        self.assertEqual(bad.status_code, 400)
        self.material(name="Bolt M8", form="count")
        self.assertEqual(self.d.post("/api/design/materials/", {"name": "bolt m8", "form": "count"}, format="json").status_code, 400)
        self.assertEqual(self.d.post("/api/design/materials/", {"name": "NaN", "form": "count", "wastage_percent": "nan"}, format="json").status_code, 400)

    def test_tasks_who_sees_and_gives_them(self):
        job, other = self.win(), make_user("two_t", ROLE_DESIGN)
        o2 = client_for(other)
        url = "/api/design/tasks/"
        given = self.o.post(url, {"title": "Measure the site", "assignee": self.sachin.id, "job": job.id, "due_date": "2020-01-01"}, format="json")
        self.assertEqual((given.status_code, given.data["task_key"], given.data["job_code"]), (201, "DT-001", job.job_code))
        self.assertTrue(given.data["days_left"] < 0)
        self.assertTrue(Notification.objects.filter(recipient=self.sachin, link_path=f"/design/tasks?task={given.data['id']}").exists())
        own = self.d.post(url, {"title": "Clean up rack drawing", "assignee": other.id}, format="json").data
        self.assertEqual(own["assignee"], self.sachin.id)
        open_one = self.o.post(url, {"title": "Anyone"}, format="json").data
        self.assertEqual([len(c.get(url).data["tasks"]) for c in (self.o, self.d, o2)], [3, 3, 1])
        self.assertEqual([c.get(url).status_code for c in (self.v, self.p)], [403, 403])
        self.assertEqual(o2.patch(f"{url}{own['id']}/", {"status": "Done"}, format="json").status_code, 404)
        self.assertEqual(self.d.patch(f"{url}{own['id']}/", {"assignee": other.id}, format="json").status_code, 403)
        self.assertEqual(self.d.delete(f"{url}{given.data['id']}/").status_code, 403)
        self.assertEqual(self.d.delete(f"{url}{own['id']}/").status_code, 204)
        self.assertEqual(o2.patch(f"{url}{open_one['id']}/", {"status": "In Progress"}, format="json").data["assignee"], other.id)
        self.assertEqual(o2.post(url, {"title": "x", "job": job.id}, format="json").status_code, 400)  # not their job

    def test_task_steps_comments_and_finishing(self):
        url = f"/api/design/tasks/{self.o.post('/api/design/tasks/', {'title': 'BOM for rack', 'assignee': self.sachin.id}, format='json').data['id']}/"
        steps = [{"id": "a", "text": "List pipes", "done": True}, {"text": "  "}, {"text": "List wheels"}]
        self.assertEqual([(s["text"], s["done"]) for s in self.d.patch(url, {"checklist": steps}, format="json").data["checklist"]], [("List pipes", True), ("List wheels", False)])
        self.assertEqual(self.d.post(url + "comments/", {"body": " "}, format="json").status_code, 400)
        self.assertEqual(self.d.post(url + "comments/", {"body": "Need wheel size"}, format="json").data["comments"][0]["author_name"], self.sachin.get_full_name() or self.sachin.username)
        done = self.d.patch(url, {"status": "Done"}, format="json").data
        self.assertTrue(done["completed_at"])
        self.assertEqual(Notification.objects.filter(recipient=self.owner, entity_type="DesignTask").count(), 2)
        self.assertIsNone(self.o.patch(url, {"status": "To Do"}, format="json").data["completed_at"])
        for bad in ({"title": ""}, {"status": "Nope"}, {"due_date": "soon"}, {"checklist": "x"}, {"assignee": self.vishal.id}):
            self.assertEqual(self.o.patch(url, bad, format="json").status_code, 400, bad)

    def test_dashboard_counts(self):
        job = self.win()
        self.d.patch(f"/api/design/jobs/{job.id}/", {"due_date": "2020-01-01"}, format="json")
        data = self.d.get("/api/design/dashboard/").data
        self.assertEqual((data["counts"]["new"], data["counts"]["late"], data["to_do_total"]), (1, 1, 1))
        self.assertEqual(self.v.get("/api/design/dashboard/").status_code, 403)


class OrderProgressFollowsDesignTests(APITestCase):
    def setUp(self):
        self.user = User.objects.create_user("opd", password="x")
        self.lead = Lead.objects.create(lead_code="LD-OPD", title="Racks", stage="Won", assigned_to=self.user, created_by=self.user)
        self.jobs = [DesignJob.objects.create(job_code=f"DJ-OPD-{i}", title="Rack", lead=self.lead) for i in range(2)]

    def _move(self, job, status):
        from design.services import move_order_progress

        job.status = status
        job.save(update_fields=["status"])
        move_order_progress(DesignJob.objects.get(pk=job.pk))
        self.lead.refresh_from_db()
        return self.lead.work_step

    def test_moves_only_forward_and_waits_for_every_job(self):
        a, b = self.jobs
        self.assertEqual(self._move(a, DesignJob.STATUS_IN_PROGRESS), "Design")
        self.assertEqual(self._move(a, DesignJob.STATUS_READY), "Design")
        self.assertEqual(self._move(b, DesignJob.STATUS_NOT_NEEDED), "Production")
        Lead.objects.filter(pk=self.lead.pk).update(work_step="Dispatched")
        self.assertEqual(self._move(b, DesignJob.STATUS_IN_PROGRESS), "Dispatched")
