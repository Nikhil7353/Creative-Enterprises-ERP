"""Is someone else already working with this customer? Checked while a lead is typed, and again when it is saved.

Only the other salesperson's name, how many leads they have and since when are shared. Their leads stay private.
"""

from core.models import ROLE_OWNER
from core.services import notify_role, notify_user
from masters.company_identity import describe_match, find_matches, name_words, person_name, phone_numbers
from masters.models import Customer

from .models import Lead
from .scoping import sees_all_sales


def find_overlap(user, *, assignee_id=None, company_id=None, company_name="", phone="", company_type="") -> dict:
    company = Customer.objects.select_related("created_by", "assigned_to").filter(pk=company_id).first() if company_id else None
    words = "".join(name_words(company.name if company else company_name))
    numbers = phone_numbers(phone)
    people = {}
    rows = (
        Lead.objects.exclude(stage=Lead.STAGE_LOST).filter(assigned_to__isnull=False)
        .exclude(assigned_to_id=assignee_id or user.id).select_related("assigned_to", "company")
        .only("stage", "created_at", "company_name", "contact_phone", "company__name", "assigned_to__first_name",
              "assigned_to__last_name", "assigned_to__username")
    )
    for lead in rows:
        name = lead.company.name if lead.company_id else lead.company_name
        same = (
            (company and lead.company_id == company.id)
            or (words and len(words) >= 3 and "".join(name_words(name)) == words)
            or bool(numbers & phone_numbers(lead.contact_phone))
        )
        if not same:
            continue
        row = people.setdefault(lead.assigned_to_id, {
            "user_id": lead.assigned_to_id, "name": person_name(lead.assigned_to), "open": 0, "won": 0, "since": lead.created_at,
        })
        row["won" if lead.stage == Lead.STAGE_WON else "open"] += 1
        row["since"] = min(row["since"], lead.created_at)

    companies = []
    if not company and (company_name.strip() or numbers):
        companies = [
            describe_match(m, user) for m in find_matches(name=company_name, phone=phone, company_type=company_type)
        ]
    adder = (company.created_by or company.assigned_to) if company else None
    return {
        "people": sorted(people.values(), key=lambda r: r["since"]),
        "companies": companies,
        "company": {
            "name": company.name, "code": company.code, "created_by_name": person_name(adder),
            "created_by_me": adder == user, "created_at": company.created_at,
        } if company else None,
    }


def count_text(row) -> str:
    parts = [f"{row[k]} {word} lead{'' if row[k] == 1 else 's'}" for k, word in (("open", "open"), ("won", "won")) if row[k]]
    return " and ".join(parts)


def needs_confirming(overlap) -> str:
    """The sentence shown when the lead cannot be saved without a yes; empty when there is nothing to ask."""
    if overlap["people"]:
        row = overlap["people"][0]
        return f"{row['name']} already has {count_text(row)} with this customer."
    strong = next((c for c in overlap["companies"] if c["strong"]), None)
    if strong:
        by = "you" if strong["created_by_me"] else strong["created_by_name"]
        return f"{strong['name']} ({strong['code']}) is already in the system{f', added by {by}' if by else ''}. Pick it as the company."
    return ""


def tell_everyone(lead, overlap, user) -> None:
    """The lead was made anyway, so the Owner and the other salesperson hear about it."""
    if not overlap["people"]:
        return
    customer = lead.company.name if lead.company_id else lead.company_name or lead.contact_name
    others = ", ".join(row["name"] for row in overlap["people"])
    title = f"Two salespeople on one customer: {customer}"
    maker = person_name(lead.assigned_to or user)
    if not sees_all_sales(user):
        notify_role(
            role_name=ROLE_OWNER, title=title, message=f"{maker} now has a lead with {customer}. {others} was already working with them.",
            link_path=f"/sales/leads?lead={lead.id}", entity_type="Lead", entity_id=lead.id, is_demo=False,
        )
    for lead_owner in {r["user_id"] for r in overlap["people"]}:
        from django.contrib.auth.models import User

        notify_user(
            recipient=User.objects.get(pk=lead_owner), title=title,
            message=f"{maker} also made a lead with {customer}. Speak to each other before calling the customer.",
            entity_type="Lead", entity_id=lead.id, is_demo=False,
        )
