import os
from io import StringIO
from unittest import mock

from django.contrib.auth.models import Group, User
from django.core.management import CommandError, call_command
from django.test import TestCase

from masters.models import Unit


class SetupLiveTests(TestCase):
    def _run(self, **env):
        with mock.patch.dict(os.environ, {"OWNER_USERNAME": "", "OWNER_PASSWORD": "", **env}):
            call_command("setup_live", stdout=StringIO())

    def test_creates_owner_once_and_never_resets_the_password(self):
        self._run(OWNER_PASSWORD="first-Passw0rd-x")
        self._run(OWNER_PASSWORD="second-Passw0rd-x")
        owner = User.objects.get()
        self.assertTrue(owner.check_password("first-Passw0rd-x"))
        self.assertFalse(owner.is_superuser)
        self.assertEqual([g.name for g in owner.groups.all()], ["Owner"])
        self.assertTrue(Group.objects.filter(name="Sales").exists())
        self.assertTrue(Unit.objects.filter(code="nos").exists())

    def test_missing_or_weak_password_stops_the_start(self):
        for password in ("", "short"):
            with self.assertRaises(CommandError):
                self._run(OWNER_PASSWORD=password)
        self.assertFalse(User.objects.exists())
