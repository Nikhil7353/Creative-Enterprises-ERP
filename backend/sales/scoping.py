"""Who sees which Sales records.

The Owner sees everything. Each salesperson sees only their own work: leads assigned to or
created by them, and the follow-ups, contacts, tasks, quotations and payments that belong
to those leads or that they created. Companies and products stay shared, so two people
don't create the same customer twice.
"""

from django.db.models import Q

from core.models import ROLE_OWNER, ROLE_SALES
from core.permissions import get_user_roles, user_has_any_role


def sees_all_sales(user) -> bool:
    return user_has_any_role(user, [ROLE_OWNER])


def leads_for(user, qs):
    if sees_all_sales(user):
        return qs
    return qs.filter(Q(assigned_to=user) | Q(created_by=user))


def followups_for(user, qs):
    if sees_all_sales(user):
        return qs
    return qs.filter(Q(assigned_to=user) | Q(created_by=user) | Q(lead__assigned_to=user)).distinct()


def contacts_for(user, qs):
    if sees_all_sales(user):
        return qs
    return qs.filter(
        Q(created_by=user) | Q(leads__assigned_to=user) | Q(additional_leads__assigned_to=user)
    ).distinct()


def tasks_for(user, qs):
    if sees_all_sales(user):
        return qs
    return qs.filter(Q(assignee=user) | Q(reporter=user) | Q(lead__assigned_to=user)).distinct()


def collections_for(user, qs):
    if sees_all_sales(user):
        return qs
    return qs.filter(Q(recorded_by=user) | Q(lead__assigned_to=user)).distinct()


def quotations_for(user, qs):
    if sees_all_sales(user):
        return qs
    return qs.filter(Q(created_by=user) | Q(lead__assigned_to=user)).distinct()


def orders_for(user, qs):
    """Salespeople see orders from their own quotations. Stores, Production and the rest need every order."""
    if sees_all_sales(user) or set(get_user_roles(user)) - {ROLE_SALES}:
        return qs
    return qs.filter(
        Q(created_by=user) | Q(source_quotation__created_by=user) | Q(source_quotation__lead__assigned_to=user)
    ).distinct()


def invoices_for(user, qs):
    """Invoices for orders that came from this salesperson's quotations."""
    if sees_all_sales(user):
        return qs
    return qs.filter(
        Q(sales_order__source_quotation__created_by=user) | Q(sales_order__source_quotation__lead__assigned_to=user)
    ).distinct()


def finance_payments_for(user, qs):
    if sees_all_sales(user):
        return qs
    return qs.filter(
        Q(invoice__sales_order__source_quotation__created_by=user)
        | Q(invoice__sales_order__source_quotation__lead__assigned_to=user)
    ).distinct()


def activity_for(user, qs):
    """Audit/activity entries: a salesperson sees their own actions."""
    if sees_all_sales(user):
        return qs
    return qs.filter(actor=user)
