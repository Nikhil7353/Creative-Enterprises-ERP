"""Owner-only receivables: what each deal is worth, what came in, what is still due, and payments to verify."""

from datetime import timedelta
from decimal import Decimal

from django.db import transaction
from django.db.models import Q
from django.utils import timezone
from rest_framework import status
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView

from core.models import ROLE_OWNER, Notification, get_effective_today
from core.permissions import require_roles
from core.services import log_audit, notify_user

from .models import Lead, SalesPaymentCollection

OwnerOnly = require_roles(ROLE_OWNER)
ZERO = Decimal("0")
UNVERIFIED = (SalesPaymentCollection.STATUS_PENDING, SalesPaymentCollection.STATUS_COLLECTED)


def _name(user):
    return (user.get_full_name() or user.username) if user else ""


def _bucket(days):
    if days is None:
        return "No date"
    if days <= 30:
        return "0–30 days"
    if days <= 60:
        return "31–60 days"
    return "60+ days"


def serialize_payment(p: SalesPaymentCollection) -> dict:
    return {
        "id": p.id,
        "number": p.collection_number,
        "amount_inr": str(p.amount_inr),
        "payment_date": p.payment_date.isoformat(),
        "method": p.method_label,
        "paid_to": p.paid_to,
        "reference_no": p.reference_no,
        "payment_type": p.payment_type,
        "status": p.status,
        "customer_name": p.customer.name if p.customer_id else "",
        "lead_id": p.lead_id,
        "lead_code": p.lead.lead_code if p.lead_id else "",
        "lead_title": p.lead.title if p.lead_id else "",
        "recorded_by_name": _name(p.recorded_by),
        "notes": p.notes,
    }


class ReceivablesView(APIView):
    permission_classes = [OwnerOnly]

    def get(self, request):
        today = get_effective_today()
        leads = (
            Lead.objects.filter(Q(deal_value_inr__isnull=False) | Q(sales_collections__isnull=False))
            .exclude(stage=Lead.STAGE_LOST)
            .select_related("company", "assigned_to")
            .prefetch_related("sales_collections")
            .distinct()
        )
        rows = []
        totals = {"deal": ZERO, "received": ZERO, "verified": ZERO, "remaining": ZERO, "advance_due": ZERO}
        buckets = {"0–30 days": ZERO, "31–60 days": ZERO, "60+ days": ZERO, "No date": ZERO}
        advance_due_count = 0
        for lead in leads:
            pays = list(lead.sales_collections.all())
            received = sum((p.amount_inr for p in pays), ZERO)
            verified = sum((p.amount_inr for p in pays if p.status == SalesPaymentCollection.STATUS_VERIFIED), ZERO)
            deal = lead.deal_value_inr
            remaining = max(deal - received, ZERO) if deal is not None else None
            advance_due = max(lead.advance_asked_inr - received, ZERO) if lead.advance_asked_inr is not None else None
            since = lead.actual_close_date or (timezone.localtime(lead.stage_changed_at).date() if lead.stage_changed_at else None)
            age = (today - since).days if since else None
            last_paid = max((p.payment_date for p in pays), default=None)
            if deal is not None:
                totals["deal"] += deal
                totals["remaining"] += remaining
                if remaining > 0:
                    buckets[_bucket(age)] += remaining
            totals["received"] += received
            totals["verified"] += verified
            if advance_due:
                totals["advance_due"] += advance_due
                advance_due_count += 1
            rows.append({
                "lead_id": lead.id,
                "lead_code": lead.lead_code,
                "lead_title": lead.title,
                "stage": lead.stage,
                "company_name": lead.company.name if lead.company_id else lead.company_name,
                "salesperson": _name(lead.assigned_to),
                "salesperson_id": lead.assigned_to_id,
                "deal_value_inr": str(deal) if deal is not None else None,
                "advance_percent": str(lead.advance_percent) if lead.advance_percent is not None else None,
                "advance_asked_inr": str(lead.advance_asked_inr) if lead.advance_asked_inr is not None else None,
                "received_inr": str(received),
                "verified_inr": str(verified),
                "remaining_inr": str(remaining) if remaining is not None else None,
                "advance_due_inr": str(advance_due) if advance_due is not None else None,
                "paid_percent": round(float(received / deal * 100), 1) if deal else None,
                "age_days": age,
                "age_bucket": _bucket(age) if remaining else "",
                "last_payment_date": last_paid.isoformat() if last_paid else None,
                "unverified_count": sum(1 for p in pays if p.status in UNVERIFIED),
            })
        rows.sort(key=lambda r: (-(Decimal(r["remaining_inr"]) if r["remaining_inr"] else ZERO), r["lead_code"]))

        pending = (
            SalesPaymentCollection.objects.filter(status__in=UNVERIFIED)
            .select_related("customer", "lead", "recorded_by")
            .order_by("-payment_date", "-id")
        )
        recent = (
            SalesPaymentCollection.objects.filter(status=SalesPaymentCollection.STATUS_VERIFIED)
            .select_related("customer", "lead", "recorded_by")
            .order_by("-payment_date", "-id")[:15]
        )
        pending_list = [serialize_payment(p) for p in pending]
        # Money saved without naming a lead is still money received.
        unlinked = ZERO
        for amount, state in SalesPaymentCollection.objects.filter(lead__isnull=True).values_list("amount_inr", "status"):
            unlinked += amount
            totals["received"] += amount
            if state == SalesPaymentCollection.STATUS_VERIFIED:
                totals["verified"] += amount
        return Response({
            "summary": {
                "deal_value_inr": str(totals["deal"]),
                "received_inr": str(totals["received"]),
                "verified_inr": str(totals["verified"]),
                "unlinked_inr": str(unlinked),
                "remaining_inr": str(totals["remaining"]),
                "advance_due_inr": str(totals["advance_due"]),
                "advance_due_count": advance_due_count,
                "pending_count": len(pending_list),
                "pending_inr": str(sum((Decimal(p["amount_inr"]) for p in pending_list), ZERO)),
                "aging": [{"bucket": k, "amount_inr": str(v)} for k, v in buckets.items() if k != "No date" or v],
            },
            "deals": rows,
            "pending": pending_list,
            "recently_verified": [serialize_payment(p) for p in recent],
        })


