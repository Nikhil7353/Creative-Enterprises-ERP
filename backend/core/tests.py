from datetime import timedelta
from decimal import Decimal

from django.core.management import call_command
from django.test import TestCase
from rest_framework.test import APIClient

from core.models import AuditLog, DemoConfig, Notification, ReminderDispatch, get_effective_today
from inventory.models import MaterialAlert, StockMovement
from masters.models import Customer, Item, Product, StoreLocation, Unit
from projects.models import Milestone, Project


class CreativeErpEndToEndWalkthroughTests(TestCase):
    """Comprehensive API & transactional verification for Creative Enterprises ERP."""

    def setUp(self):
        call_command("seed_demo", "--reset")
        self.client = APIClient()

    def _login(self, username: str):
        res = self.client.post("/api/auth/login/", {"username": username, "password": "creative123"}, format="json")
        self.assertEqual(res.status_code, 200, res.data)
        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {res.data['access']}")
        return res.data["user"]

    def test_full_walkthrough_enquiry_to_payment_and_guardrails(self):
        # 1. Login as Owner -> open new warehouse project enquiry, enter requirements & approve scope
        owner_user = self._login("owner")
        sahyadri = Customer.objects.get(code="CUST-001")
        wmt_product = Product.objects.get(code="PRD-WMT-20")
        u_nos = Unit.objects.get(code="nos")
        today = get_effective_today()

        res = self.client.post(
            "/api/projects/list/",
            {
                "customer": sahyadri.id,
                "title": "20 Custom Wire-Mesh Trolleys — Chakan Dock",
                "owner": owner_user["id"],
                "committed_delivery_date": (today + timedelta(days=14)).isoformat(),
                "status": "New",
            },
            format="json",
        )
        self.assertEqual(res.status_code, 201, res.data)
        prj_id = res.data["id"]

        res = self.client.post(
            "/api/projects/requirements/",
            {
                "project": prj_id,
                "product": wmt_product.id,
                "title": "20 Custom Wire-Mesh Trolleys",
                "scope": "4-sided collapsible wire-mesh trolleys with RAL 5010 coating",
                "quantity": "20.000",
                "unit": u_nos.id,
                "dimensions": "1200 x 800 x 1500 mm",
                "load_capacity": "500 kg",
                "finish": "Epoxy RAL 5010",
                "material": "MS CRCA Tube + Welded Mesh",
                "wheel_details": "150mm PU Swivel + Brake Castors",
                "due_date": (today + timedelta(days=1)).isoformat(),
            },
            format="json",
        )
        self.assertEqual(res.status_code, 201, res.data)
        req_id = res.data["id"]

        res = self.client.post(f"/api/projects/requirements/{req_id}/submit_for_review/", {}, format="json")
        self.assertEqual(res.status_code, 200)
        res = self.client.post(f"/api/projects/requirements/{req_id}/approve/", {}, format="json")
        self.assertEqual(res.status_code, 200)
        self.assertEqual(res.data["status"], "Approved")
        self.assertEqual(res.data["baseline_version"], 1)

        # Create quote, verify unaccepted quote cannot convert, approve + accept + convert once
        res = self.client.post(
            "/api/sales/quotations/",
            {
                "project": prj_id,
                "requirement": req_id,
                "customer": sahyadri.id,
                "product": wmt_product.id,
                "title": "20 Custom Wire-Mesh Trolleys",
                "quantity": "20.000",
                "unit": u_nos.id,
                "dimensions": "1200 x 800 x 1500 mm",
                "load_capacity": "500 kg",
                "finish": "Epoxy RAL 5010",
                "wheel_details": "150mm PU Swivel + Brake Castors",
                "estimated_material_cost_inr": "94360.00",
                "estimated_labor_cost_inr": "14400.00",
                "estimated_outside_processing_cost_inr": "4000.00",
                "selling_price_inr": "290000.00",
                "promised_delivery_date": (today + timedelta(days=14)).isoformat(),
            },
            format="json",
        )
        self.assertEqual(res.status_code, 201, res.data)
        qtn_id = res.data["id"]

        # Unapproved quote conversion blocked
        bad_conv = self.client.post(f"/api/sales/quotations/{qtn_id}/convert_to_order/", {}, format="json")
        self.assertEqual(bad_conv.status_code, 400)

        self.assertEqual(self.client.post(f"/api/sales/quotations/{qtn_id}/submit/", {}, format="json").status_code, 200)
        self.assertEqual(self.client.post(f"/api/sales/quotations/{qtn_id}/approve/", {}, format="json").status_code, 200)
        self.assertEqual(self.client.post(f"/api/sales/quotations/{qtn_id}/accept/", {}, format="json").status_code, 200)

        conv = self.client.post(f"/api/sales/quotations/{qtn_id}/convert_to_order/", {}, format="json")
        self.assertEqual(conv.status_code, 201, conv.data)
        order_id = conv.data["id"]

        # Second conversion of same quote blocked
        dup_conv = self.client.post(f"/api/sales/quotations/{qtn_id}/convert_to_order/", {}, format="json")
        self.assertEqual(dup_conv.status_code, 400)

        # 2. Approve BOM & release Work Order -> 100 kg issue + 70 kg consumption scenario
        bom_id = conv.data["material_plan"]["bom_id"]
        self.assertEqual(self.client.post(f"/api/sales/boms/{bom_id}/approve/", {}, format="json").status_code, 200)

        wo_res = self.client.post(
            "/api/production/work-orders/",
            {"sales_order": order_id, "bom": bom_id, "planned_qty": "20.000", "release": True},
            format="json",
        )
        self.assertEqual(wo_res.status_code, 201, wo_res.data)
        wo_id = wo_res.data["id"]

        tube = Item.objects.get(code="STL-TUBE-25")
        # Issue 100 kg of steel tube (128 in stores - 20 reserved for SO-2026-002 = 108 available)
        iss1 = self.client.post(
            "/api/inventory/movements/",
            {"movement_type": "ISSUE", "item": tube.id, "quantity": "100.000", "unit": tube.unit_id, "work_order": wo_id},
            HTTP_X_IDEMPOTENCY_KEY="idem-iss-100",
            format="json",
        )
        self.assertEqual(iss1.status_code, 201, iss1.data)

        # Retry with same idempotency key does NOT create duplicate movement
        iss1_retry = self.client.post(
            "/api/inventory/movements/",
            {"movement_type": "ISSUE", "item": tube.id, "quantity": "100.000", "unit": tube.unit_id, "work_order": wo_id},
            HTTP_X_IDEMPOTENCY_KEY="idem-iss-100",
            format="json",
        )
        self.assertEqual(iss1_retry.data["id"], iss1.data["id"])

        # Record 70 kg used
        use1 = self.client.post(
            "/api/inventory/movements/",
            {"movement_type": "CONSUMPTION", "item": tube.id, "quantity": "70.000", "unit": tube.unit_id, "work_order": wo_id},
            format="json",
        )
        self.assertEqual(use1.status_code, 201, use1.data)

        # Verify 30 kg on floor, 20 kg for Stores, 8 kg available in stores, 12 kg for Purchasing
        ord_detail = self.client.get(f"/api/sales/orders/{order_id}/").data
        tube_plan = next(r for r in ord_detail["material_plan"]["items"] if r["item_code"] == "STL-TUBE-25")
        self.assertEqual(Decimal(tube_plan["shop_floor_qty"]), Decimal("30.000"))
        self.assertEqual(Decimal(tube_plan["floor_issue_requirement"]), Decimal("20.000"))
        self.assertEqual(Decimal(tube_plan["available_qty"]), Decimal("8.000"))
        self.assertEqual(Decimal(tube_plan["short_qty"]), Decimal("12.000"))

        # Check deduplicated alerts
        stores_alert = MaterialAlert.objects.get(work_order_id=wo_id, item=tube, alert_type="STORES_ISSUE", status="Open")
        purch_alert = MaterialAlert.objects.get(work_order_id=wo_id, item=tube, alert_type="PURCHASE_SHORTAGE", status="Open")
        self.assertEqual(stores_alert.quantity_needed, Decimal("20.000"))
        self.assertEqual(purch_alert.quantity_needed, Decimal("12.000"))

        # Attempt to issue 10 kg when only 8 kg unreserved (20 kg reserved for SO-2026-002!) -> blocked
        over_iss = self.client.post(
            "/api/inventory/movements/",
            {"movement_type": "ISSUE", "item": tube.id, "quantity": "10.000", "unit": tube.unit_id, "work_order": wo_id},
            format="json",
        )
        self.assertEqual(over_iss.status_code, 400)

        # Issue available 8 kg -> Stores alert updates to 12 kg (no duplicate!), Purchasing shortage remains 12 kg
        self.assertEqual(
            self.client.post(
                "/api/inventory/movements/",
                {"movement_type": "ISSUE", "item": tube.id, "quantity": "8.000", "unit": tube.unit_id, "work_order": wo_id},
                format="json",
            ).status_code,
            201,
        )
        self.assertEqual(MaterialAlert.objects.filter(work_order_id=wo_id, item=tube, alert_type="STORES_ISSUE", status="Open").count(), 1)
        stores_alert.refresh_from_db()
        self.assertEqual(stores_alert.quantity_needed, Decimal("12.000"))

        # Create PR -> Approve -> Convert to PO for 12 kg -> confirm shortage remains open until receipt
        pr_res = self.client.post("/api/purchasing/requests/", {"alert_id": purch_alert.id}, format="json")
        self.assertEqual(pr_res.status_code, 201)
        pr_id = pr_res.data["id"]
        self.assertEqual(self.client.post(f"/api/purchasing/requests/{pr_id}/approve/", {}, format="json").status_code, 200)
        po_res = self.client.post(f"/api/purchasing/requests/{pr_id}/convert_to_po/", {}, format="json")
        self.assertEqual(po_res.status_code, 201)
        po_id = po_res.data["id"]
        po_line_id = po_res.data["lines"][0]["id"]
        purch_alert.refresh_from_db()
        self.assertEqual(purch_alert.status, "Open")

        # Over-receipt blocked (> 12 kg)
        over_grn = self.client.post(
            f"/api/purchasing/orders/{po_id}/receive_goods/",
            {"lines": [{"po_line": po_line_id, "accepted_qty": "15.000"}]},
            format="json",
        )
        self.assertEqual(over_grn.status_code, 400)

        # 3. Deadlines & Reminders on seeded PRJ-2026-001 (Fabrication due tomorrow, blocked on steel; Dispatch at risk)
        prj1 = Project.objects.get(project_code="PRJ-2026-001")
        fab_ms = prj1.milestones.get(title="Fabrication & Welding")
        disp_ms = prj1.milestones.get(title="Dispatch & Customer Delivery")
        self.assertTrue(fab_ms.is_blocked)
        at_risk, _ = disp_ms.downstream_risk_info(today)
        self.assertTrue(at_risk)

        # Trigger due-soon reminder (1 day before), repeat same date -> deduplicated
        rem1 = self.client.post("/api/reminders/run/", {}, format="json")
        self.assertEqual(rem1.status_code, 200)
        self.assertGreater(rem1.data["sent_count"], 0)
        rem_dup = self.client.post("/api/reminders/run/", {}, format="json")
        self.assertEqual(rem_dup.data["sent_count"], 0)
        self.assertGreater(rem_dup.data["skipped_duplicates"], 0)

        # Advance demo date +2 days -> overdue escalation
        self.client.patch("/api/demo-config/", {"demo_date": (today + timedelta(days=2)).isoformat()}, format="json")
        rem_overdue = self.client.post("/api/reminders/run/", {}, format="json")
        self.assertGreater(rem_overdue.data["sent_count"], 0)

        # Receive 12 kg steel for our 20-trolley order, reserve & issue -> alerts close!
        grn_res = self.client.post(
            f"/api/purchasing/orders/{po_id}/receive_goods/",
            {"lines": [{"po_line": po_line_id, "accepted_qty": "12.000"}], "auto_reserve": True},
            format="json",
        )
        self.assertEqual(grn_res.status_code, 201)
        purch_alert.refresh_from_db()
        self.assertEqual(purch_alert.status, "Closed")

        self.assertEqual(
            self.client.post(
                "/api/inventory/movements/",
                {"movement_type": "ISSUE", "item": tube.id, "quantity": "12.000", "unit": tube.unit_id, "work_order": wo_id},
                format="json",
            ).status_code,
            201,
        )
        stores_alert.refresh_from_db()
        self.assertEqual(stores_alert.status, "Closed")

        # Resolve fabrication blocker on PRJ-2026-001 and mark complete -> progress updates & reminders superseded
        self.assertEqual(
            self.client.post(
                f"/api/projects/milestones/{fab_ms.id}/toggle_block/",
                {"is_blocked": False, "next_action": "Fabrication complete"},
                format="json",
            ).status_code,
            200,
        )
        self.assertEqual(self.client.post(f"/api/projects/milestones/{fab_ms.id}/complete/", {}, format="json").status_code, 200)
        self.assertFalse(ReminderDispatch.objects.filter(item_type="Milestone", item_id=fab_ms.id, is_superseded=False).exists())

        # 4. Complete production of 20 trolleys, QC 19 accepted + 1 rejected -> rework -> partial ship -> overship blocked -> reinspect -> ship rest
        self.assertEqual(
            self.client.post(f"/api/production/work-orders/{wo_id}/complete_production/", {"completed_qty": "20.000"}, format="json").status_code,
            200,
        )
        qc_res = self.client.post(
            "/api/quality/inspections/",
            {
                "work_order": wo_id,
                "inspected_qty": "20.000",
                "accepted_qty": "19.000",
                "rejected_qty": "1.000",
                "dimensions_ok": True,
                "finish_ok": True,
                "wheel_fitment_ok": False,
                "defect_notes": "1 brake castor alignment off",
            },
            format="json",
        )
        self.assertEqual(qc_res.status_code, 201, qc_res.data)

        # Attempting to ship 20 when only 19 QC-cleared is rejected
        bad_ship = self.client.post("/api/logistics/shipments/", {"sales_order": order_id, "shipped_qty": "20.000"}, format="json")
        self.assertEqual(bad_ship.status_code, 400)

        # Partial shipment of 10 units
        shp1 = self.client.post("/api/logistics/shipments/", {"sales_order": order_id, "shipped_qty": "10.000", "vehicle_no": "MH-14-CE-2040"}, format="json")
        self.assertEqual(shp1.status_code, 201, shp1.data)

        # Complete rework & reinspect 1 unit -> total accepted = 20 (no double counting)
        ord_data = self.client.get(f"/api/sales/orders/{order_id}/").data
        rw_id = ord_data["qc_summary"]["rework_items"][0]["id"]
        self.assertEqual(self.client.post(f"/api/quality/rework/{rw_id}/complete_rework/", {}, format="json").status_code, 200)
        self.assertEqual(
            self.client.post(
                f"/api/quality/rework/{rw_id}/reinspect/",
                {"inspected_qty": "1.000", "accepted_qty": "1.000", "rejected_qty": "0.000"},
                format="json",
            ).status_code,
            201,
        )
        # Double reinspect blocked
        dup_reinsp = self.client.post(
            f"/api/quality/rework/{rw_id}/reinspect/",
            {"inspected_qty": "1.000", "accepted_qty": "1.000", "rejected_qty": "0.000"},
            format="json",
        )
        self.assertEqual(dup_reinsp.status_code, 400)

        # Ship remaining 10 units (attempting 11 is blocked)
        self.assertEqual(self.client.post("/api/logistics/shipments/", {"sales_order": order_id, "shipped_qty": "11.000"}, format="json").status_code, 400)
        self.assertEqual(self.client.post("/api/logistics/shipments/", {"sales_order": order_id, "shipped_qty": "10.000"}, format="json").status_code, 201)

        # 5. Create Demo Invoice & post payment, verify duplicate invoicing blocked & margin unlocked when complete
        inv_res = self.client.post("/api/finance/invoices/", {"sales_order": order_id, "billed_qty": "20.000"}, format="json")
        self.assertEqual(inv_res.status_code, 201, inv_res.data)
        inv_id = inv_res.data["id"]

        # Duplicate invoicing beyond shipped qty blocked
        dup_inv = self.client.post("/api/finance/invoices/", {"sales_order": order_id, "billed_qty": "1.000"}, format="json")
        self.assertEqual(dup_inv.status_code, 400)

        pay_res = self.client.post(
            "/api/finance/payments/",
            {"invoice": inv_id, "amount_inr": "150000.00", "method": "NEFT", "reference_no": "UTR-WALKTHROUGH-01"},
            format="json",
        )
        self.assertEqual(pay_res.status_code, 201, pay_res.data)

        final_ord = self.client.get(f"/api/sales/orders/{order_id}/").data
        self.assertEqual(Decimal(final_ord["finance_summary"]["total_paid_inr"]), Decimal("150000.00"))
        self.assertTrue(final_ord["finance_summary"]["margin_ready"])
        self.assertGreater(AuditLog.objects.filter(sales_order_id_ref=order_id).count(), 5)

        # 6. Test unauthorized role, invalid quantity, and seed --reset preserving non-demo records
        self._login("sales")
        unauth_inv = self.client.post("/api/finance/invoices/", {"sales_order": order_id, "billed_qty": "1"}, format="json")
        self.assertEqual(unauth_inv.status_code, 403)
        unauth_qc = self.client.post("/api/quality/inspections/", {"work_order": wo_id, "inspected_qty": "1", "accepted_qty": "1", "rejected_qty": "0"}, format="json")
        self.assertEqual(unauth_qc.status_code, 403)

        self._login("owner")
        neg_mv = self.client.post(
            "/api/inventory/movements/",
            {"movement_type": "ISSUE", "item": tube.id, "quantity": "-5", "unit": tube.unit_id, "work_order": wo_id},
            format="json",
        )
        self.assertEqual(neg_mv.status_code, 400)

        # Create a non-demo Unit and verify seed_demo --reset preserves it!
        custom_unit = Unit.objects.create(code="custom_u", name="Preserved Non-Demo Unit", is_demo=False)
        call_command("seed_demo", "--reset")
        self.assertTrue(Unit.objects.filter(pk=custom_unit.id).exists())
        self.assertFalse(Project.objects.filter(title="20 Custom Wire-Mesh Trolleys — Chakan Dock").exists())

    def test_adjustments_revisions_delivery_approval_margin_and_idempotency(self):
        # Idempotent seed check
        prj_count_before = Project.objects.count()
        call_command("seed_demo")
        self.assertEqual(Project.objects.count(), prj_count_before)

        # Physical count adjustment requires reason and Owner approval
        self._login("stores")
        tube = Item.objects.get(code="STL-TUBE-25")
        bad_adj = self.client.post(
            "/api/inventory/adjustments/",
            {"item": tube.id, "store_location": tube.default_location_id, "direction": "DECREASE", "quantity": "2.000", "reason": ""},
            format="json",
        )
        self.assertEqual(bad_adj.status_code, 400)

        adj_req = self.client.post(
            "/api/inventory/adjustments/",
            {"item": tube.id, "store_location": tube.default_location_id, "direction": "DECREASE", "quantity": "2.000", "reason": "Cycle count variance"},
            format="json",
        )
        self.assertEqual(adj_req.status_code, 201)
        adj_id = adj_req.data["id"]

        # Stores cannot approve physical count adjustment
        self.assertEqual(self.client.post(f"/api/inventory/adjustments/{adj_id}/approve/", {}, format="json").status_code, 403)

        # Owner approves physical count adjustment
        self._login("owner")
        self.assertEqual(self.client.post(f"/api/inventory/adjustments/{adj_id}/approve/", {}, format="json").status_code, 200)

        # Delivery date reschedule requires Owner approval and supersedes reminders
        prj1 = Project.objects.get(project_code="PRJ-2026-001")
        self._login("sales")
        dcr = self.client.post(
            f"/api/projects/list/{prj1.id}/request_delivery_change/",
            {"new_date": (get_effective_today() + timedelta(days=9)).isoformat(), "reason": "Customer requested dock delay"},
            format="json",
        )
        self.assertEqual(dcr.status_code, 201)
        dcr_id = dcr.data["id"]
        self.assertEqual(
            self.client.post(f"/api/projects/list/{prj1.id}/approve_delivery_change/", {"request_id": dcr_id}, format="json").status_code,
            403,
        )
        self._login("owner")
        self.assertEqual(
            self.client.post(f"/api/projects/list/{prj1.id}/approve_delivery_change/", {"request_id": dcr_id, "decision": "Approved"}, format="json").status_code,
            200,
        )

        # Partial order SO-2026-002 has margin withheld until complete billing & cost entries
        from sales.models import SalesOrder
        so2 = SalesOrder.objects.get(order_number="SO-2026-002")
        so2_data = self.client.get(f"/api/sales/orders/{so2.id}/").data
        self.assertFalse(so2_data["finance_summary"]["margin_ready"])
        self.assertIn("Margin withheld", so2_data["finance_summary"]["margin_note"])

        # Dashboard search & category filters work
        dash = self.client.get("/api/dashboard/?category=MATERIAL_SHORTAGE").data
        self.assertGreaterEqual(len(dash["exceptions"]), 1)
        search_res = self.client.get("/api/search/?q=Sahyadri").data
        self.assertGreaterEqual(len(search_res["results"]), 1)

    def test_owner_dashboard_polish_and_prj001_escalation_flow(self):
        self._login("owner")
        today = get_effective_today()

        # 1. Verify initial dashboard sorting & clean labels
        dash = self.client.get("/api/dashboard/").data
        exceptions = dash["exceptions"]
        self.assertGreater(len(exceptions), 3)

        # Blocked milestone on PRJ-2026-001 must lead at the very top
        top_item = exceptions[0]
        self.assertIn("PRJ-2026-001", top_item["title"])
        self.assertIn("Fabrication & Welding", top_item["title"])
        self.assertEqual(top_item["status_labels"], ["Blocked"])
        self.assertEqual(top_item["due_label"], "Due in 1 day")
        self.assertIn("12 kg", top_item["blocker_text"])

        # Downstream QC & Dispatch milestones show separate "At Risk" status and "Due in X days" due_label (not mixed)
        qc_ex = next(e for e in exceptions if "Coating & Final QC Inspection" in e["title"])
        disp_ex = next(e for e in exceptions if "Dispatch & Customer Delivery" in e["title"])
        self.assertEqual(qc_ex["status_labels"], ["At Risk"])
        self.assertEqual(qc_ex["due_label"], "Due in 3 days")
        self.assertEqual(disp_ex["status_labels"], ["At Risk"])
        self.assertEqual(disp_ex["due_label"], "Due in 5 days")

        # KPI counts actual purchase shortages separately from total Material Alerts
        self.assertEqual(dash["kpis"]["purchase_shortages"], 1)
        self.assertIn("pending_rework_qty", dash["kpis"])
        self.assertGreater(dash["counts_by_category"]["MATERIAL_SHORTAGE"], 1)

        # Keyword search matches blocker_text & timing_badge too
        shortage_search = self.client.get("/api/dashboard/?search=12+kg").data["exceptions"]
        self.assertTrue(any("Fabrication & Welding" in e["title"] for e in shortage_search))
        self.assertTrue(any("12 kg" in e["blocker_text"] for e in shortage_search))

        # 2. Open PRJ-2026-001 -> verify blocked Fabrication & Welding, QC/Dispatch At Risk, and SO-2026-001 8kg/12kg
        prj1_id = Project.objects.get(project_code="PRJ-2026-001").id
        prj1_detail = self.client.get(f"/api/projects/list/{prj1_id}/").data
        fab_ms = next(m for m in prj1_detail["milestones"] if m["title"] == "Fabrication & Welding")
        qc_ms = next(m for m in prj1_detail["milestones"] if m["title"] == "Coating & Final QC Inspection")
        disp_ms = next(m for m in prj1_detail["milestones"] if m["title"] == "Dispatch & Customer Delivery")
        self.assertTrue(fab_ms["is_blocked"])
        self.assertTrue(qc_ms["at_risk"])
        self.assertTrue(disp_ms["at_risk"])

        so1_id = prj1_detail["linked_records"]["sales_orders"][0]["id"]
        so1_detail = self.client.get(f"/api/sales/orders/{so1_id}/").data
        ang_row = next(r for r in so1_detail["material_plan"]["items"] if r["item_code"] == "STL-ANG-40")
        self.assertEqual(Decimal(ang_row["shop_floor_qty"]), Decimal("30.000"))
        self.assertEqual(Decimal(ang_row["floor_issue_requirement"]), Decimal("20.000"))
        self.assertEqual(Decimal(ang_row["available_qty"]), Decimal("8.000"))
        self.assertEqual(Decimal(ang_row["short_qty"]), Decimal("12.000"))

        # 3. Advance demo date past Fabrication & Welding deadline (+2 days), run deadline check, verify status & owner notification
        new_date = (today + timedelta(days=2)).isoformat()
        self.assertEqual(self.client.patch("/api/demo-config/", {"demo_date": new_date}, format="json").status_code, 200)
        rem_res = self.client.post("/api/reminders/run/", {}, format="json")
        self.assertEqual(rem_res.status_code, 200)
        self.assertGreater(rem_res.data["sent_count"], 0)

        dash_after = self.client.get("/api/dashboard/").data
        top_after = dash_after["exceptions"][0]
        self.assertIn("Fabrication & Welding", top_after["title"])
        self.assertEqual(top_after["status_labels"], ["Blocked", "Overdue"])
        self.assertEqual(top_after["due_label"], "Overdue by 1 day")

        notifs = self.client.get("/api/notifications/").data
        self.assertTrue(
            any("OVERDUE" in n["title"] and "Fabrication & Welding" in n["title"] for n in notifs),
            f"Expected overdue owner notification in {notifs}",
        )

    def test_vendor_creation_project_assignment_and_prj001_manufacturing_handoffs(self):
        # 1. Vendor creation (Purchase role allowed, Sales role blocked)
        self._login("sales")
        unauth_vnd = self.client.post(
            "/api/masters/vendors/",
            {"code": "VND-999", "name": "Blocked Sales Vendor"},
            format="json",
        )
        self.assertEqual(unauth_vnd.status_code, 403)

        self._login("purchase")
        vnd_res = self.client.post(
            "/api/masters/vendors/",
            {
                "code": "VND-004",
                "name": "Pune Fasteners & Castings Pvt. Ltd.",
                "contact_person": "Sandeep Joshi",
                "phone": "+91 98225 11220",
                "city": "Bhosari, Pune",
                "lead_time_days": 2,
            },
            format="json",
        )
        self.assertEqual(vnd_res.status_code, 201, vnd_res.data)
        vnd_id = vnd_res.data["id"]

        # Verify vendor persists in /masters/vendors/ list
        vendors_list = self.client.get("/api/masters/vendors/").data
        self.assertTrue(any(v["code"] == "VND-004" and v["name"] == "Pune Fasteners & Castings Pvt. Ltd." for v in vendors_list))

        # 2. Project assignment (separate from vendor creation):
        # Assign Purchase Order directly to PRJ-2026-001 + verify code & title persist & appear in project linked_records
        prj1 = Project.objects.get(project_code="PRJ-2026-001")
        angle = Item.objects.get(code="STL-ANG-40")
        po_res = self.client.post(
            "/api/purchasing/orders/",
            {
                "vendor": vnd_id,
                "project": prj1.id,
                "notes": "Steel angle replenishment for PRJ-2026-001",
                "lines": [{"item": angle.id, "ordered_qty": "12.000", "unit_price_inr": "84.00"}],
            },
            format="json",
        )
        self.assertEqual(po_res.status_code, 201, po_res.data)
        self.assertEqual(po_res.data["project"], prj1.id)
        self.assertEqual(po_res.data["project_code"], "PRJ-2026-001")
        self.assertEqual(po_res.data["project_title"], prj1.title)
        self.assertEqual(po_res.data["vendor_code"], "VND-004")

        # Verify PO assignment persists on GET /purchasing/orders/ and GET /projects/list/{id}/
        po_fetched = self.client.get(f"/api/purchasing/orders/{po_res.data['id']}/").data
        self.assertEqual(po_fetched["project_code"], "PRJ-2026-001")
        prj1_detail = self.client.get(f"/api/projects/list/{prj1.id}/").data
        self.assertTrue(any(p["po_number"] == po_res.data["po_number"] for p in prj1_detail["linked_records"]["purchase_orders"]))

        # Reassign project owner & add task on project
        self._login("owner")
        users = self.client.get("/api/users/").data
        prod_user = next(u for u in users if u["username"] == "production")
        patch_prj = self.client.patch(f"/api/projects/list/{prj1.id}/", {"owner": prod_user["id"]}, format="json")
        self.assertEqual(patch_prj.status_code, 200)
        self.assertEqual(self.client.get(f"/api/projects/list/{prj1.id}/").data["owner"], prod_user["id"])

        task_res = self.client.post(
            "/api/projects/tasks/",
            {"project": prj1.id, "title": "Verify base plate holes", "assignee": prod_user["id"]},
            format="json",
        )
        self.assertEqual(task_res.status_code, 201)

        # 3. Manufacturing end-to-end on PRJ-2026-001 (shortage -> issue 8kg -> receive 12kg -> issue 12kg -> fabrication -> QC -> dispatch -> invoice)
        so1_id = prj1_detail["linked_records"]["sales_orders"][0]["id"]
        wo1_id = prj1_detail["linked_records"]["work_orders"][0]["id"]
        # Issue available 8 kg
        self.assertEqual(
            self.client.post(
                "/api/inventory/movements/",
                {"movement_type": "ISSUE", "item": angle.id, "quantity": "8.000", "unit": angle.unit_id, "work_order": wo1_id},
                format="json",
            ).status_code,
            201,
        )
        # Receive 12 kg on the PO linked to PRJ-2026-001
        po_line_id = po_res.data["lines"][0]["id"]
        self.assertEqual(
            self.client.post(
                f"/api/purchasing/orders/{po_res.data['id']}/receive_goods/",
                {"lines": [{"po_line": po_line_id, "accepted_qty": "12.000"}]},
                format="json",
            ).status_code,
            201,
        )
        # Reserve & issue remaining 12 kg to SO-2026-001 / WO-2026-001
        self.assertEqual(
            self.client.post("/api/inventory/reservations/", {"sales_order": so1_id, "item": angle.id, "quantity": "12.000"}, format="json").status_code,
            201,
        )
        self.assertEqual(
            self.client.post(
                "/api/inventory/movements/",
                {"movement_type": "ISSUE", "item": angle.id, "quantity": "12.000", "unit": angle.unit_id, "work_order": wo1_id},
                format="json",
            ).status_code,
            201,
        )
        # Shortage & issue alerts for STL-ANG-40 on WO-2026-001 are now closed
        self.assertFalse(MaterialAlert.objects.filter(work_order_id=wo1_id, item=angle, status="Open").exists())

        # Unblock & complete Fabrication milestone, complete WO-2026-001 (10 units), QC (9 acc + 1 rej -> rework -> reinspect), dispatch & invoice
        fab_ms = prj1.milestones.get(title="Fabrication & Welding")
        self.assertEqual(self.client.post(f"/api/projects/milestones/{fab_ms.id}/toggle_block/", {"is_blocked": False}, format="json").status_code, 200)
        self.assertEqual(self.client.post(f"/api/projects/milestones/{fab_ms.id}/complete/", {}, format="json").status_code, 200)
        self.assertEqual(self.client.post(f"/api/production/work-orders/{wo1_id}/complete_production/", {"completed_qty": "10.000"}, format="json").status_code, 200)
        self.assertEqual(
            self.client.post(
                "/api/quality/inspections/",
                {"work_order": wo1_id, "inspected_qty": "10.000", "accepted_qty": "9.000", "rejected_qty": "1.000", "defect_notes": "1 weld spatter"},
                format="json",
            ).status_code,
            201,
        )
        self.assertEqual(self.client.post("/api/logistics/shipments/", {"sales_order": so1_id, "shipped_qty": "6.000"}, format="json").status_code, 201)
        so1_now = self.client.get(f"/api/sales/orders/{so1_id}/").data
        rw_id = so1_now["qc_summary"]["rework_items"][0]["id"]
        self.assertEqual(self.client.post(f"/api/quality/rework/{rw_id}/complete_rework/", {}, format="json").status_code, 200)
        self.assertEqual(self.client.post(f"/api/quality/rework/{rw_id}/reinspect/", {"inspected_qty": "1.000", "accepted_qty": "1.000", "rejected_qty": "0.000"}, format="json").status_code, 201)
        self.assertEqual(self.client.post("/api/logistics/shipments/", {"sales_order": so1_id, "shipped_qty": "4.000"}, format="json").status_code, 201)
        inv1 = self.client.post("/api/finance/invoices/", {"sales_order": so1_id, "billed_qty": "10.000"}, format="json")
        self.assertEqual(inv1.status_code, 201)
        self.assertEqual(self.client.post("/api/finance/payments/", {"invoice": inv1.data["id"], "amount_inr": inv1.data["total_amount_inr"], "method": "NEFT"}, format="json").status_code, 201)

        # 4. Reconcile Owner Dashboard KPIs with source records
        dash = self.client.get("/api/dashboard/").data
        self.assertEqual(dash["kpis"]["open_exceptions"], len(dash["exceptions"]))
        self.assertEqual(
            dash["kpis"]["material_to_issue_alerts"],
            MaterialAlert.objects.filter(status="Open", alert_type="STORES_ISSUE").count(),
        )
        self.assertEqual(
            dash["kpis"]["purchase_shortages"],
            MaterialAlert.objects.filter(status="Open", alert_type="PURCHASE_SHORTAGE").count(),
        )

        # 5. Expanded Creative Enterprises product category & overdue invoice promotion
        self._login("owner")
        u_nos = Unit.objects.get(code="nos")
        tool_prod = self.client.post(
            "/api/masters/products/",
            {
                "code": "PRD-TOOL-05",
                "name": "5-Drawer Industrial Tool Trolley",
                "category": "Tool & Workstation",
                "unit": u_nos.id,
                "default_load_capacity": "450 kg",
                "base_selling_price_inr": "12000.00",
            },
            format="json",
        )
        self.assertEqual(tool_prod.status_code, 201, tool_prod.data)

        # Advance demo date 20 days past INV-DEMO-2026-001 due date -> Outstanding invoice promotes to Overdue (rank 2)
        far_future = (get_effective_today() + timedelta(days=20)).isoformat()
        self.assertEqual(self.client.patch("/api/demo-config/", {"demo_date": far_future}, format="json").status_code, 200)
        dash_far = self.client.get("/api/dashboard/").data
        inv_ex = next(e for e in dash_far["exceptions"] if "INV-DEMO-2026-001" in e["title"])
        self.assertIn("Overdue", inv_ex["status_labels"])
        self.assertLessEqual(inv_ex["priority_rank"], 2)
        self.assertEqual(inv_ex["severity"], "alert")
        self.assertEqual(self.client.patch("/api/demo-config/", {"demo_date": None}, format="json").status_code, 200)

