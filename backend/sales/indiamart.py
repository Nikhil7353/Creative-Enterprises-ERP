"""IndiaMART Lead Manager integration: pull enquiries, turn them into leads, route them, chase them.

Flow for every enquiry:
  1. Skip it if its UNIQUE_QUERY_ID was imported before.
  2. Find the buyer by mobile or email among existing contacts.
     - Buyer has an open lead from the last 30 days -> the enquiry joins that lead.
     - Buyer is known -> a new lead goes to the salesperson who handled them last.
  3. A new buyer goes to the next salesperson in the round-robin pool.
     With an empty pool the lead waits, unassigned, for the Owner.
  4. The assignee is notified. If the lead is still "New" with no completed follow-up
     after `alert_after_hours`, the Owner and the assignee get an overdue alert.
"""

from __future__ import annotations

import json
import random
import re
import urllib.error
import urllib.parse
import urllib.request
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

from django.contrib.auth.models import User
from django.db import transaction
from django.utils import timezone

from core.models import ROLE_OWNER, ROLE_SALES, Notification
from core.permissions import get_user_roles, get_users_for_role
from core.services import log_audit, notify_user

from .models import FollowUp, IndiaMartEnquiry, IndiaMartSettings, Lead, SalesContact

API_URL = "https://mapi.indiamart.com/wservce/crm/crmListing/v2/"
IST = ZoneInfo("Asia/Kolkata")
MIN_REAL_INTERVAL = timedelta(minutes=5)  # IndiaMART blocks keys that call more often
MAX_WINDOW = timedelta(days=7)  # IndiaMART returns at most 7 days per call
FIRST_SYNC_LOOKBACK = timedelta(days=1)
OPEN_LEAD_DAYS = 30
CLOSED_STAGES = (Lead.STAGE_WON, Lead.STAGE_LOST)
LEADS_LINK = "/sales/leads"
ADMIN_LINK = "/admin/indiamart"


class IndiaMartError(Exception):
    pass


@dataclass
class SyncResult:
    fetched: int = 0
    created: int = 0
    joined: int = 0
    skipped: int = 0
    unassigned: int = 0
    errors: list[str] = field(default_factory=list)

    @property
    def message(self) -> str:
        if self.errors:
            return self.errors[0][:250]
        if not self.fetched:
            return "No new enquiries."
        parts = [f"{self.created} new lead{'s' if self.created != 1 else ''}"]
        if self.joined:
            parts.append(f"{self.joined} added to open leads")
        if self.skipped:
            parts.append(f"{self.skipped} already imported")
        if self.unassigned:
            parts.append(f"{self.unassigned} waiting for the Owner")
        return ", ".join(parts) + "."

    def as_dict(self) -> dict:
        return {
            "fetched": self.fetched,
            "created": self.created,
            "joined": self.joined,
            "skipped": self.skipped,
            "unassigned": self.unassigned,
            "ok": not self.errors,
            "message": self.message,
        }


# ---------------------------------------------------------------- helpers


def display_name(user) -> str:
    return (user.get_full_name() or user.username) if user else ""


def last10(phone: str) -> str:
    digits = re.sub(r"\D", "", phone or "")
    return digits[-10:] if len(digits) >= 10 else digits


def owners():
    ids = set(get_users_for_role(ROLE_OWNER).values_list("id", flat=True))
    ids |= set(User.objects.filter(is_superuser=True, is_active=True).values_list("id", flat=True))
    return User.objects.filter(id__in=ids, is_active=True)


def is_salesperson(user) -> bool:
    return bool(user and user.is_active and ROLE_SALES in get_user_roles(user))


def mask_key(key: str) -> str:
    return f"•••• {key[-4:]}" if key else ""


def alert_deadline(enquiry: IndiaMartEnquiry, settings: IndiaMartSettings):
    return enquiry.received_at + timedelta(hours=settings.alert_after_hours)


def _parse_query_time(value: str):
    if not value:
        return None
    for fmt in ("%Y-%m-%d %H:%M:%S", "%d-%b-%Y %H:%M:%S", "%d-%m-%Y %H:%M:%S"):
        try:
            return datetime.strptime(value.strip(), fmt).replace(tzinfo=IST)
        except ValueError:
            continue
    return None


def _api_time(dt: datetime) -> str:
    return dt.astimezone(IST).strftime("%d-%b-%Y%H:%M:%S")


# ---------------------------------------------------------------- fetching


