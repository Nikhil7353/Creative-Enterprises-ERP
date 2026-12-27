from django.contrib.auth.models import Group, User
from django.test import TestCase
from rest_framework.test import APIClient

from core.models import ROLE_SALES, AuditLog

URL = "/api/auth/change-password/"


class ChangeOwnPasswordTests(TestCase):
    def setUp(self):
        self.user = User.objects.create_user("seller", password="Old-pass-123", first_name="Seller")
        self.user.groups.add(Group.objects.get_or_create(name=ROLE_SALES)[0])
        self.client = APIClient(HTTP_HOST="127.0.0.1")
        self.client.force_authenticate(self.user)

    def test_wrong_current_password_is_refused(self):
        res = self.client.post(URL, {"current_password": "nope", "new_password": "New-pass-456"}, format="json")
        self.assertEqual(res.status_code, 400)
        self.assertIn("current_password", res.data)
        self.user.refresh_from_db()
        self.assertTrue(self.user.check_password("Old-pass-123"))

    def test_short_or_same_password_is_refused(self):
        res = self.client.post(URL, {"current_password": "Old-pass-123", "new_password": "short"}, format="json")
        self.assertEqual(res.status_code, 400)
        self.assertIn("new_password", res.data)
        res = self.client.post(URL, {"current_password": "Old-pass-123", "new_password": "Old-pass-123"}, format="json")
        self.assertEqual(res.status_code, 400)
        self.assertIn("new_password", res.data)

    def test_password_changes_and_is_logged(self):
        res = self.client.post(URL, {"current_password": "Old-pass-123", "new_password": "New-pass-456"}, format="json")
        self.assertEqual(res.status_code, 204)
        self.user.refresh_from_db()
        self.assertTrue(self.user.check_password("New-pass-456"))
        self.assertTrue(AuditLog.objects.filter(actor=self.user, action="CHANGE_OWN_PASSWORD").exists())
        login = APIClient(HTTP_HOST="127.0.0.1").post(
            "/api/auth/login/", {"username": "seller", "password": "New-pass-456"}, format="json"
        )
        self.assertEqual(login.status_code, 200)

    def test_signed_out_user_cannot_use_it(self):
        res = APIClient(HTTP_HOST="127.0.0.1").post(
            URL, {"current_password": "Old-pass-123", "new_password": "New-pass-456"}, format="json"
        )
        self.assertEqual(res.status_code, 401)
