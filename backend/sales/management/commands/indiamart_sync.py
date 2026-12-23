import time

from django.core.management.base import BaseCommand
from django.db import close_old_connections
from django.utils import timezone

from sales.indiamart import IndiaMartError, send_overdue_alerts, sync, sync_due
from sales.models import IndiaMartSettings


class Command(BaseCommand):
    help = (
        "Pull IndiaMART enquiries when a sync is due and send overdue-call alerts. "
        "Use --loop to keep running (checks once a minute)."
    )

    def add_arguments(self, parser):
        parser.add_argument("--loop", action="store_true", help="Keep running, checking every minute.")
        parser.add_argument("--force", action="store_true", help="Sync now even if it is not due yet.")

    def handle(self, *args, **options):
        if not options["loop"]:
            self.run_once(force=options["force"])
            return
        self.stdout.write("IndiaMART worker started. Press Ctrl+C to stop.")
        while True:
            close_old_connections()
            try:
                self.run_once(force=False)
            except Exception as exc:  # keep the worker alive through database restarts etc.
                self.stderr.write(f"{timezone.localtime():%H:%M} worker error: {exc}")
            time.sleep(60)

    def run_once(self, *, force: bool):
        settings = IndiaMartSettings.load()
        if force or sync_due(settings):
            try:
                result = sync(settings=settings)
                self.stdout.write(f"{timezone.localtime():%H:%M} IndiaMART sync: {result.message}")
            except IndiaMartError as exc:
                self.stdout.write(f"{timezone.localtime():%H:%M} IndiaMART sync skipped: {exc}")
        alerts = send_overdue_alerts()
        if alerts:
            self.stdout.write(f"{timezone.localtime():%H:%M} Sent {alerts} overdue-call alert(s).")
