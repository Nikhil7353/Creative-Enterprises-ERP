"""Company serial numbers, and finding out whether a company is already in the system.

A match is strong when it is almost certainly the same company: the same GSTIN, the same phone number, or for an
industrial company the same name in the same city. Strong matches are blocked for Sales; the Owner may still go on.
Anything weaker (a branch in another city, a person with the same name, a similar spelling) is only a warning.
"""

import re
from collections import defaultdict
from difflib import SequenceMatcher

from .models import Customer

PREFIX = {Customer.COMPANY_TYPE_INDUSTRIAL: "IN", Customer.COMPANY_TYPE_DOMESTIC: "DO"}
# Words that do not tell two companies apart.
NOISE = {"pvt", "private", "ltd", "limited", "llp", "llc", "inc", "co", "company", "corp", "corporation", "the", "ms", "and"}
MAX_MATCHES = 5


def next_company_code(company_type: str, day) -> str:
    """IN-20270101001: industrial, 1 Jan 2027, first that day. Domestic has its own count, DO-20270101001."""
    start = f"{PREFIX.get(company_type, 'IN')}-{day:%Y%m%d}"
    used = [
        int(code[len(start):]) for code in Customer.objects.filter(code__startswith=start).values_list("code", flat=True)
        if code[len(start):].isdigit()
    ]
    return f"{start}{max(used, default=0) + 1:03d}"


def name_words(name: str) -> list[str]:
    words = re.sub(r"[^\w\s]", " ", re.sub(r"\bm/s\b", " ", (name or "").lower()).replace(".", "")).split()
    return [w for w in words if w not in NOISE] or words


def phone_numbers(value: str) -> set[str]:
    """The last ten digits of each number typed, so +91 98765 43210 and 09876543210 are the same."""
    numbers = (re.sub(r"\D", "", part) for part in re.split(r"[,;/]", value or ""))
    return {n[-10:] for n in numbers if len(n) >= 10}


def _similar(a: list[str], b: list[str]) -> bool:
    short, long = sorted((a, b), key=len)
    if len(short) >= 2 and set(short) <= set(long):
        return True
    one, two = "".join(a), "".join(b)
    return min(len(one), len(two)) >= 5 and SequenceMatcher(None, one, two).ratio() >= 0.86


def find_matches(*, name="", phone="", gstin="", email="", city="", company_type="", exclude_id=None) -> list[tuple]:
    """[(company, strong, reasons)], strongest first."""
    from sales.models import SalesContact

    words, numbers = name_words(name), phone_numbers(phone)
    gstin, email, city = gstin.strip().upper(), email.strip().lower(), city.strip().lower()
    contact_numbers = defaultdict(set)
    if numbers:
        for company_id, value in SalesContact.objects.filter(company__isnull=False).exclude(phone="").values_list("company_id", "phone"):
            contact_numbers[company_id] |= phone_numbers(value)

    found = []
    for company in Customer.objects.exclude(pk=exclude_id).select_related("created_by", "assigned_to"):
        reasons, strong = [], False
        if gstin and company.gstin.strip().upper() == gstin:
            reasons.append("Same GSTIN")
            strong = True
        if numbers & (phone_numbers(company.phone) | contact_numbers[company.id]):
            reasons.append("Same phone number")
            strong = True
        if words:
            theirs = name_words(company.name)
            if "".join(words) == "".join(theirs):
                same_city = not city or not company.city or company.city.strip().lower() == city
                reasons.append("Same name" if same_city else f"Same name, in {company.city}")
                industrial = Customer.COMPANY_TYPE_INDUSTRIAL
                strong = strong or (same_city and company.company_type == industrial and company_type in ("", industrial))
            elif _similar(words, theirs):
                reasons.append("Similar name")
        if email and company.email.strip().lower() == email:
            reasons.append("Same email")
        if reasons:
            found.append((company, strong, reasons))
    found.sort(key=lambda row: (not row[1], -len(row[2]), row[0].name))
    return found[:MAX_MATCHES]


def person_name(user) -> str:
    return (user.get_full_name() or user.username) if user else ""


def describe_match(match: tuple, user) -> dict:
    from .serializers import CustomerLookupSerializer

    company, strong, reasons = match
    adder = company.created_by or company.assigned_to
    return {
        **CustomerLookupSerializer(company).data,
        "strong": strong,
        "reasons": reasons,
        "created_by_name": person_name(adder),
        "created_by_me": bool(adder and adder == user),
        "created_at": company.created_at,
    }