def fetch_from_indiamart(crm_key: str, start: datetime, end: datetime) -> list[dict]:
    query = urllib.parse.urlencode(
        {"glusr_crm_key": crm_key, "start_time": _api_time(start), "end_time": _api_time(end)}
    )
    try:
        with urllib.request.urlopen(f"{API_URL}?{query}", timeout=30) as resp:
            payload = json.loads(resp.read().decode("utf-8") or "{}")
    except urllib.error.HTTPError as exc:
        raise IndiaMartError(f"IndiaMART returned HTTP {exc.code}.") from exc
    except (urllib.error.URLError, TimeoutError) as exc:
        raise IndiaMartError("Could not reach IndiaMART. Check the internet connection.") from exc
    except ValueError as exc:
        raise IndiaMartError("IndiaMART sent a response that is not JSON.") from exc

    code = int(payload.get("CODE") or 0)
    if code == 200:
        return payload.get("RESPONSE") or []
    if code == 204:  # no leads in this window
        return []
    message = payload.get("MESSAGE") or payload.get("STATUS") or "Unknown error"
    raise IndiaMartError(f"IndiaMART error {code}: {message}")


_TEST_BUYERS = [
    ("Rakesh Patil", "Patil Engineering Works", "Pune", "Maharashtra", "411026"),
    ("Sunita Kulkarni", "Shree Packaging Pvt Ltd", "Chakan", "Maharashtra", "410501"),
    ("Imran Shaikh", "Al-Noor Warehousing", "Bhiwandi", "Maharashtra", "421302"),
    ("Pooja Mehta", "Mehta Auto Components", "Aurangabad", "Maharashtra", "431136"),
    ("Arvind Nair", "Coastal Cold Storage", "Kochi", "Kerala", "682030"),
    ("Harpreet Singh", "Singh Logistics", "Ludhiana", "Punjab", "141003"),
    ("Deepak Joshi", "Joshi Super Market", "Nashik", "Maharashtra", "422002"),
    ("Kavita Reddy", "Reddy Pharma Distributors", "Hyderabad", "Telangana", "500018"),
]
_TEST_PRODUCTS = [
    ("Platform Trolley", "Material Handling Trolleys", "Need 6 platform trolleys, 500 kg capacity, with brakes."),
    ("Heavy Duty Storage Rack", "Industrial Storage Racks", "Looking for 10 slotted angle racks, 6 ft height, 5 shelves."),
    ("Warehouse Pallet Rack", "Pallet Racking System", "Please send quotation for pallet racking, 3 bays, 1 tonne per level."),
    ("Supermarket Display Rack", "Display Racks", "Need gondola racks for a new store, about 20 units. Delivery to site."),
    ("Drum Trolley", "Drum Handling Equipment", "Require 4 drum trolleys for 200 litre drums. Urgent."),
    ("Cylinder Trolley", "Gas Cylinder Trolley", "Want price for double cylinder trolley with chain."),
]


def make_test_enquiries(count: int | None = None) -> list[dict]:
    """Realistic-looking enquiries for trying the flow before the paid key arrives."""
    now = timezone.now().astimezone(IST)
    count = count if count is not None else random.randint(1, 3)
    previous = list(
        IndiaMartEnquiry.objects.filter(is_test=True).values("sender_name", "sender_mobile", "sender_company")[:20]
    )
    rows = []
    for n in range(count):
        product, mcat, message = random.choice(_TEST_PRODUCTS)
        if previous and random.random() < 0.25:
            prev = random.choice(previous)
            name, company, mobile = prev["sender_name"], prev["sender_company"], prev["sender_mobile"]
            buyer = next((b for b in _TEST_BUYERS if b[0] == name), _TEST_BUYERS[0])
        else:
            buyer = random.choice(_TEST_BUYERS)
            name, company = buyer[0], buyer[1]
            mobile = f"+91-9{random.randint(100000000, 999999999)}"
        rows.append(
            {
                "UNIQUE_QUERY_ID": f"TEST-{now:%Y%m%d%H%M%S}-{n}-{random.randint(1000, 9999)}",
                "QUERY_TYPE": random.choice(["W", "W", "B", "P"]),
                "QUERY_TIME": (now - timedelta(minutes=random.randint(0, 14))).strftime("%Y-%m-%d %H:%M:%S"),
                "SENDER_NAME": name,
                "SENDER_MOBILE": mobile,
                "SENDER_EMAIL": f"{name.split()[0].lower()}@example.com",
                "SENDER_COMPANY": company,
                "SENDER_ADDRESS": f"{company}, {buyer[2]}",
                "SENDER_CITY": buyer[2],
                "SENDER_STATE": buyer[3],
                "SENDER_PINCODE": buyer[4],
                "SENDER_COUNTRY_ISO": "IN",
                "QUERY_PRODUCT_NAME": product,
                "QUERY_MESSAGE": message,
                "QUERY_MCAT_NAME": mcat,
                "CALL_DURATION": "",
                "RECEIVER_MOBILE": "",
            }
        )
    return rows


