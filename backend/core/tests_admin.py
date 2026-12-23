from decimal import Decimal

from django.contrib.auth.models import Group, User
from django.test import TestCase
from rest_framework.test import APIClient

from core.models import ROLE_OWNER, ROLE_SALES, ROLE_STORES, Notification
from masters.models import Customer, Unit
from projects.models import Project
from sales.models import Quotation


def make_user(username, *roles, password="Str0ng-pass-123"):
    user = User.objects.create_user(username, password=password, first_name=username.title())
    for role in roles:
        user.groups.add(Group.objects.get_or_create(name=role)[0])
    return user


class QuotationApprovalFlowTests(TestCase):
    def setUp(self):
        self.owner = make_user("boss", ROLE_OWNER)
        self.sales = make_user("seller", ROLE_SALES)
        self.customer = Customer.objects.create(code="CUST-T", name="Test Customer")
        self.unit = Unit.objects.get_or_create(code="nos", defaults={"name": "Numbers"})[0]
        self.project = Project.objects.create(
            project_code="PRJ-T-1", title="Trolleys", customer=self.customer, owner=self.owner
        )
        self.sales_client = APIClient()
        self.sales_client.force_authenticate(self.sales)
        self.owner_client = APIClient()
        self.owner_client.force_authenticate(self.owner)

    def _create_quote(self):
        res = self.sales_client.post(
            "/api/sales/quotations/",
            {
                "project": self.project.id,
                "customer": self.customer.id,
                "title": "20 trolleys",
                "quantity": "20",
                "unit": self.unit.id,
                "selling_price_inr": "200000.00",
            },
            format="json",
        )
        self.assertEqual(res.status_code, 201, res.data)
        return res.data["id"]

    def test_submit_reject_resubmit_approve(self):
        qid = self._create_quote()
        res = self.sales_client.post(f"/api/sales/quotations/{qid}/submit/", {}, format="json")
        self.assertEqual(res.data["status"], "Submitted")
        self.assertIsNotNone(res.data["submitted_at"])
        # Owner is told, with a link to the approvals inbox.
        note = Notification.objects.get(recipient=self.owner, entity_id=str(qid))
        self.assertEqual(note.link_path, "/admin/approvals")

        # Locked while waiting: Sales can't change the price behind the Owner's back.
        locked = self.sales_client.patch(f"/api/sales/quotations/{qid}/", {"selling_price_inr": "1.00"}, format="json")
        self.assertEqual(locked.status_code, 400)

        # It shows in the inbox.
        inbox = self.owner_client.get("/api/admin/approvals/")
        self.assertEqual(inbox.status_code, 200)
        self.assertEqual(inbox.data["counts"]["quotations"], 1)
        self.assertEqual(inbox.data["pending"][0]["id"], qid)
        self.assertEqual(self.owner_client.get("/api/admin/approvals/count/").data["total"], 1)

        # Sales can't approve or reject.
        self.assertEqual(self.sales_client.post(f"/api/sales/quotations/{qid}/approve/", {}, format="json").status_code, 403)
        self.assertEqual(self.sales_client.post(f"/api/sales/quotations/{qid}/reject/", {"reason": "nope nope"}, format="json").status_code, 403)
        self.assertEqual(self.sales_client.get("/api/admin/approvals/").status_code, 403)

        # Reject needs a reason, then sends the quote back to Draft.
        self.assertEqual(self.owner_client.post(f"/api/sales/quotations/{qid}/reject/", {"reason": ""}, format="json").status_code, 400)
        res = self.owner_client.post(f"/api/sales/quotations/{qid}/reject/", {"reason": "Price too low, add coating"}, format="json")
        self.assertEqual(res.status_code, 200, res.data)
        self.assertEqual(res.data["status"], "Draft")
        self.assertEqual(res.data["rejection_reason"], "Price too low, add coating")
        self.assertEqual(res.data["rejected_by_name"], "Boss")
        self.assertTrue(Notification.objects.filter(recipient=self.sales, title__startswith="Quotation Sent Back").exists())

        # Back in Draft: Sales edits and resubmits.
        edit = self.sales_client.patch(f"/api/sales/quotations/{qid}/", {"selling_price_inr": "240000.00"}, format="json")
        self.assertEqual(edit.status_code, 200, edit.data)
        self.sales_client.post(f"/api/sales/quotations/{qid}/submit/", {}, format="json")

        # Can't be accepted by the customer before approval.
        self.assertEqual(self.sales_client.post(f"/api/sales/quotations/{qid}/accept/", {}, format="json").status_code, 400)

        res = self.owner_client.post(f"/api/sales/quotations/{qid}/approve/", {}, format="json")
        self.assertEqual(res.data["status"], "Approved")
        self.assertEqual(res.data["rejection_reason"], "")
        self.assertEqual(Decimal(res.data["selling_price_inr"]), Decimal("240000.00"))
        self.assertTrue(Notification.objects.filter(recipient=self.sales, title__startswith="Quotation Approved").exists())

        recent = self.owner_client.get("/api/admin/approvals/").data
        self.assertEqual(recent["counts"]["total"], 0)
        self.assertEqual({r["decision"] for r in recent["recent"]}, {"Approved", "Sent back"})

        # Approved quotes are locked too.
        self.assertEqual(self.sales_client.delete(f"/api/sales/quotations/{qid}/").status_code, 400)

    def test_only_submitted_quotes_can_be_sent_back(self):
        qid = self._create_quote()
        res = self.owner_client.post(f"/api/sales/quotations/{qid}/reject/", {"reason": "Not ready yet"}, format="json")
        self.assertEqual(res.status_code, 400)

    def test_mark_all_notifications_read(self):
        Notification.objects.create(recipient=self.sales, title="x", message="y")
        res = self.sales_client.post("/api/notifications/read-all/", {}, format="json")
        self.assertEqual(res.status_code, 200)
        self.assertFalse(Notification.objects.filter(recipient=self.sales, is_read=False).exists())


