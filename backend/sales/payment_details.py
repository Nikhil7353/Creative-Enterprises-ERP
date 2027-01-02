"""How a payment came and whose account it reached: the UPI app, the account holder's name and the reference.

The reference (UTR, cheque or UPI number) is optional and can be added later, until the Owner verifies the payment.
"""

from django.db.models import Count
from rest_framework.exceptions import ValidationError

from .models import SalesPaymentCollection

UPI_APPS = [app for app, _ in SalesPaymentCollection.UPI_APP_CHOICES]


def clean_paid_to(value) -> str:
    """One spelling per name: "vishal  rathod" becomes the "Vishal Rathod" that is already in use."""
    name = " ".join(str(value or "").split())
    if len(name) > 80:
        raise ValidationError({"paid_to": "Keep the name under 80 letters."})
    if sum(c.isdigit() for c in name) >= 9:
        raise ValidationError({"paid_to": "Write only the name, not the account or phone number."})
    used = SalesPaymentCollection.objects.filter(paid_to__iexact=name).values_list("paid_to", flat=True).first() if name else None
    return used or name


def clean_upi_app(value, method: str) -> str:
    app = str(value or "").strip()
    if method != "UPI":
        return ""
    if app and app not in UPI_APPS:
        raise ValidationError({"upi_app": f"The UPI app must be one of: {', '.join(UPI_APPS)}."})
    return app


def account_names() -> list[str]:
    """Names used before, most used first, to pick from."""
    rows = SalesPaymentCollection.objects.exclude(paid_to="").values("paid_to").annotate(n=Count("id")).order_by("-n", "paid_to")
    return [row["paid_to"] for row in rows[:50]]


def refuse_reference_in_use(reference: str, field: str, exclude_id=None) -> None:
    if reference and SalesPaymentCollection.objects.filter(reference_no__iexact=reference).exclude(pk=exclude_id).exists():
        raise ValidationError({field: "This reference is already recorded against another payment."})


def refuse_double_entry(*, customer_id, amount, paid_on, method: str, field: str) -> None:
    """Without a reference nothing tells two payments apart, so the same one typed twice is stopped here."""
    same = SalesPaymentCollection.objects.filter(
        customer_id=customer_id, amount_inr=amount, payment_date=paid_on, method=method, reference_no=""
    ).first()
    if same:
        raise ValidationError({field: (
            f"{same.collection_number} is already recorded: same amount, date and mode. If this is another payment, enter its reference number."
        )})
