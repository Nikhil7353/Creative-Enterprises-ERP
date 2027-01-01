"""What customers agreed to pay, have paid and still owe. Every Sales screen takes its "due" from here.

An order is counted once: from the lead's agreed deal value, or from its invoices when no lead has a deal value.
"""

from collections import defaultdict
from decimal import Decimal

from finance.models import Invoice

from .models import Lead, SalesPaymentCollection
from .scoping import collections_for, invoices_for, leads_for

ZERO = Decimal("0.00")


def money_by_company(leads, collections, invoices) -> dict:
    """{company id: {"value", "received", "due"}} from querysets already limited to what the person may see."""
    deals = {
        pk: (company, value)
        for pk, company, value in leads.filter(deal_value_inr__isnull=False).exclude(stage=Lead.STAGE_LOST)
        .values_list("id", "company_id", "deal_value_inr")
    }
    invoice_rows = {
        pk: (customer, lead, total, paid)
        for pk, customer, lead, total, paid in invoices.values_list(
            "id", "sales_order__customer_id", "sales_order__source_quotation__lead_id", "total_amount_inr", "paid_amount_inr"
        )
    }
    payments = {
        pk: row for pk, *row in collections.values_list("id", "customer_id", "lead_id", "invoice_id", "amount_inr")
    }

    out = defaultdict(lambda: {"value": ZERO, "received": ZERO, "due": ZERO})
    on_deal, on_invoice, loose = defaultdict(Decimal), defaultdict(Decimal), defaultdict(Decimal)
    for customer, lead, invoice, amount in payments.values():
        if not lead and invoice in invoice_rows:
            lead = invoice_rows[invoice][1]
        if lead in deals:
            on_deal[lead] += amount
        elif invoice in invoice_rows:
            on_invoice[invoice] += amount
        else:
            out[customer]["received"] += amount
            if not lead:
                loose[customer] += amount

    # Finance may record the same money against the invoice, so take the larger figure, never the sum.
    finance_on_deal = defaultdict(Decimal)
    for pk, (customer, lead, total, paid) in invoice_rows.items():
        if lead in deals:
            finance_on_deal[lead] += paid
            continue
        paid = max(paid, on_invoice[pk])
        out[customer]["value"] += total
        out[customer]["received"] += paid
        out[customer]["due"] += max(total - paid, ZERO)
    for pk, (company, value) in deals.items():
        paid = max(on_deal[pk], finance_on_deal[pk])
        out[company]["value"] += value
        out[company]["received"] += paid
        out[company]["due"] += max(value - paid, ZERO)
    # Money paid without naming a lead still reduces what the company owes.
    for customer, amount in loose.items():
        out[customer]["due"] = max(out[customer]["due"] - amount, ZERO)
    return dict(out)


def visible_money(user) -> dict:
    """Totals for every company, from the leads, payments and invoices this person may see."""
    return money_by_company(
        leads_for(user, Lead.objects.all()),
        collections_for(user, SalesPaymentCollection.objects.all()),
        invoices_for(user, Invoice.objects.all()),
    )


def total_of(by_company: dict, key: str) -> Decimal:
    return sum((row[key] for row in by_company.values()), ZERO).quantize(ZERO)
