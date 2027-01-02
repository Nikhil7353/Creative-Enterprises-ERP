"""Deal value, advance asked (as % or ₹) and advance received, entered from the Change Stage form.

Amounts include GST: they are what the client pays. Money the client paid is saved as a
payment collection ("Pending Verification") so it also shows on the Payments page.
"""

from datetime import date
from decimal import ROUND_HALF_UP, Decimal, InvalidOperation

from django.db.models import Sum
from rest_framework.exceptions import ValidationError

from core.models import get_effective_today
from core.services import log_audit

from .models import Lead, SalesPaymentCollection
from .payment_details import clean_paid_to, clean_upi_app, refuse_double_entry, refuse_reference_in_use

CENT = Decimal("0.01")
MAX_VALUE = Decimal("1000000000000")
METHODS = {m for m, _ in SalesPaymentCollection.METHOD_CHOICES}


def _money(raw, field):
    if raw in (None, ""):
        return None
    try:
        value = Decimal(str(raw).replace(",", "").strip()).quantize(CENT, rounding=ROUND_HALF_UP)
    except (InvalidOperation, ValueError):
        raise ValidationError({field: "Enter an amount in rupees, e.g. 107500."})
    if value <= 0:
        raise ValidationError({field: "The amount must be more than ₹0."})
    if value >= MAX_VALUE:
        raise ValidationError({field: "That amount is too large."})
    return value


def received_so_far(lead: Lead) -> Decimal:
    total = lead.sales_collections.aggregate(t=Sum("amount_inr"))["t"]
    return total or Decimal("0")


def validate_deal(lead: Lead, data: dict) -> dict:
    """Checks the deal block and returns clean values; raises ValidationError with field-level messages."""
    if not isinstance(data, dict):
        raise ValidationError({"deal": "Send the deal terms as an object."})
    out = {}
    deal_value = _money(data.get("deal_value_inr"), "deal_value_inr")
    if deal_value is None:
        deal_value = lead.deal_value_inr
    if deal_value is None:
        raise ValidationError({"deal_value_inr": "Enter the final deal value."})
    out["deal_value_inr"] = deal_value

    mode = data.get("advance_mode") or ("percent" if data.get("advance_percent") not in (None, "") else "amount")
    if mode == "percent" and data.get("advance_percent") not in (None, ""):
        try:
            pct = Decimal(str(data["advance_percent"]).strip()).quantize(CENT, rounding=ROUND_HALF_UP)
        except (InvalidOperation, ValueError):
            raise ValidationError({"advance_percent": "Enter a percentage, e.g. 30."})
        if not Decimal("0") < pct <= Decimal("100"):
            raise ValidationError({"advance_percent": "Advance must be between 1% and 100%."})
        out["advance_percent"] = pct
        out["advance_asked_inr"] = (deal_value * pct / 100).quantize(CENT, rounding=ROUND_HALF_UP)
    elif data.get("advance_asked_inr") not in (None, ""):
        asked = _money(data.get("advance_asked_inr"), "advance_asked_inr")
        if asked > deal_value:
            raise ValidationError({"advance_asked_inr": "Advance can't be more than the deal value."})
        out["advance_asked_inr"] = asked
        out["advance_percent"] = (asked / deal_value * 100).quantize(CENT, rounding=ROUND_HALF_UP)

    if "estimated_delivery_date" in data:
        raw = data["estimated_delivery_date"] or None
        try:
            delivery = date.fromisoformat(raw) if raw else None
        except (TypeError, ValueError):
            raise ValidationError({"estimated_delivery_date": "Use the date format YYYY-MM-DD."})
        if delivery and delivery != lead.estimated_delivery_date and delivery < get_effective_today():
            raise ValidationError({"estimated_delivery_date": "The delivery date can't be in the past."})
        out["estimated_delivery_date"] = delivery

    received = data.get("received")
    if received:
        if not isinstance(received, dict):
            raise ValidationError({"received": "Send the payment as an object."})
        amount = _money(received.get("amount_inr"), "received_amount_inr")
        if amount is not None:
            if not lead.company_id:
                raise ValidationError({"received_amount_inr": "Choose the lead's company first, so the payment has a customer."})
            already = received_so_far(lead)
            if already + amount > deal_value:
                left = deal_value - already
                raise ValidationError({"received_amount_inr": f"That's more than the ₹{left:,.2f} still remaining on this deal."})
            method = received.get("method") or "NEFT"
            if method not in METHODS:
                raise ValidationError({"received_method": f"Payment mode must be one of: {', '.join(sorted(METHODS))}."})
            reference = (received.get("reference_no") or "").strip()
            refuse_reference_in_use(reference, "received_reference_no")
            paid_to = clean_paid_to(received.get("paid_to"))
            if "paid_to" in received and not paid_to:
                raise ValidationError({"paid_to": "Say whose account received the money."})
            try:
                paid_on = date.fromisoformat(received.get("payment_date")) if received.get("payment_date") else get_effective_today()
            except ValueError:
                raise ValidationError({"received_payment_date": "Use the date format YYYY-MM-DD."})
            if paid_on > get_effective_today():
                raise ValidationError({"received_payment_date": "The payment date can't be in the future."})
            if not reference:
                refuse_double_entry(
                    customer_id=lead.company_id, amount=amount, paid_on=paid_on, method=method, field="received_reference_no"
                )
            out["received"] = {
                "amount_inr": amount, "method": method, "reference_no": reference, "payment_date": paid_on,
                "upi_app": clean_upi_app(received.get("upi_app"), method), "paid_to": paid_to,
            }
    return out


