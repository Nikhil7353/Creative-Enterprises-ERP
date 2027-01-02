"""Salespeople compared with the month's target, for the graph on the Sales dashboard.

GET  /api/sales/crm/team-target/?offset=0   (1 = last month, and so on)
POST /api/sales/crm/team-target/ {"amount_inr": 700000}   Owner only; from this month on

Salespeople see each other's totals here (amount won and number of leads) and nothing else about those leads.
"""

from collections import defaultdict
from decimal import Decimal, InvalidOperation

from django.contrib.auth.models import User
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView

from core.models import ROLE_OWNER, ROLE_SALES, get_effective_today
from core.permissions import RoleRequiredPermission
from core.services import log_audit

from .dashboard_trend import MAX_OFFSET, SalesDashboardTrendView, _add_months, _local_date, _month_end
from .models import Lead, SalesTarget
from .scoping import sees_all_sales

ZERO = Decimal("0.00")


def target_for(month):
    row = SalesTarget.objects.filter(month__lte=month).order_by("-month").first()
    return row.amount_inr if row else None


class TeamTargetView(APIView):
    permission_classes = [RoleRequiredPermission]
    allowed_roles = [ROLE_OWNER, ROLE_SALES]
    read_roles = [ROLE_OWNER, ROLE_SALES]

    def _data(self, request, offset: int) -> dict:
        today = get_effective_today()
        start = _add_months(today.replace(day=1), -offset)
        end = _month_end(start)
        last_day = today.day if offset == 0 else end.day
        # Ordered by id, so each person keeps the same colour every month.
        people = list(
            User.objects.filter(is_active=True, groups__name=ROLE_SALES).exclude(groups__name=ROLE_OWNER).distinct().order_by("id")
        )
        won = defaultdict(lambda: defaultdict(lambda: [ZERO, 0]))
        for lead in SalesDashboardTrendView.won_between(Lead.objects.filter(assigned_to__in=people), start, end):
            day = (lead.actual_close_date or _local_date(lead.updated_at))
            if start <= day <= end:
                cell = won[lead.assigned_to_id][min(day.day, last_day)]
                cell[0] += lead.value_inr or ZERO
                cell[1] += 1

        target = target_for(start)
        rows = []
        for person in people:
            amount, count, points = ZERO, 0, []
            for day in range(1, last_day + 1):
                if day in won[person.id]:
                    amount += won[person.id][day][0]
                    count += won[person.id][day][1]
                points.append({"day": day, "amount": float(amount), "count": count})
            rows.append({
                "user_id": person.id,
                "name": person.get_full_name() or person.username,
                "amount_inr": str(amount),
                "count": count,
                "percent": round(float(amount / target * 100)) if target else None,
                "points": points,
            })
        return {
            "month": start.isoformat(),
            "month_label": start.strftime("%B %Y"),
            "short_label": start.strftime("%b"),
            "days": end.day,
            "is_current": offset == 0,
            "target_inr": str(target) if target is not None else None,
            "can_set": sees_all_sales(request.user),
            "people": rows,
        }

    def get(self, request):
        try:
            offset = int(request.query_params.get("offset") or 0)
        except ValueError as exc:
            raise ValidationError({"offset": "Offset must be a whole number."}) from exc
        if not 0 <= offset <= MAX_OFFSET:
            raise ValidationError({"offset": f"Offset must be between 0 and {MAX_OFFSET}."})
        return Response(self._data(request, offset))

    def post(self, request):
        if not sees_all_sales(request.user):
            raise PermissionDenied("Only the Owner can set the sales target.")
        try:
            amount = Decimal(str(request.data.get("amount_inr") or "").replace(",", "")).quantize(Decimal("0.01"))
        except InvalidOperation as exc:
            raise ValidationError({"amount_inr": "Enter the target in rupees, e.g. 700000."}) from exc
        if not amount.is_finite() or not Decimal("1") <= amount < Decimal("1000000000000"):
            raise ValidationError({"amount_inr": "Enter a target of ₹1 or more."})
        month = get_effective_today().replace(day=1)
        before = target_for(month)
        target, _ = SalesTarget.objects.update_or_create(month=month, defaults={"amount_inr": amount, "set_by": request.user})
        log_audit(
            actor=request.user, module="sales_crm", entity_type="SalesTarget", entity_id=target.id,
            entity_label=f"Sales target from {month:%B %Y}", action="SET_SALES_TARGET",
            previous_state=f"₹{before:,.2f}" if before is not None else "", new_state=f"₹{amount:,.2f}", is_demo=False,
        )
        return Response(self._data(request, 0))