# ---------------------------------------------------------------- routing


def models_q_phone(key: str):
    from django.db.models import Q

    return (
        Q(phone__endswith=key[-4:]) | Q(whatsapp__endswith=key[-4:])
        | Q(alternate_phone_1__endswith=key[-4:]) | Q(alternate_phone_2__endswith=key[-4:])
    ) & (
        Q(phone__contains=key[:3]) | Q(whatsapp__contains=key[:3])
        | Q(alternate_phone_1__contains=key[:3]) | Q(alternate_phone_2__contains=key[:3])
    )


def _contact_matches(contact: SalesContact, key: str) -> bool:
    return any(
        last10(p) == key
        for p in (contact.phone, contact.whatsapp, contact.alternate_phone_1, contact.alternate_phone_2)
    )


def find_known_buyer(mobile: str, email: str) -> SalesContact | None:
    key = last10(mobile)
    if len(key) == 10:
        for contact in SalesContact.objects.filter(models_q_phone(key)).order_by("-created_at"):
            if _contact_matches(contact, key):
                return contact
    if email and "@" in email:
        return SalesContact.objects.filter(email__iexact=email.strip()).order_by("-created_at").first()
    return None


def buyer_owner(contact: SalesContact):
    """The salesperson who last handled this buyer, if they are still an active salesperson."""
    lead = (
        Lead.objects.filter(contact=contact, assigned_to__isnull=False)
        .select_related("assigned_to")
        .order_by("-created_at")
        .first()
    )
    for candidate in (lead.assigned_to if lead else None, contact.created_by):
        if is_salesperson(candidate):
            return candidate
    return None


DEFAULT_WEEK_ANCHOR = date(2026, 12, 28)  # used until the Owner picks whose week it is


def week_start(day: date, settings: IndiaMartSettings) -> date:
    """First day of the week this day falls in. The Owner chooses which weekday a week starts on."""
    return day - timedelta(days=(day.weekday() - settings.week_start_day) % 7)


def today_ist() -> date:
    return timezone.now().astimezone(IST).date()


def active_pool(settings: IndiaMartSettings) -> list:
    return list(settings.assignment_pool.filter(is_active=True).order_by("id"))


def week_person(settings: IndiaMartSettings, day: date | None = None):
    """Whose week it is on this day."""
    pool = active_pool(settings)
    if not pool:
        return None
    start = next((i for i, u in enumerate(pool) if u.id == settings.week_first_id), 0)
    anchor = week_start(settings.week_anchor or DEFAULT_WEEK_ANCHOR, settings)
    weeks = (week_start(day or today_ist(), settings) - anchor).days // 7
    return pool[(start + weeks) % len(pool)]


def set_week_person(settings: IndiaMartSettings, user) -> None:
    """Give the current week to this person; the turns carry on from here."""
    settings.week_anchor = week_start(today_ist(), settings)
    settings.week_first = user


def pick_assignee(settings: IndiaMartSettings, query_time=None):
    """Who gets a new buyer. A weekly lead goes by when the buyer enquired, even if it is fetched after the week ends."""
    if settings.assignment_mode == IndiaMartSettings.MODE_LEAD:
        return next_in_pool(settings)
    now = timezone.now()
    recent = query_time and now - timedelta(days=7) <= query_time <= now
    return week_person(settings, (query_time if recent else now).astimezone(IST).date())


def next_in_pool(settings: IndiaMartSettings):
    pool = active_pool(settings)
    if not pool:
        return None
    last_id = settings.last_assigned_id
    for user in pool:
        if last_id is None or user.id > last_id:
            return user
    return pool[0]


def _next_lead_code() -> str:
    from .crm_views import _next_lead_code as next_code

    return next_code()