def apply_deal(lead: Lead, clean: dict, user) -> SalesPaymentCollection | None:
    """Saves the terms on the lead and records any money received. Call inside a transaction."""
    from .crm_views import _next_collection_number

    changed = []
    for field in ("deal_value_inr", "advance_percent", "advance_asked_inr"):
        if field in clean and getattr(lead, field) != clean[field]:
            setattr(lead, field, clean[field])
            changed.append(field)
    if changed:
        lead.save(update_fields=changed + ["updated_at"])
        log_audit(
            actor=user,
            module="sales_crm",
            entity_type="Lead",
            entity_id=lead.id,
            entity_label=f"{lead.lead_code} — {lead.title}",
            action="UPDATE_DEAL_TERMS",
            new_state=(
                f"Deal ₹{lead.deal_value_inr:,.2f}"
                + (f" · advance {lead.advance_percent}% = ₹{lead.advance_asked_inr:,.2f}" if lead.advance_asked_inr else "")
            ),
            is_demo=False,
        )
    if "estimated_delivery_date" in clean and clean["estimated_delivery_date"] != lead.estimated_delivery_date:
        before, after = lead.estimated_delivery_date, clean["estimated_delivery_date"]
        lead.estimated_delivery_date = after
        lead.save(update_fields=["estimated_delivery_date", "updated_at"])
        log_audit(
            actor=user,
            module="sales_crm",
            entity_type="Lead",
            entity_id=lead.id,
            entity_label=f"{lead.lead_code} — {lead.title}",
            action="SET_DELIVERY_DATE",
            previous_state=f"{before:%d %b %Y}" if before else "",
            new_state=f"{after:%d %b %Y}" if after else "Removed",
            is_demo=False,
        )
    received = clean.get("received")
    if not received:
        return None
    collection = SalesPaymentCollection.objects.create(
        collection_number=_next_collection_number(),
        customer_id=lead.company_id,
        lead=lead,
        payment_type=SalesPaymentCollection.TYPE_ADVANCE,
        amount_inr=received["amount_inr"],
        payment_date=received["payment_date"],
        method=received["method"],
        reference_no=received["reference_no"],
        upi_app=received["upi_app"],
        paid_to=received["paid_to"],
        status=SalesPaymentCollection.STATUS_PENDING,
        notes="Advance recorded from the lead's Change Stage form.",
        recorded_by=user,
        is_demo=False,
    )
    log_audit(
        actor=user,
        module="sales_crm",
        entity_type="Lead",
        entity_id=lead.id,
        entity_label=f"{lead.lead_code} — {lead.title}",
        action="RECORD_PAYMENT_COLLECTION",
        new_state=f"₹{collection.amount_inr:,.2f} via {collection.method_label}"
        + (f" to {collection.paid_to}" if collection.paid_to else "") + f" · {collection.collection_number}",
        reason=collection.reference_no,
        is_demo=False,
    )
    return collection


def payment_summary(lead: Lead) -> dict | None:
    """Uses prefetched sales_collections when present."""
    rows = list(lead.sales_collections.all())
    received = sum((r.amount_inr for r in rows), Decimal("0"))
    verified = sum((r.amount_inr for r in rows if r.status == SalesPaymentCollection.STATUS_VERIFIED), Decimal("0"))
    deal = lead.deal_value_inr
    if deal is None and not rows:
        return None
    asked = lead.advance_asked_inr
    return {
        "deal_value_inr": str(deal) if deal is not None else None,
        "advance_percent": str(lead.advance_percent) if lead.advance_percent is not None else None,
        "advance_asked_inr": str(asked) if asked is not None else None,
        "received_inr": str(received.quantize(CENT)),
        "verified_inr": str(verified.quantize(CENT)),
        "pending_verification_inr": str((received - verified).quantize(CENT)),
        "remaining_inr": str(max(deal - received, Decimal("0")).quantize(CENT)) if deal is not None else None,
        "advance_due_inr": str(max(asked - received, Decimal("0")).quantize(CENT)) if asked is not None else None,
        "paid_percent": round(float(received / deal * 100), 1) if deal else None,
        "payments": [
            {
                "id": r.id,
                "number": r.collection_number,
                "amount_inr": str(r.amount_inr),
                "date": r.payment_date.isoformat(),
                "method": r.method_label,
                "paid_to": r.paid_to,
                "reference_no": r.reference_no,
                "status": r.status,
            }
            for r in sorted(rows, key=lambda r: (r.payment_date, r.id), reverse=True)
        ],
    }