class StaffAdminTests(TestCase):
    def setUp(self):
        self.owner = make_user("boss", ROLE_OWNER)
        self.client = APIClient()
        self.client.force_authenticate(self.owner)

    def test_create_update_deactivate_and_reset_password(self):
        res = self.client.post(
            "/api/admin/users/",
            {"username": "ravi", "first_name": "Ravi", "last_name": "Patil", "email": "ravi@example.com",
             "password": "Factory-floor-42", "roles": [ROLE_STORES]},
            format="json",
        )
        self.assertEqual(res.status_code, 201, res.data)
        self.assertNotIn("password", res.data)
        uid = res.data["id"]
        self.assertEqual(res.data["roles"], [ROLE_STORES])

        login = APIClient().post("/api/auth/login/", {"username": "ravi", "password": "Factory-floor-42"}, format="json")
        self.assertEqual(login.status_code, 200)

        res = self.client.patch(f"/api/admin/users/{uid}/", {"roles": [ROLE_STORES, ROLE_SALES]}, format="json")
        self.assertEqual(sorted(res.data["roles"]), [ROLE_SALES, ROLE_STORES])

        self.assertEqual(self.client.post(f"/api/admin/users/{uid}/set_password/", {"password": "123"}, format="json").status_code, 400)
        self.assertEqual(self.client.post(f"/api/admin/users/{uid}/set_password/", {"password": "New-secret-998"}, format="json").status_code, 204)

        self.client.patch(f"/api/admin/users/{uid}/", {"is_active": False}, format="json")
        login = APIClient().post("/api/auth/login/", {"username": "ravi", "password": "New-secret-998"}, format="json")
        self.assertEqual(login.status_code, 401)

        roles = self.client.get("/api/admin/roles/").data
        self.assertEqual(next(r for r in roles if r["name"] == ROLE_OWNER)["active_users"], 1)

    def test_validation_and_self_lockout(self):
        self.assertEqual(self.client.post("/api/admin/users/", {"username": "boss", "password": "Another-pass-77", "roles": [ROLE_SALES]}, format="json").status_code, 400)
        self.assertEqual(self.client.post("/api/admin/users/", {"username": "x1", "password": "Another-pass-77", "roles": []}, format="json").status_code, 400)
        self.assertEqual(self.client.post("/api/admin/users/", {"username": "x2", "password": "short", "roles": [ROLE_SALES]}, format="json").status_code, 400)
        self.assertEqual(self.client.patch(f"/api/admin/users/{self.owner.id}/", {"is_active": False}, format="json").status_code, 400)
        self.assertEqual(self.client.patch(f"/api/admin/users/{self.owner.id}/", {"roles": [ROLE_SALES]}, format="json").status_code, 400)
        self.assertEqual(self.client.delete(f"/api/admin/users/{self.owner.id}/").status_code, 405)

    def test_non_owner_blocked(self):
        sales = make_user("seller", ROLE_SALES)
        c = APIClient()
        c.force_authenticate(sales)
        self.assertEqual(c.get("/api/admin/users/").status_code, 403)
        self.assertEqual(c.post("/api/admin/users/", {"username": "z"}, format="json").status_code, 403)
        self.assertEqual(c.get("/api/admin/roles/").status_code, 403)
