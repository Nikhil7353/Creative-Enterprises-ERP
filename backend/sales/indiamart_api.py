"""Owner-only APIs for the IndiaMART integration: connection settings, sync, enquiry log, reassign."""

from __future__ import annotations

from calendar import day_name
from datetime import timedelta

from django.contrib.auth.models import User
from django.db import transaction
from django.db.models import Q
from django.utils import timezone
from rest_framework import status
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView

from core.models import ROLE_OWNER, ROLE_SALES
from core.permissions import get_users_for_role, require_roles
from core.services import log_audit

from .indiamart import (
    IndiaMartError,
    alert_deadline,
    display_name,
    is_salesperson,
    mask_key,
    next_in_pool,
    set_week_person,
    today_ist,
    week_person,
    week_start,
    reassign,
    refresh_contacted,
    sync,
)
from .models import IndiaMartEnquiry, IndiaMartSettings, Lead, SalesContact

OwnerOnly = require_roles(ROLE_OWNER)

QUERY_TYPE_LABELS = {
    "W": "Direct enquiry",
    "B": "Buy lead",
    "P": "Phone call",
    "BIZ": "Catalog enquiry",
    "WA": "WhatsApp",
}


def enquiry_status(enquiry: IndiaMartEnquiry, settings: IndiaMartSettings, now=None) -> str:
    now = now or timezone.now()
    if enquiry.first_contacted_at:
        return "contacted"
    if enquiry.lead and enquiry.lead.stage in (Lead.STAGE_WON, Lead.STAGE_LOST):
        return "contacted"
    return "overdue" if now >= alert_deadline(enquiry, settings) else "waiting"


