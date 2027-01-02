import json
from datetime import timedelta
from decimal import Decimal
from tempfile import TemporaryDirectory

from django.contrib.auth.models import User
from django.core.management import call_command
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase, override_settings
from rest_framework.test import APIClient

from core.models import AuditLog, get_effective_today
from masters.models import Customer, Product
from projects.models import Project
from sales.models import FollowUp, Lead, Quotation, SalesContact, SalesPaymentCollection, SalesTask


class SalesCRMAndRBACTests(TestCase):
    def setUp(self):
        call_command("seed_demo", "--reset")
        self.client = APIClient()

    def _login(self, username: str):
        res = self.client.post("/api/auth/login/", {"username": username, "password": "creative123"}, format="json")
        self.assertEqual(res.status_code, 200, res.data)
        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {res.data['access']}")
        return res.data["user"]

    def test_contact_and_company_profiles_save_all_optional_details(self):
        self._login("sales")

        company_response = self.client.post(
            "/api/masters/customers/",
            {
                "code": "CUST-PROFILE-01",
                "name": "Northstar Fabrication",
                "tax_name": "Northstar Fabrication Private Limited",
                "company_type": "Industrial",
                "website": "https://northstar.example",
                "country": "India",
                "state": "Maharashtra",
                "city": "Pune",
                "pincode": "411001",
                "gstin": "27ABCDE1234F1Z5",
                "billing_address": "Accounts, 12 Industrial Estate",
                "shipping_address": "Warehouse, 8 MIDC Road",
            },
            format="json",
        )
        self.assertEqual(company_response.status_code, 201, company_response.data)
        self.assertEqual(company_response.data["tax_name"], "Northstar Fabrication Private Limited")
        self.assertEqual(company_response.data["billing_address"], "Accounts, 12 Industrial Estate")
        self.assertEqual(company_response.data["shipping_address"], "Warehouse, 8 MIDC Road")

        contact_response = self.client.post(
            "/api/sales/crm/contacts/",
            {
                "company": company_response.data["id"],
                "first_name": "Anika",
                "last_name": "Shah",
                "phone": "+91 98765 43210",
                "whatsapp": "+91 98765 43211",
                "email": "anika@northstar.example",
                "date_of_birth": "1990-04-12",
                "anniversary_date": "2015-11-20",
                "country": "India",
                "state": "Maharashtra",
                "city": "Pune",
                "pincode": "411002",
                "address": "4 River View Road",
                "linkedin_url": "https://linkedin.com/in/anika-shah",
                "twitter_url": "https://x.com/anikashah",
                "youtube_url": "https://youtube.com/@northstar",
                "facebook_url": "https://facebook.com/anika.shah",
                "instagram_url": "https://instagram.com/anika.shah",
                "tags": ["Decision maker", "VIP"],
                "alternate_phone_1": "+91 98765 43212",
                "alternate_phone_2": "+91 98765 43213",
            },
            format="json",
        )
        self.assertEqual(contact_response.status_code, 201, contact_response.data)
        self.assertEqual(contact_response.data["company_name"], "Northstar Fabrication")
        self.assertEqual(contact_response.data["company_name_text"], "")
        self.assertEqual(contact_response.data["full_name"], "Anika Shah")
        self.assertEqual(contact_response.data["first_name"], "Anika")
        self.assertEqual(contact_response.data["last_name"], "Shah")
        self.assertEqual(contact_response.data["date_of_birth"], "1990-04-12")
        self.assertEqual(contact_response.data["anniversary_date"], "2015-11-20")
        self.assertEqual(contact_response.data["tags"], ["Decision maker", "VIP"])
        self.assertEqual(contact_response.data["instagram_url"], "https://instagram.com/anika.shah")
        self.assertEqual(contact_response.data["alternate_phone_2"], "+91 98765 43213")

        update_response = self.client.patch(
            f"/api/sales/crm/contacts/{contact_response.data['id']}/",
            {"last_name": "Desai"},
            format="json",
        )
        self.assertEqual(update_response.status_code, 200, update_response.data)
        self.assertEqual(update_response.data["full_name"], "Anika Desai")

        unlisted_company_response = self.client.post(
            "/api/sales/crm/contacts/",
            {
                "first_name": "Ravi",
                "last_name": "Patel",
                "company_name_text": "New Prospect Industries",
                "phone": "+91 98765 43214",
            },
            format="json",
        )
        self.assertEqual(unlisted_company_response.status_code, 201, unlisted_company_response.data)
        self.assertIsNone(unlisted_company_response.data["company"])
        self.assertEqual(unlisted_company_response.data["company_name"], "New Prospect Industries")

    def test_lead_supports_pipeline_owner_close_date_contacts_and_product_lines(self):
        # Only the Owner may assign a lead to someone else (salespeople see only their own work).
        self._login("owner")
        owner = User.objects.get(username="owner")
        customer = Customer.objects.first()
        products = list(Product.objects.order_by("id")[:2])
        self.assertEqual(len(products), 2)

        primary_contact = SalesContact.objects.create(
            company=customer,
            company_type=customer.company_type,
            full_name="Primary Lead Contact",
            phone="9890000001",
        )
        additional_contact = SalesContact.objects.create(
            company=customer,
            company_type=customer.company_type,
            full_name="Additional Lead Contact",
            phone="9890000002",
        )
        close_date = get_effective_today() + timedelta(days=30)

        response = self.client.post(
            "/api/sales/crm/leads/",
            {
                "title": "Multi-product ERP lead",
                "pipeline": "Online Leads",
                "company": customer.id,
                "contact": primary_contact.id,
                "additional_contacts": [additional_contact.id],
                "product_lines": [
                    {"product": products[0].id, "quantity": "2.000"},
                    {"product": products[1].id, "quantity": "3.000"},
                ],
                "product": products[0].id,
                "quantity": "2.000",
                "expected_close_date": close_date.isoformat(),
                "assigned_to": owner.id,
                "source": "Website",
                "confirm_duplicate": True,
            },
            format="json",
        )

        self.assertEqual(response.status_code, 201, response.data)
        self.assertEqual(response.data["pipeline"], "Online Leads")
        self.assertEqual(response.data["assigned_to"], owner.id)
        self.assertEqual(response.data["expected_close_date"], close_date.isoformat())
        self.assertEqual(response.data["additional_contacts"], [additional_contact.id])
        self.assertEqual(response.data["additional_contact_names"], ["Additional Lead Contact"])
        self.assertEqual(len(response.data["product_lines"]), 2)
        self.assertEqual(response.data["product_lines"][0]["product"], products[0].id)
        expected_value = sum(
            (product.base_selling_price_inr * quantity for product, quantity in zip(products, (2, 3))),
            Decimal("0.00"),
        ).quantize(Decimal("0.01"))
        self.assertEqual(Decimal(response.data["estimated_value_inr"]), expected_value)

        update = self.client.patch(
            f"/api/sales/crm/leads/{response.data['id']}/",
            {
                "product_lines": [{"product": products[1].id, "quantity": "4.000"}],
                "product": products[1].id,
                "quantity": "4.000",
            },
            format="json",
        )
        self.assertEqual(update.status_code, 200, update.data)
        self.assertEqual(len(update.data["product_lines"]), 1)
        self.assertEqual(update.data["product_lines"][0]["quantity"], "4.000")

        close = self.client.patch(
            f"/api/sales/crm/leads/{response.data['id']}/",
            {"stage": "Won"},
            format="json",
        )
        self.assertEqual(close.status_code, 200, close.data)
        self.assertEqual(close.data["actual_close_date"], get_effective_today().isoformat())

        reopen = self.client.post(
            f"/api/sales/crm/leads/{response.data['id']}/change_stage/",
            {"stage": "Negotiation"},
            format="json",
        )
        self.assertEqual(reopen.status_code, 200, reopen.data)
        self.assertIsNone(reopen.data["actual_close_date"])

    def test_lead_notes_tags_and_project_quotation_actions(self):
        self._login("sales")
        customer = Customer.objects.first()
        product = Product.objects.first()
        lead_response = self.client.post(
            "/api/sales/crm/leads/",
            {
                "title": "Quotation from CRM lead",
                "company": customer.id,
                "product": product.id,
                "quantity": "2.000",
                "tags": ["Priority", "Trade Show"],
            },
            format="json",
        )
        self.assertEqual(lead_response.status_code, 201, lead_response.data)
        lead_id = lead_response.data["id"]
        self.assertEqual(lead_response.data["tags"], ["Priority", "Trade Show"])

        note_response = self.client.post(
            f"/api/sales/crm/leads/{lead_id}/add_note/",
            {"note": "Confirm the requested delivery window."},
            format="json",
        )
        self.assertEqual(note_response.status_code, 200, note_response.data)
        self.assertIn("Confirm the requested delivery window.", note_response.data["notes"])
        self.assertTrue(
            AuditLog.objects.filter(
                entity_type="Lead",
                entity_id=str(lead_id),
                action="ADD_LEAD_NOTE",
            ).exists()
        )
        empty_note = self.client.post(
            f"/api/sales/crm/leads/{lead_id}/add_note/",
            {"note": "  "},
            format="json",
        )
        self.assertEqual(empty_note.status_code, 400, empty_note.data)

        project = Project.objects.filter(customer=customer).first()
        if not project:
            project = Project.objects.create(
                project_code="PRJ-TEST-LEAD-QUOTE",
                customer=customer,
                title="CRM quotation test project",
                owner=User.objects.get(username="owner"),
                is_demo=False,
            )
        quotation_response = self.client.post(
            "/api/sales/quotations/",
            {
                "lead": lead_id,
                "project": project.id,
                "customer": project.customer_id,
                "product": product.id,
                "title": lead_response.data["title"],
                "quantity": "2.000",
                "unit": product.unit_id,
                "selling_price_inr": "12500.00",
                "notes": f"Created from {lead_response.data['lead_code']}",
            },
            format="json",
        )
        self.assertEqual(quotation_response.status_code, 201, quotation_response.data)
        self.assertEqual(quotation_response.data["lead"], lead_id)
        self.assertEqual(quotation_response.data["lead_code"], lead_response.data["lead_code"])
        quotation = Quotation.objects.get(pk=quotation_response.data["id"])
        self.assertEqual(quotation.lead_id, lead_id)
        self.assertFalse(quotation.is_demo)

    def test_lead_document_upload_is_optional_and_validated(self):
        self._login("sales")
        customer = Customer.objects.first()
        product = Product.objects.first()
        contact = SalesContact.objects.create(
            company=customer,
            company_type=customer.company_type,
            full_name="Document Lead Contact",
            phone="9890000003",
            created_by=User.objects.get(username="sales"),
        )

        with TemporaryDirectory() as media_root, override_settings(MEDIA_ROOT=media_root):
            response = self.client.post(
                "/api/sales/crm/leads/",
                {
                    "title": "Lead with supporting document",
                    "company": str(customer.id),
                    "contact": str(contact.id),
                    "additional_contacts": "[]",
                    "product_lines": json.dumps([{
                        "product": product.id,
                        "quantity": "2.000",
                    }]),
                    "product": str(product.id),
                    "quantity": "2.000",
                    "source": "Website",
                    "document": SimpleUploadedFile(
                        "customer-rfq.pdf",
                        b"%PDF-1.4 sample",
                        content_type="application/pdf",
                    ),
                },
                format="multipart",
            )
            self.assertEqual(response.status_code, 201, response.data)
            self.assertEqual([d["name"] for d in response.data["documents"]], ["customer-rfq.pdf"])
            self.assertEqual(len(response.data["product_lines"]), 1)

            update = self.client.patch(
                f"/api/sales/crm/leads/{response.data['id']}/",
                {"notes": "Attachment retained when no replacement is selected."},
                format="json",
            )
            self.assertEqual(update.status_code, 200, update.data)
            self.assertEqual(update.data["documents"], response.data["documents"])

            invalid_upload = self.client.post(
                "/api/sales/crm/leads/",
                {
                    "title": "Lead with unsupported attachment",
                    "document": SimpleUploadedFile("payload.exe", b"not allowed"),
                },
                format="multipart",
            )
            self.assertEqual(invalid_upload.status_code, 400, invalid_upload.data)

    def test_lead_activity_returns_stage_and_followup_history(self):
        self._login("sales")
        lead_response = self.client.post(
            "/api/sales/crm/leads/",
            {"title": "Lead with activity history"},
            format="json",
        )
        self.assertEqual(lead_response.status_code, 201, lead_response.data)
        lead_id = lead_response.data["id"]

        stage_response = self.client.post(
            f"/api/sales/crm/leads/{lead_id}/change_stage/",
            {"stage": "Contacted"},
            format="json",
        )
        self.assertEqual(stage_response.status_code, 200, stage_response.data)

        followup_response = self.client.post(
            "/api/sales/crm/followups/",
            {
                "lead": lead_id,
                "followup_type": "Call",
                "subject": "Discuss requirements",
                "due_date": get_effective_today().isoformat(),
            },
            format="json",
        )
        self.assertEqual(followup_response.status_code, 201, followup_response.data)

        completion_response = self.client.post(
            f"/api/sales/crm/followups/{followup_response.data['id']}/complete/",
            {"outcome": "Customer requested a revised proposal."},
            format="json",
        )
        self.assertEqual(completion_response.status_code, 200, completion_response.data)

        followup_id = followup_response.data["id"]
        followup_activity = self.client.get(f"/api/sales/crm/followups/{followup_id}/activity/")
        self.assertEqual(followup_activity.status_code, 200, followup_activity.data)
        self.assertEqual(
            [entry["action"] for entry in followup_activity.data],
            ["COMPLETE_FOLLOWUP", "SCHEDULE_FOLLOWUP"],
        )
        self.assertTrue(all(entry["entity_id"] == str(followup_id) for entry in followup_activity.data))

        activity_response = self.client.get(f"/api/sales/crm/leads/{lead_id}/activity/")
        self.assertEqual(activity_response.status_code, 200, activity_response.data)
        actions = {entry["action"] for entry in activity_response.data}
        self.assertTrue({
            "CREATE_LEAD",
            "CHANGE_LEAD_STAGE",
            "SCHEDULE_FOLLOWUP",
            "COMPLETE_FOLLOWUP",
        }.issubset(actions))
        self.assertTrue(any(
            entry["reason"] == "Customer requested a revised proposal."
            for entry in activity_response.data
        ))

    def test_rbac_blocks_non_sales_roles_from_sales_crm(self):
        for role_user in ("production", "stores", "purchase", "qc", "dispatch", "finance"):
            self._login(role_user)
            self.assertEqual(self.client.get("/api/sales/crm/dashboard/").status_code, 403)
            self.assertEqual(self.client.get("/api/sales/crm/leads/").status_code, 403)
            self.assertEqual(self.client.get("/api/sales/crm/contacts/").status_code, 403)
            self.assertEqual(self.client.get("/api/sales/crm/followups/").status_code, 403)
            self.assertEqual(self.client.get("/api/sales/crm/payments/").status_code, 403)
            self.assertEqual(self.client.get("/api/sales/crm/tasks/").status_code, 403)

    def test_salesman_full_crm_workflow_and_activity_logs(self):
        self._login("sales")
        today = get_effective_today()

        # 1. Dashboard loads with KPIs, summary_strip, chart series, and filters
        dash = self.client.get("/api/sales/crm/dashboard/?date_range=this_month")
        self.assertEqual(dash.status_code, 200, dash.data)
        self.assertGreaterEqual(dash.data["kpis"]["domestic_companies"], 3)
        self.assertGreaterEqual(dash.data["kpis"]["industrial_companies"], 3)
        self.assertGreater(len(dash.data["source_breakdown"]), 0)
        self.assertIn("summary_strip", dash.data)
        self.assertIn("won", dash.data["summary_strip"])
        self.assertGreater(len(dash.data["series"]["daily_timeline"]), 0)
        self.assertGreater(len(dash.data["series"]["source_wise"]), 0)
        self.assertGreater(len(dash.data["series"]["salesperson_performance"]), 0)
        self.assertIn("reports", dash.data)
        # The per-person reports are for the Owner only.
        self.assertEqual(dash.data["reports"]["followup_by_person"], [])
        self.assertGreater(len(dash.data["reports"]["product_wise"]), 0)
        self.assertGreater(len(dash.data["reports"]["city_wise"]), 0)
        self.assertEqual(len(dash.data["reports"]["open_leads_aging"]), 4)
        self.assertEqual(len(dash.data["reports"]["segment_wise"]), 2)

        dom_dash = self.client.get("/api/sales/crm/dashboard/?company_type=Domestic")
        self.assertEqual(dom_dash.status_code, 200)
        self.assertEqual(dom_dash.data["kpis"]["industrial_companies"], 0)
        self.assertGreaterEqual(dom_dash.data["kpis"]["domestic_companies"], 3)

        # 2. Create Domestic company & filter by company_type
        comp_res = self.client.post(
            "/api/masters/customers/",
            {
                "code": "CUST-DOM-99",
                "name": "Pashan Residential Enclave",
                "company_type": "Domestic",
                "industry_segment": "Residential Society",
                "contact_person": "Suhas Ranade",
                "phone": "+91 98220 99887",
                "city": "Pune (Pashan)",
            },
            format="json",
        )
        self.assertEqual(comp_res.status_code, 201, comp_res.data)
        comp_id = comp_res.data["id"]

        dom_list = self.client.get("/api/masters/customers/?company_type=Domestic")
        self.assertEqual(dom_list.status_code, 200)
        self.assertTrue(any(c["code"] == "CUST-DOM-99" for c in dom_list.data))

        # 3. Add Contact linked to company
        ct_res = self.client.post(
            "/api/sales/crm/contacts/",
            {
                "company": comp_id,
                "full_name": "Suhas Ranade",
                "designation": "Secretary",
                "phone": "+91 98220 99887",
                "city": "Pune",
                "is_primary": True,
            },
            format="json",
        )
        self.assertEqual(ct_res.status_code, 201, ct_res.data)
        self.assertEqual(ct_res.data["company_type"], "Domestic")
        ct_id = ct_res.data["id"]

        # 4. Create Lead linked to Product + Company + Contact, then change stage
        prod = Product.objects.get(code="PRD-SHOE-01")
        ld_res = self.client.post(
            "/api/sales/crm/leads/",
            {
                "title": "10 Lobby Shoe Cabinets for Pashan Enclave",
                "company": comp_id,
                "contact": ct_id,
                "product": prod.id,
                "quantity": "10.000",
                "source": "Referral",
                "priority": "High",
                "next_followup_date": (today + timedelta(days=1)).isoformat(),
            },
            format="json",
        )
        self.assertEqual(ld_res.status_code, 201, ld_res.data)
        self.assertEqual(Decimal(ld_res.data["estimated_value_inr"]), Decimal("68000.00"))
        ld_id = ld_res.data["id"]

        st_res = self.client.post(
            f"/api/sales/crm/leads/{ld_id}/change_stage/",
            {"stage": "Qualified", "notes": "Committee requested sample delivery"},
            format="json",
        )
        self.assertEqual(st_res.status_code, 200, st_res.data)
        self.assertEqual(st_res.data["stage"], "Qualified")

        # 5. Schedule Followup, Reschedule, and Complete with outcome
        fu_res = self.client.post(
            "/api/sales/crm/followups/",
            {
                "lead": ld_id,
                "followup_type": "Site Visit",
                "subject": "Lobby measurement at Pashan Enclave",
                "due_date": today.isoformat(),
                "due_time": "16:00",
            },
            format="json",
        )
        self.assertEqual(fu_res.status_code, 201, fu_res.data)
        fu_id = fu_res.data["id"]

        resched = self.client.post(
            f"/api/sales/crm/followups/{fu_id}/reschedule/",
            {"due_date": (today + timedelta(days=1)).isoformat(), "reason": "Society meeting shifted"},
            format="json",
        )
        self.assertEqual(resched.status_code, 200)

        comp_fu = self.client.post(
            f"/api/sales/crm/followups/{fu_id}/complete/",
            {"outcome": "Measurements finalized for 10 units."},
            format="json",
        )
        self.assertEqual(comp_fu.status_code, 200)
        self.assertEqual(comp_fu.data["status"], "Completed")

        # 6. Record Payment Collection & verify overview
        pay_res = self.client.post(
            "/api/sales/crm/payments/",
            {
                "customer": comp_id,
                "lead": ld_id,
                "payment_type": "Booking Advance",
                "amount_inr": "20000.00",
                "payment_date": today.isoformat(),
                "method": "UPI",
                "reference_no": "UPI-PASHAN-20K",
            },
            format="json",
        )
        self.assertEqual(pay_res.status_code, 201, pay_res.data)

        ov = self.client.get("/api/sales/crm/payments/overview/")
        self.assertEqual(ov.status_code, 200)
        self.assertTrue(any(c["reference_no"] == "UPI-PASHAN-20K" for c in ov.data["collections"]))

        # 7. Log manual activity note and inspect ?mine=true logs
        note_res = self.client.post(
            "/api/sales/crm/activity-note/",
            {
                "activity_type": "Field Visit",
                "related_label": "Pashan Residential Enclave",
                "subject": "Delivered powder-coat swatch card",
                "notes": "Client selected Matte Ivory finish.",
            },
            format="json",
        )
        self.assertEqual(note_res.status_code, 201, note_res.data)

        logs_res = self.client.get("/api/audit-logs/?mine=true")
        self.assertEqual(logs_res.status_code, 200)
        actions = {l["action"] for l in logs_res.data}
        self.assertIn("CREATE_COMPANY", actions)
        self.assertIn("CREATE_CONTACT", actions)
        self.assertIn("CREATE_LEAD", actions)
        self.assertIn("CHANGE_LEAD_STAGE", actions)
        self.assertIn("COMPLETE_FOLLOWUP", actions)
        self.assertIn("RECORD_PAYMENT_COLLECTION", actions)
        self.assertIn("FIELD_VISIT", actions)

        # Ensure non-demo records created via live API have is_demo=False
        self.assertFalse(Customer.objects.get(pk=comp_id).is_demo)
        self.assertFalse(SalesContact.objects.get(pk=ct_id).is_demo)
        self.assertFalse(Lead.objects.get(pk=ld_id).is_demo)
        self.assertFalse(FollowUp.objects.get(pk=fu_id).is_demo)
        self.assertFalse(SalesPaymentCollection.objects.get(pk=pay_res.data["id"]).is_demo)
        self.assertTrue(AuditLog.objects.filter(actor_username="sales", is_demo=False).exists())

        # 8. Jira-style Tasks workflow: create, move_status, checklist, comment
        tsk_res = self.client.post(
            "/api/sales/crm/tasks/",
            {
                "title": "Send Pashan brochure & final quote",
                "task_type": "Proposal",
                "status": "To Do",
                "priority": "High",
                "labels": "Domestic,Pashan",
                "story_points": 3,
                "lead": ld_id,
                "company": comp_id,
                "checklist": [{"id": "1", "text": "Attach PDF", "done": False}],
            },
            format="json",
        )
        self.assertEqual(tsk_res.status_code, 201, tsk_res.data)
        tsk_id = tsk_res.data["id"]

        mv = self.client.post(f"/api/sales/crm/tasks/{tsk_id}/move_status/", {"status": "In Progress"}, format="json")
        self.assertEqual(mv.status_code, 200)
        self.assertEqual(mv.data["status"], "In Progress")

        chk = self.client.post(
            f"/api/sales/crm/tasks/{tsk_id}/update_checklist/",
            {"checklist": [{"id": "1", "text": "Attach PDF", "done": True}]},
            format="json",
        )
        self.assertEqual(chk.status_code, 200)
        self.assertTrue(chk.data["checklist"][0]["done"])

        cmt = self.client.post(
            f"/api/sales/crm/tasks/{tsk_id}/add_comment/",
            {"body": "Sent quote PDF on WhatsApp."},
            format="json",
        )
        self.assertEqual(cmt.status_code, 201)
        self.assertEqual(len(cmt.data["comments"]), 1)
        self.assertFalse(SalesTask.objects.get(pk=tsk_id).is_demo)