class VerifyPaymentView(APIView):
    permission_classes = [OwnerOnly]

    @transaction.atomic
    def post(self, request, pk: int):
        p = SalesPaymentCollection.objects.select_for_update(of=("self",)).select_related("customer", "lead", "recorded_by").filter(pk=pk).first()
        if not p:
            return Response({"detail": "Payment not found."}, status=status.HTTP_404_NOT_FOUND)
        if p.status == SalesPaymentCollection.STATUS_VERIFIED:
            raise ValidationError({"detail": f"{p.collection_number} is already verified."})
        previous = p.status
        p.status = SalesPaymentCollection.STATUS_VERIFIED
        note = (request.data.get("note") or "").strip()
        if note:
            p.notes = f"{p.notes}\nVerified: {note}".strip()
        p.save(update_fields=["status", "notes"])
        log_audit(
            actor=request.user,
            module="sales_crm",
            entity_type="Lead" if p.lead_id else "SalesPaymentCollection",
            entity_id=p.lead_id or p.id,
            entity_label=f"{p.lead.lead_code} — {p.lead.title}" if p.lead_id else p.collection_number,
            action="VERIFY_PAYMENT",
            previous_state=previous,
            new_state=f"Verified ₹{p.amount_inr:,.2f} · {p.collection_number}",
            reason=note,
            is_demo=False,
        )
        if p.recorded_by and p.recorded_by != request.user:
            notify_user(
                recipient=p.recorded_by,
                title=f"Payment verified: {p.collection_number}",
                message=f"₹{p.amount_inr:,.2f} from {p.customer.name} ({f'{p.method_label} {p.reference_no}'.strip()}) was verified by the Owner.",
                severity=Notification.SEVERITY_INFO,
                link_path=f"/sales/leads?lead={p.lead_id}" if p.lead_id else "/sales/payments",
                entity_type="Lead" if p.lead_id else "SalesPaymentCollection",
                entity_id=p.lead_id or p.id,
                is_demo=False,
            )
        return Response(serialize_payment(p))