def response_minutes(enquiry: IndiaMartEnquiry):
    if not enquiry.first_contacted_at:
        return None
    return max(0, int((enquiry.first_contacted_at - enquiry.received_at).total_seconds() // 60))


def serialize_enquiry(enquiry: IndiaMartEnquiry, settings: IndiaMartSettings, now=None) -> dict:
    lead = enquiry.lead
    return {
        "id": enquiry.id,
        "query_id": enquiry.unique_query_id,
        "query_type": enquiry.query_type,
        "query_type_label": QUERY_TYPE_LABELS.get(enquiry.query_type, enquiry.query_type or "Enquiry"),
        "query_time": enquiry.query_time,
        "received_at": enquiry.received_at,
        "due_at": alert_deadline(enquiry, settings),
        "sender_name": enquiry.sender_name,
        "sender_mobile": enquiry.sender_mobile,
        "sender_email": enquiry.sender_email,
        "sender_company": enquiry.sender_company,
        "sender_city": enquiry.sender_city,
        "sender_state": enquiry.sender_state,
        "product_name": enquiry.product_name or enquiry.mcat_name,
        "message": enquiry.message,
        "receiver_mobile": enquiry.receiver_mobile,
        "lead_id": lead.id if lead else None,
        "lead_code": lead.lead_code if lead else "",
        "lead_stage": lead.stage if lead else "",
        "assigned_to": enquiry.assigned_to_id,
        "assigned_to_name": display_name(enquiry.assigned_to),
        "reason": enquiry.assignment_reason,
        "reason_label": enquiry.get_assignment_reason_display() if enquiry.assignment_reason else "",
        "status": enquiry_status(enquiry, settings, now),
        "first_contacted_at": enquiry.first_contacted_at,
        "response_minutes": response_minutes(enquiry),
        "is_test": enquiry.is_test,
    }


def salespeople():
    return get_users_for_role(ROLE_SALES).order_by("first_name", "username")


def serialize_settings(settings: IndiaMartSettings) -> dict:
    pool_ids = list(settings.assignment_pool.values_list("id", flat=True))
    weekly = settings.assignment_mode == IndiaMartSettings.MODE_WEEK
    current = week_person(settings)
    nxt = current if weekly else next_in_pool(settings)
    first_day = week_start(today_ist(), settings)
    weeks = [first_day + timedelta(days=7 * n) for n in range(4)] if current else []
    interval = max(5, settings.sync_interval_minutes)
    next_sync = None
    if settings.is_enabled:
        next_sync = (settings.last_synced_at + timedelta(minutes=interval)) if settings.last_synced_at else timezone.now()
    return {
        "is_enabled": settings.is_enabled,
        "test_mode": settings.test_mode,
        "has_key": bool(settings.crm_key),
        "key_hint": mask_key(settings.crm_key),
        "sync_interval_minutes": settings.sync_interval_minutes,
        "alert_after_hours": settings.alert_after_hours,
        "assignment_pool": pool_ids,
        "assignment_mode": settings.assignment_mode,
        "week_start_day": settings.week_start_day,
        "week_person": current.id if current else None,
        "week_plan": [
            {"start": start, "end": start + timedelta(days=6), "name": display_name(week_person(settings, start))} for start in weeks
        ],
        "pool_options": [
            {"id": u.id, "name": display_name(u), "username": u.username} for u in salespeople()
        ],
        "next_assignee_name": display_name(nxt),
        "last_synced_at": settings.last_synced_at,
        "last_sync_ok": settings.last_sync_ok,
        "last_sync_message": settings.last_sync_message,
        "next_sync_at": next_sync,
        "test_enquiries": IndiaMartEnquiry.objects.filter(is_test=True).count(),
    }


class IndiaMartSettingsView(APIView):
    permission_classes = [OwnerOnly]

    def get(self, request):
        return Response(serialize_settings(IndiaMartSettings.load()))

    def patch(self, request):
        settings = IndiaMartSettings.load()
        data = request.data
        errors = {}
        changed = []

        if "crm_key" in data:
            key = str(data.get("crm_key") or "").strip()
            if key:
                if len(key) < 10 or len(key) > 200 or any(ch.isspace() for ch in key):
                    errors["crm_key"] = "That does not look like an IndiaMART CRM key."
                else:
                    settings.crm_key = key
                    changed.append("CRM key")
        if data.get("clear_key"):
            settings.crm_key = ""
            changed.append("CRM key removed")

        if "test_mode" in data:
            test_mode = bool(data.get("test_mode"))
            if test_mode != settings.test_mode:
                settings.test_mode = test_mode
                settings.last_window_end = None  # first real pull looks back one day
                settings.last_synced_at = None
                changed.append("test data on" if test_mode else "test data off")

        if "is_enabled" in data:
            enabled = bool(data.get("is_enabled"))
            if enabled != settings.is_enabled:
                settings.is_enabled = enabled
                changed.append("auto sync on" if enabled else "auto sync off")

        for field, low, high, label in (
            ("sync_interval_minutes", 5, 120, "Sync interval"),
            ("alert_after_hours", 1, 24, "Alert time"),
        ):
            if field in data:
                try:
                    value = int(data.get(field))
                except (TypeError, ValueError):
                    errors[field] = f"{label} must be a whole number."
                    continue
                if not low <= value <= high:
                    errors[field] = f"{label} must be between {low} and {high}."
                elif value != getattr(settings, field):
                    setattr(settings, field, value)
                    changed.append(f"{label.lower()} {value}")

        pool = None
        if "assignment_pool" in data:
            ids = data.get("assignment_pool") or []
            if not isinstance(ids, list):
                errors["assignment_pool"] = "Send a list of user ids."
            else:
                users = list(User.objects.filter(id__in=ids))
                bad = [u for u in users if not is_salesperson(u)]
                if len(users) != len(set(ids)) or bad:
                    errors["assignment_pool"] = "Only active Sales users can receive IndiaMART leads."
                else:
                    pool = users

        if "assignment_mode" in data:
            mode = data.get("assignment_mode")
            if mode not in dict(IndiaMartSettings.MODE_CHOICES):
                errors["assignment_mode"] = "Choose weekly turns or one lead each."
            elif mode != settings.assignment_mode:
                settings.assignment_mode = mode
                changed.append(f"new buyers: {settings.get_assignment_mode_display().lower()}")

        this_week = week_person(settings)
        if "week_start_day" in data:
            day = data.get("week_start_day")
            if not isinstance(day, int) or isinstance(day, bool) or not 0 <= day <= 6:
                errors["week_start_day"] = "Choose a day of the week."
            elif day != settings.week_start_day:
                settings.week_start_day = day
                if this_week:
                    set_week_person(settings, this_week)  # the person on duty today does not change
                changed.append(f"week starts on {day_name[day]}")
        pool_ids = {u.id for u in pool} if pool is not None else set(settings.assignment_pool.values_list("id", flat=True))
        if "week_person" in data:
            chosen = User.objects.filter(pk=data.get("week_person"), is_active=True).first() if str(data.get("week_person")).isdigit() else None
            if chosen is None or chosen.id not in pool_ids:
                errors["week_person"] = "Pick someone who is in the list for new leads."
            elif chosen != this_week:
                set_week_person(settings, chosen)
                changed.append(f"this week: {display_name(chosen)}")
        elif pool is not None and this_week and this_week.id in pool_ids:
            # Adding or removing a colleague must not take the week away from the person who has it.
            set_week_person(settings, this_week)

        if settings.is_enabled and not settings.test_mode and not settings.crm_key:
            errors.setdefault("crm_key", "Add the CRM key before turning on live sync.")

        if errors:
            raise ValidationError(errors)

        with transaction.atomic():
            settings.save()
            if pool is not None:
                before = set(settings.assignment_pool.values_list("id", flat=True))
                settings.assignment_pool.set(pool)
                if before != {u.id for u in pool}:
                    changed.append("pool: " + (", ".join(display_name(u) for u in pool) or "empty"))
            if changed:
                log_audit(
                    actor=request.user,
                    module="Admin",
                    entity_type="IndiaMART",
                    entity_id=settings.id,
                    entity_label="IndiaMART settings",
                    action="Update",
                    details={"changes": changed},
                    is_demo=False,
                )
        return Response(serialize_settings(settings))


class IndiaMartSyncView(APIView):
    permission_classes = [OwnerOnly]

    def post(self, request):
        try:
            result = sync(manual=True)
        except IndiaMartError as exc:
            raise ValidationError({"detail": str(exc)})
        payload = result.as_dict()
        payload["settings"] = serialize_settings(IndiaMartSettings.load())
        return Response(payload)


class IndiaMartEnquiriesView(APIView):
    permission_classes = [OwnerOnly]

    def get(self, request):
        settings = IndiaMartSettings.load()
        refresh_contacted()
        now = timezone.now()
        qs = IndiaMartEnquiry.objects.select_related("lead", "assigned_to")

        search = (request.query_params.get("search") or "").strip()
        if search:
            qs = qs.filter(
                Q(sender_name__icontains=search) | Q(sender_company__icontains=search)
                | Q(sender_mobile__icontains=search) | Q(product_name__icontains=search)
                | Q(lead__lead_code__icontains=search) | Q(sender_city__icontains=search)
            )
        person = request.query_params.get("person")
        if person == "none":
            qs = qs.filter(assigned_to__isnull=True)
        elif person and person.isdigit():
            qs = qs.filter(assigned_to_id=int(person))

        rows = [serialize_enquiry(e, settings, now) for e in qs[:500]]
        wanted = request.query_params.get("status")
        if wanted in ("waiting", "overdue", "contacted"):
            rows = [r for r in rows if r["status"] == wanted]

        return Response({"results": rows[:200], "summary": self.summary(settings, now)})

    def summary(self, settings, now):
        local_now = timezone.localtime(now)
        day_start = local_now.replace(hour=0, minute=0, second=0, microsecond=0)
        month_start = day_start.replace(day=1)
        all_rows = list(IndiaMartEnquiry.objects.select_related("lead", "assigned_to").filter(received_at__gte=month_start - timedelta(days=60)))
        statuses = {e.id: enquiry_status(e, settings, now) for e in all_rows}
        month = [e for e in all_rows if e.received_at >= month_start]
        responded = [response_minutes(e) for e in month if response_minutes(e) is not None]

        people = {}
        for e in month:
            key = e.assigned_to_id or 0
            entry = people.setdefault(
                key,
                {"id": e.assigned_to_id, "name": display_name(e.assigned_to) or "Unassigned", "assigned": 0, "contacted": 0, "overdue": 0, "_mins": []},
            )
            entry["assigned"] += 1
            if statuses[e.id] == "contacted":
                entry["contacted"] += 1
            if statuses[e.id] == "overdue":
                entry["overdue"] += 1
            mins = response_minutes(e)
            if mins is not None:
                entry["_mins"].append(mins)
        by_person = []
        for entry in people.values():
            mins = entry.pop("_mins")
            entry["avg_response_minutes"] = round(sum(mins) / len(mins)) if mins else None
            by_person.append(entry)
        by_person.sort(key=lambda p: (-p["assigned"], p["name"]))

        return {
            "today": sum(1 for e in all_rows if e.received_at >= day_start),
            "this_month": len(month),
            "waiting": sum(1 for s in statuses.values() if s == "waiting"),
            "overdue": sum(1 for s in statuses.values() if s == "overdue"),
            "contacted_this_month": sum(1 for e in month if statuses[e.id] == "contacted"),
            "avg_response_minutes": round(sum(responded) / len(responded)) if responded else None,
            "alert_after_hours": settings.alert_after_hours,
            "by_person": by_person,
        }


class IndiaMartReassignView(APIView):
    permission_classes = [OwnerOnly]

    def post(self, request, pk: int):
        enquiry = IndiaMartEnquiry.objects.select_related("lead", "assigned_to", "contact").filter(pk=pk).first()
        if not enquiry:
            return Response({"detail": "Enquiry not found."}, status=status.HTTP_404_NOT_FOUND)
        user = User.objects.filter(pk=request.data.get("assigned_to")).first()
        if not is_salesperson(user):
            raise ValidationError({"assigned_to": "Choose an active Sales user."})
        if user == enquiry.assigned_to:
            raise ValidationError({"assigned_to": f"It is already with {display_name(user)}."})
        reassign(enquiry, user, actor=request.user)
        return Response(serialize_enquiry(enquiry, IndiaMartSettings.load()))


class IndiaMartClearTestView(APIView):
    """Removes the sample enquiries and the leads and contacts they created."""

    permission_classes = [OwnerOnly]

    @transaction.atomic
    def post(self, request):
        test = IndiaMartEnquiry.objects.filter(is_test=True)
        lead_ids = set(test.values_list("lead_id", flat=True)) - {None}
        contact_ids = set(test.values_list("contact_id", flat=True)) - {None}
        count = test.count()
        test.delete()
        leads = Lead.objects.filter(id__in=lead_ids, is_demo=True, source="IndiaMART").exclude(
            indiamart_enquiries__is_test=False
        )
        lead_count = leads.count()
        leads.delete()
        SalesContact.objects.filter(id__in=contact_ids, is_demo=True, leads__isnull=True).delete()
        log_audit(
            actor=request.user,
            module="Admin",
            entity_type="IndiaMART",
            entity_id=1,
            entity_label="IndiaMART test data",
            action="Clear Test Data",
            details={"enquiries": count, "leads": lead_count},
            is_demo=False,
        )
        return Response({"enquiries": count, "leads": lead_count})