@transaction.atomic
def import_enquiry(row: dict, settings: IndiaMartSettings, *, is_test: bool) -> str:
    """Returns 'skipped', 'joined', 'created' or 'unassigned'."""
    query_id = str(row.get("UNIQUE_QUERY_ID") or "").strip()
    if not query_id or IndiaMartEnquiry.objects.filter(unique_query_id=query_id).exists():
        return "skipped"

    def val(key, limit=None):
        text = str(row.get(key) or "").strip()
        return text[:limit] if limit else text

    enquiry = IndiaMartEnquiry(
        unique_query_id=query_id[:64],
        query_type=val("QUERY_TYPE", 8),
        query_time=_parse_query_time(val("QUERY_TIME")),
        sender_name=val("SENDER_NAME", 140) or "IndiaMART buyer",
        sender_mobile=val("SENDER_MOBILE", 40),
        sender_email=val("SENDER_EMAIL", 200),
        sender_company=val("SENDER_COMPANY", 200),
        sender_city=val("SENDER_CITY", 80),
        sender_state=val("SENDER_STATE", 100),
        sender_pincode=val("SENDER_PINCODE", 20),
        sender_address=val("SENDER_ADDRESS"),
        product_name=val("QUERY_PRODUCT_NAME", 255),
        mcat_name=val("QUERY_MCAT_NAME", 255),
        message=val("QUERY_MESSAGE"),
        receiver_mobile=val("RECEIVER_MOBILE", 40),
        call_duration=val("CALL_DURATION", 20),
        raw=row,
        is_test=is_test,
    )

    contact = find_known_buyer(enquiry.sender_mobile, enquiry.sender_email)
    subject = enquiry.product_name or enquiry.mcat_name or "IndiaMART enquiry"
    outcome = "created"

    open_lead = None
    if contact:
        open_lead = (
            Lead.objects.filter(contact=contact, created_at__gte=timezone.now() - timedelta(days=OPEN_LEAD_DAYS))
            .exclude(stage__in=CLOSED_STAGES)
            .select_related("assigned_to")
            .order_by("-created_at")
            .first()
        )

    if open_lead:
        assignee = open_lead.assigned_to
        enquiry.assignment_reason = IndiaMartEnquiry.REASON_OPEN_LEAD
        enquiry.lead = open_lead
        enquiry.contact = contact
        enquiry.first_contacted_at = timezone.now() if open_lead.stage != Lead.STAGE_NEW else None
        stamp = timezone.localtime().strftime("%d %b %Y %H:%M")
        open_lead.notes = (open_lead.notes + "\n\n" if open_lead.notes else "") + (
            f"[IndiaMART {stamp}] {subject}: {enquiry.message}".strip()
        )
        open_lead.save(update_fields=["notes", "updated_at"])
        lead = open_lead
        outcome = "joined"
    else:
        owner = buyer_owner(contact) if contact else None
        if owner:
            assignee = owner
            enquiry.assignment_reason = IndiaMartEnquiry.REASON_REPEAT_BUYER
        else:
            assignee = pick_assignee(settings, enquiry.query_time)
            if assignee:
                weekly = settings.assignment_mode == IndiaMartSettings.MODE_WEEK
                enquiry.assignment_reason = IndiaMartEnquiry.REASON_WEEKLY if weekly else IndiaMartEnquiry.REASON_ROUND_ROBIN
                settings.last_assigned = assignee
                settings.save(update_fields=["last_assigned", "updated_at"])
            else:
                enquiry.assignment_reason = IndiaMartEnquiry.REASON_NO_POOL
                outcome = "unassigned"

        if not contact:
            contact = SalesContact.objects.create(
                full_name=enquiry.sender_name,
                company_name_text=enquiry.sender_company,
                phone=enquiry.sender_mobile,
                email=enquiry.sender_email if "@" in enquiry.sender_email else "",
                city=enquiry.sender_city or "Pune",
                state=enquiry.sender_state,
                pincode=enquiry.sender_pincode,
                address=enquiry.sender_address,
                tags=["IndiaMART"],
                created_by=assignee,
                is_demo=is_test,
            )
        lead = Lead.objects.create(
            lead_code=_next_lead_code(),
            title=subject[:200],
            pipeline="Online Leads",
            company_name=enquiry.sender_company,
            contact=contact,
            contact_name=enquiry.sender_name,
            contact_phone=enquiry.sender_mobile,
            contact_email=enquiry.sender_email if "@" in enquiry.sender_email else "",
            source="IndiaMART",
            stage=Lead.STAGE_NEW,
            priority="High",
            assigned_to=assignee,
            notes=enquiry.message,
            tags=["IndiaMART"],
            is_demo=is_test,
        )
        enquiry.lead = lead
        enquiry.contact = contact

    enquiry.assigned_to = assignee
    enquiry.save()

    log_audit(
        actor=None,
        module="Sales",
        entity_type="Lead",
        entity_id=lead.id,
        entity_label=f"{lead.lead_code} — {lead.title}",
        action="IndiaMART Enquiry",
        new_state=lead.stage,
        details={
            "query_id": enquiry.unique_query_id,
            "assigned_to": display_name(assignee),
            "reason": enquiry.get_assignment_reason_display(),
        },
        is_demo=is_test,
    )

    hours = settings.alert_after_hours
    if assignee:
        if outcome == "joined":
            title = f"{enquiry.sender_name} enquired again on IndiaMART"
        else:
            title = f"New IndiaMART lead: {enquiry.sender_name}"
        notify_user(
            recipient=assignee,
            title=title,
            message=f"{lead.lead_code} · {subject}. Call {enquiry.sender_mobile or 'the buyer'} within {hours} h.",
            severity=Notification.SEVERITY_WARNING,
            link_path=LEADS_LINK,
            entity_type="Lead",
            entity_id=lead.id,
            target_role=ROLE_SALES,
            is_demo=is_test,
        )
    else:
        for owner in owners():
            notify_user(
                recipient=owner,
                title=f"IndiaMART lead needs a salesperson: {enquiry.sender_name}",
                message=f"{lead.lead_code} · {subject}. No one is in the assignment pool.",
                severity=Notification.SEVERITY_ALERT,
                link_path=ADMIN_LINK,
                entity_type="Lead",
                entity_id=lead.id,
                target_role=ROLE_OWNER,
                is_demo=is_test,
            )
    return outcome


