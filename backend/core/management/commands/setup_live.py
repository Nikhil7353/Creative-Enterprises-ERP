"""First start of the hosted site: roles, units and the Owner account. No demo data. Safe to run on every start."""

import os

from django.contrib.auth.models import Group, User
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from core.models import ALL_ROLES, ROLE_OWNER
from masters.models import Unit

UNITS = [("nos", "Numbers", 0), ("set", "Sets", 0), ("kg", "Kilograms", 3)]


class Command(BaseCommand):
    help = "Create roles, units and the first Owner (from OWNER_USERNAME / OWNER_PASSWORD) if they are missing."

    @transaction.atomic
    def handle(self, *args, **options):
        for role in ALL_ROLES:
            Group.objects.get_or_create(name=role)
        for code, name, places in UNITS:
            Unit.objects.get_or_create(code=code, defaults={"name": name, "decimal_places": places, "is_demo": False})

        if User.objects.filter(groups__name=ROLE_OWNER, is_active=True).exists():
            self.stdout.write("Owner account already exists; left unchanged.")
            return
        username = os.environ.get("OWNER_USERNAME", "").strip() or "owner"
        password = os.environ.get("OWNER_PASSWORD", "")
        if not password:
            raise CommandError("There is no Owner yet. Set OWNER_PASSWORD and start again.")
        user = User(username=username, first_name="Owner")
        try:
            validate_password(password, user)
        except ValidationError as exc:
            raise CommandError("OWNER_PASSWORD is too weak: " + " ".join(exc.messages)) from None
        user.set_password(password)
        user.save()
        user.groups.add(Group.objects.get(name=ROLE_OWNER))
        self.stdout.write(f"Owner account '{username}' created.")
