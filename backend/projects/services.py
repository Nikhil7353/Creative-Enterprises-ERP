from django.db import transaction

from core.models import Notification, ReminderDispatch, get_effective_today
from core.services import log_audit, notify_user
from .models import Milestone, Project, Requirement


def supersede_reminders(item_type: str, item_id: int, old_due_date=None):
    """Mark existing active reminder dispatches as superseded when completed, cancelled or rescheduled."""
    qs = ReminderDispatch.objects.filter(item_type=item_type, item_id=item_id, is_superseded=False)
    if old_due_date is not None:
        qs = qs.filter(due_date=old_due_date)
    qs.update(is_superseded=True)


def run_deadline_reminders_job(*, effective_date=None, actor=None) -> dict:
    """
    Repeatable reminder evaluation across Milestones, Requirements and Project Delivery Dates.
    - 3 days before, 1 day before, due today -> notify assignee/owner
    - Overdue (< 0 days) -> notify assignee AND escalate to project owner
    - Deduplicates by (item_type, item_id, due_date, window) where is_superseded=False
    - Stops once completed/cancelled
    """
    today = effective_date or get_effective_today()
    dispatched = []
    skipped_duplicates = 0

    def _dispatch(item_type: str, item_id: int, due_date, window: str, recipient, title: str, message: str, severity: str, link_path: str):
        nonlocal skipped_duplicates
        if not recipient:
            return
        with transaction.atomic():
            obj, created = ReminderDispatch.objects.get_or_create(
                item_type=item_type,
                item_id=item_id,
                due_date=due_date,
                window=window,
                is_superseded=False,
                defaults={"recipient": recipient},
            )
            if created:
                notify_user(
                    recipient=recipient,
                    title=title,
                    message=message,
                    severity=severity,
                    link_path=link_path,
                    entity_type=item_type,
                    entity_id=item_id,
                )
                dispatched.append({
                    "item_type": item_type,
                    "item_id": item_id,
                    "due_date": due_date.isoformat(),
                    "window": window,
                    "recipient": recipient.username,
                    "title": title,
                })
            else:
                skipped_duplicates += 1

    # 1. Milestones
    open_milestones = Milestone.objects.select_related("project", "project__owner", "owner").exclude(
        status__in=[Milestone.STATUS_COMPLETED, Milestone.STATUS_CANCELLED]
    )
    for m in open_milestones:
        if not m.due_date:
            continue
        delta = (m.due_date - today).days
        link = f"/projects/{m.project_id}"
        if delta == 3:
            _dispatch(
                "Milestone", m.id, m.due_date, ReminderDispatch.WINDOW_3_DAYS, m.owner,
                f"Milestone due in 3 days: {m.title}",
                f"{m.project.project_code} milestone '{m.title}' is due on {m.due_date}. Next action: {m.next_action or 'Review progress'}.",
                Notification.SEVERITY_WARNING, link,
            )
        elif delta == 1:
            _dispatch(
                "Milestone", m.id, m.due_date, ReminderDispatch.WINDOW_1_DAY, m.owner,
                f"Milestone due tomorrow: {m.title}",
                f"{m.project.project_code} milestone '{m.title}' is due tomorrow ({m.due_date})." + (f" Blocker: {m.blocker_reason}" if m.is_blocked else ""),
                Notification.SEVERITY_WARNING, link,
            )
            if m.project.owner_id != m.owner_id:
                notify_assignee_only = False  # Keep deduplicated by item/window; notify project owner too via escalation if overdue
        elif delta == 0:
            _dispatch(
                "Milestone", m.id, m.due_date, ReminderDispatch.WINDOW_DUE_DATE, m.owner,
                f"Milestone due today: {m.title}",
                f"{m.project.project_code} milestone '{m.title}' is due today ({m.due_date}).",
                Notification.SEVERITY_ALERT, link,
            )
        elif delta < 0:
            overdue_days = abs(delta)
            # Escalate to project owner (and notify assignee if distinct)
            _dispatch(
                "Milestone", m.id, m.due_date, ReminderDispatch.WINDOW_OVERDUE, m.project.owner,
                f"OVERDUE ({overdue_days}d) Milestone Escalation: {m.title}",
                f"{m.project.project_code} milestone '{m.title}' (owner: {m.owner.username}) is overdue by {overdue_days} day(s) since {m.due_date}."
                + (f" Blocker: {m.blocker_reason}" if m.is_blocked else ""),
                Notification.SEVERITY_ALERT, link,
            )
            if m.owner_id != m.project.owner_id:
                notify_user(
                    recipient=m.owner,
                    title=f"OVERDUE ({overdue_days}d): {m.title}",
                    message=f"{m.project.project_code} milestone '{m.title}' is overdue by {overdue_days} day(s).",
                    severity=Notification.SEVERITY_ALERT,
                    link_path=link,
                    entity_type="Milestone",
                    entity_id=m.id,
                )

    # 2. Open Requirements
    open_reqs = Requirement.objects.select_related("project", "project__owner", "assignee", "reviewer").exclude(
        status=Requirement.STATUS_APPROVED
    )
    for r in open_reqs:
        if not r.due_date:
            continue
        delta = (r.due_date - today).days
        recipient = r.reviewer if r.status == Requirement.STATUS_IN_REVIEW and r.reviewer else (r.assignee or r.project.owner)
        link = f"/projects/{r.project_id}"
        if delta == 3:
            _dispatch(
                "Requirement", r.id, r.due_date, ReminderDispatch.WINDOW_3_DAYS, recipient,
                f"Requirement due in 3 days: {r.req_code}",
                f"{r.project.project_code} requirement '{r.title}' is due on {r.due_date}.",
                Notification.SEVERITY_WARNING, link,
            )
        elif delta == 1:
            _dispatch(
                "Requirement", r.id, r.due_date, ReminderDispatch.WINDOW_1_DAY, recipient,
                f"Requirement due tomorrow: {r.req_code}",
                f"{r.project.project_code} requirement '{r.title}' is due tomorrow ({r.due_date}).",
                Notification.SEVERITY_WARNING, link,
            )
        elif delta == 0:
            _dispatch(
                "Requirement", r.id, r.due_date, ReminderDispatch.WINDOW_DUE_DATE, recipient,
                f"Requirement due today: {r.req_code}",
                f"{r.project.project_code} requirement '{r.title}' is due today ({r.due_date}).",
                Notification.SEVERITY_ALERT, link,
            )
        elif delta < 0:
            overdue_days = abs(delta)
            _dispatch(
                "Requirement", r.id, r.due_date, ReminderDispatch.WINDOW_OVERDUE, r.project.owner,
                f"OVERDUE ({overdue_days}d) Requirement: {r.req_code}",
                f"{r.project.project_code} requirement '{r.title}' is overdue by {overdue_days} day(s).",
                Notification.SEVERITY_ALERT, link,
            )

    # 3. Project Committed Delivery Dates
    open_projects = Project.objects.select_related("owner", "customer").exclude(
        status__in=[Project.STATUS_COMPLETED, Project.STATUS_CANCELLED]
    )
    for p in open_projects:
        if not p.committed_delivery_date:
            continue
        delta = (p.committed_delivery_date - today).days
        link = f"/projects/{p.id}"
        if delta == 3:
            _dispatch(
                "ProjectDelivery", p.id, p.committed_delivery_date, ReminderDispatch.WINDOW_3_DAYS, p.owner,
                f"Customer delivery in 3 days: {p.project_code}",
                f"Committed delivery for {p.customer.name} ({p.title}) is in 3 days ({p.committed_delivery_date}).",
                Notification.SEVERITY_WARNING, link,
            )
        elif delta == 1:
            _dispatch(
                "ProjectDelivery", p.id, p.committed_delivery_date, ReminderDispatch.WINDOW_1_DAY, p.owner,
                f"Customer delivery tomorrow: {p.project_code}",
                f"Committed delivery for {p.customer.name} ({p.title}) is tomorrow ({p.committed_delivery_date}).",
                Notification.SEVERITY_WARNING, link,
            )
        elif delta == 0:
            _dispatch(
                "ProjectDelivery", p.id, p.committed_delivery_date, ReminderDispatch.WINDOW_DUE_DATE, p.owner,
                f"Customer delivery due today: {p.project_code}",
                f"Committed delivery for {p.customer.name} ({p.title}) is due today ({p.committed_delivery_date}).",
                Notification.SEVERITY_ALERT, link,
            )
        elif delta < 0:
            overdue_days = abs(delta)
            _dispatch(
                "ProjectDelivery", p.id, p.committed_delivery_date, ReminderDispatch.WINDOW_OVERDUE, p.owner,
                f"OVERDUE ({overdue_days}d) Customer Delivery: {p.project_code}",
                f"Committed delivery for {p.customer.name} ({p.title}) is overdue by {overdue_days} day(s).",
                Notification.SEVERITY_ALERT, link,
            )

    if actor or dispatched:
        log_audit(
            actor=actor,
            module="projects",
            entity_type="ReminderJob",
            entity_id=today.isoformat(),
            entity_label=f"Deadline Check ({today.isoformat()})",
            action="RUN_DEADLINE_REMINDERS",
            new_state=f"{len(dispatched)} sent, {skipped_duplicates} deduplicated",
            details={"effective_date": today.isoformat(), "sent_count": len(dispatched), "skipped_duplicates": skipped_duplicates},
        )

    return {
        "effective_date": today.isoformat(),
        "sent_count": len(dispatched),
        "skipped_duplicates": skipped_duplicates,
        "dispatched": dispatched,
    }