# ---------------------------------------------------------------- sync + alerts


def sync(*, manual: bool = False, settings: IndiaMartSettings | None = None) -> SyncResult:
    settings = settings or IndiaMartSettings.load()
    result = SyncResult()
    now = timezone.now()

    if not settings.test_mode:
        if not settings.crm_key:
            raise IndiaMartError("Add the IndiaMART CRM key first, or switch on test data.")
        if settings.last_synced_at and now - settings.last_synced_at < MIN_REAL_INTERVAL:
            wait = MIN_REAL_INTERVAL - (now - settings.last_synced_at)
            minutes = max(1, int(wait.total_seconds() // 60) + 1)
            raise IndiaMartError(
                f"IndiaMART allows one call every 5 minutes. Try again in {minutes} min."
            )

    start = (settings.last_window_end or now - FIRST_SYNC_LOOKBACK) - timedelta(minutes=5)
    start = max(start, now - MAX_WINDOW + timedelta(minutes=1))
    try:
        rows = make_test_enquiries() if settings.test_mode else fetch_from_indiamart(settings.crm_key, start, now)
    except IndiaMartError as exc:
        result.errors.append(str(exc))
        settings.last_synced_at = now
        settings.last_sync_ok = False
        settings.last_sync_message = result.message
        settings.save(update_fields=["last_synced_at", "last_sync_ok", "last_sync_message", "updated_at"])
        return result

    result.fetched = len(rows)
    rows.sort(key=lambda r: str(r.get("QUERY_TIME") or ""))
    for row in rows:
        try:
            outcome = import_enquiry(row, settings, is_test=settings.test_mode)
        except Exception as exc:  # one bad row must not stop the rest
            result.errors.append(f"Could not import {row.get('UNIQUE_QUERY_ID')}: {exc}")
            continue
        if outcome == "skipped":
            result.skipped += 1
        elif outcome == "joined":
            result.joined += 1
        else:
            result.created += 1
            if outcome == "unassigned":
                result.unassigned += 1

    settings.last_synced_at = now
    settings.last_sync_ok = not result.errors
    settings.last_sync_message = result.message
    if not result.errors or result.created or result.joined:
        settings.last_window_end = now
    settings.save(
        update_fields=["last_synced_at", "last_sync_ok", "last_sync_message", "last_window_end", "updated_at"]
    )
    return result


def sync_due(settings: IndiaMartSettings, now=None) -> bool:
    now = now or timezone.now()
    if not settings.is_enabled:
        return False
    if not settings.last_synced_at:
        return True
    return now - settings.last_synced_at >= timedelta(minutes=max(5, settings.sync_interval_minutes))


def refresh_contacted() -> int:
    """Marks enquiries contacted once their lead has moved past New or has a completed follow-up."""
    marked = 0
    waiting = IndiaMartEnquiry.objects.filter(first_contacted_at__isnull=True, lead__isnull=False).select_related("lead")
    for enquiry in waiting:
        lead = enquiry.lead
        done = (
            FollowUp.objects.filter(lead=lead, status=FollowUp.STATUS_COMPLETED, completed_at__gte=enquiry.received_at)
            .order_by("completed_at")
            .values_list("completed_at", flat=True)
            .first()
        )
        if done or lead.stage != Lead.STAGE_NEW:
            enquiry.first_contacted_at = done or max(lead.updated_at, enquiry.received_at)
            enquiry.save(update_fields=["first_contacted_at"])
            marked += 1
    return marked


def send_overdue_alerts(now=None) -> int:
    now = now or timezone.now()
    settings = IndiaMartSettings.load()
    refresh_contacted()
    cutoff = now - timedelta(hours=settings.alert_after_hours)
    overdue = IndiaMartEnquiry.objects.filter(
        first_contacted_at__isnull=True,
        overdue_alerted_at__isnull=True,
        lead__isnull=False,
        received_at__lte=cutoff,
    ).select_related("lead", "assigned_to")
    sent = 0
    owner_list = list(owners())
    for enquiry in overdue:
        lead = enquiry.lead
        who = display_name(enquiry.assigned_to) or "nobody"
        for owner in owner_list:
            notify_user(
                recipient=owner,
                title=f"IndiaMART lead not called: {enquiry.sender_name}",
                message=(
                    f"{lead.lead_code} · assigned to {who} · waiting over {settings.alert_after_hours} h. "
                    "Reassign it from Admin → IndiaMART."
                ),
                severity=Notification.SEVERITY_ALERT,
                link_path=ADMIN_LINK,
                entity_type="Lead",
                entity_id=lead.id,
                target_role=ROLE_OWNER,
                is_demo=enquiry.is_test,
            )
        if enquiry.assigned_to and enquiry.assigned_to not in owner_list:
            notify_user(
                recipient=enquiry.assigned_to,
                title=f"Overdue: call {enquiry.sender_name}",
                message=f"{lead.lead_code} has waited over {settings.alert_after_hours} h. The Owner has been alerted.",
                severity=Notification.SEVERITY_ALERT,
                link_path=LEADS_LINK,
                entity_type="Lead",
                entity_id=lead.id,
                target_role=ROLE_SALES,
                is_demo=enquiry.is_test,
            )
        enquiry.overdue_alerted_at = now
        enquiry.save(update_fields=["overdue_alerted_at"])
        sent += 1
    return sent


@transaction.atomic
def reassign(enquiry: IndiaMartEnquiry, user, *, actor) -> IndiaMartEnquiry:
    previous = enquiry.assigned_to
    enquiry.assigned_to = user
    enquiry.assignment_reason = IndiaMartEnquiry.REASON_MANUAL
    enquiry.save(update_fields=["assigned_to", "assignment_reason"])
    lead = enquiry.lead
    if lead:
        lead.assigned_to = user
        lead.save(update_fields=["assigned_to", "updated_at"])
        if enquiry.contact and not enquiry.contact.created_by:
            enquiry.contact.created_by = user
            enquiry.contact.save(update_fields=["created_by", "updated_at"])
        log_audit(
            actor=actor,
            module="Sales",
            entity_type="Lead",
            entity_id=lead.id,
            entity_label=f"{lead.lead_code} — {lead.title}",
            action="IndiaMART Reassign",
            previous_state=display_name(previous),
            new_state=display_name(user),
            is_demo=enquiry.is_test,
        )
        notify_user(
            recipient=user,
            title=f"IndiaMART lead reassigned to you: {enquiry.sender_name}",
            message=f"{lead.lead_code} · {lead.title}. Please call {enquiry.sender_mobile or 'the buyer'} now.",
            severity=Notification.SEVERITY_WARNING,
            link_path=LEADS_LINK,
            entity_type="Lead",
            entity_id=lead.id,
            target_role=ROLE_SALES,
            is_demo=enquiry.is_test,
        )
    return enquiry
