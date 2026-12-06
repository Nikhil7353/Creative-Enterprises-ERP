from datetime import date
from django.core.management.base import BaseCommand

from core.models import get_effective_today
from projects.services import run_deadline_reminders_job


class Command(BaseCommand):
    help = "Run recurring deadline reminder checks (3d, 1d, due today, overdue escalation) in Asia/Kolkata."

    def add_arguments(self, parser):
        parser.add_argument(
            "--date",
            type=str,
            default=None,
            help="Optional ISO date (YYYY-MM-DD) override for controlled demo runs.",
        )

    def handle(self, *args, **options):
        eff_date = date.fromisoformat(options["date"]) if options["date"] else get_effective_today()
        res = run_deadline_reminders_job(effective_date=eff_date)
        self.stdout.write(
            self.style.SUCCESS(
                f"Reminder job for {res['effective_date']}: {res['sent_count']} dispatched, "
                f"{res['skipped_duplicates']} deduplicated."
            )
        )
