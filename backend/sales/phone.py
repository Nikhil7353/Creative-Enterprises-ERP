"""Phone number helpers shared by contacts, leads and IndiaMART import."""

import re

from django.db.models import Q

PHONE_FIELDS = ("phone", "whatsapp", "alternate_phone_1", "alternate_phone_2")


def digits(phone: str) -> str:
    return re.sub(r"\D", "", phone or "")


def last10(phone: str) -> str:
    d = digits(phone)
    return d[-10:] if len(d) >= 10 else d


def is_valid_phone(phone: str) -> bool:
    """Indian mobile/landline with optional +91 / 0 prefix: 10 to 13 digits, nothing but digits and + - ( ) spaces."""
    if not phone:
        return True
    if re.search(r"[^\d+\-\s()]", phone):
        return False
    return 10 <= len(digits(phone)) <= 13


def find_contact_by_phone(qs, phone: str, exclude_id=None):
    """First contact in qs whose phone, WhatsApp or alternate numbers end in the same 10 digits."""
    key = last10(phone)
    if len(key) != 10:
        return None
    coarse = Q()
    for field in PHONE_FIELDS:
        coarse |= Q(**{f"{field}__endswith": key[-4:]})
    candidates = qs.filter(coarse)
    if exclude_id:
        candidates = candidates.exclude(pk=exclude_id)
    for contact in candidates.order_by("created_at"):
        if any(last10(getattr(contact, f)) == key for f in PHONE_FIELDS):
            return contact
    return None
