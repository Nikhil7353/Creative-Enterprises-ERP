"""Sales dashboard trend charts: a time window with automatic grouping and the previous window for comparison.

GET /api/sales/crm/dashboard/trend/?metric=won|leads|source&range=7d|1m|3m|6m|12m&offset=0
plus the dashboard's optional filters: source, company_type, assigned_to, company, stage.

offset=0 is the window that ends today; offset=1 is the window before it, and so on.
"""

from calendar import monthrange
from datetime import date, timedelta

from django.utils import timezone
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView

from core.models import ROLE_OWNER, ROLE_SALES, get_effective_today
from core.permissions import RoleRequiredPermission

from .models import Lead
from .scoping import leads_for

METRICS = ("won", "leads", "source")
RANGES = ("7d", "1m", "3m", "6m", "12m")
MAX_OFFSET = 120


def _add_months(d: date, months: int) -> date:
    """First day of the month `months` away from d's month."""
    idx = d.year * 12 + (d.month - 1) + months
    return date(idx // 12, idx % 12 + 1, 1)


def _month_end(d: date) -> date:
    return date(d.year, d.month, monthrange(d.year, d.month)[1])


def _fmt_day(d: date) -> str:
    return f"{d.day} {d.strftime('%b')}"


def resolve_window(range_key: str, offset: int, today: date):
    """Return (start, end, granularity, period_label) for a range shifted `offset` windows back."""
    if range_key == "7d":
        end = today - timedelta(days=7 * offset)
        start = end - timedelta(days=6)
        label = f"{_fmt_day(start)} – {_fmt_day(end)} {end.year}"
        return start, end, "day", label

    months = {"1m": 1, "3m": 3, "6m": 6, "12m": 12}[range_key]
    last_month = _add_months(today.replace(day=1), -months * offset)
    first_month = _add_months(last_month, -(months - 1))
    start, end = first_month, _month_end(last_month)
    if months == 1:
        return start, end, "day", start.strftime("%b %Y")
    granularity = "week" if months == 3 else "month"
    if start.year == end.year:
        label = f"{start.strftime('%b')} – {end.strftime('%b %Y')}"
    else:
        label = f"{start.strftime('%b %Y')} – {end.strftime('%b %Y')}"
    return start, end, granularity, label


def build_buckets(start: date, end: date, granularity: str):
    """List of (bucket_start, bucket_end, label) covering start..end."""
    buckets = []
    cursor = start
    while cursor <= end:
        if granularity == "day":
            b_end = cursor
            label = _fmt_day(cursor)
        elif granularity == "week":
            b_end = min(cursor + timedelta(days=6), end)
            label = _fmt_day(cursor)
        else:
            b_end = _month_end(cursor)
            label = cursor.strftime("%b") if start.year == end.year else cursor.strftime("%b %y")
        buckets.append((cursor, b_end, label))
        cursor = b_end + timedelta(days=1)
    return buckets


def _local_date(dt):
    return timezone.localtime(dt).date() if timezone.is_aware(dt) else dt.date()


class SalesDashboardTrendView(APIView):
    permission_classes = [RoleRequiredPermission]
    allowed_roles = [ROLE_OWNER, ROLE_SALES]
    read_roles = [ROLE_OWNER, ROLE_SALES]

    def _filtered_leads(self, request):
        qs = leads_for(request.user, Lead.objects.all())
        params = request.query_params
        for param, field in (
            ("source", "source"),
            ("company_type", "company_type"),
            ("assigned_to", "assigned_to_id"),
            ("company", "company_id"),
            ("stage", "stage"),
        ):
            value = (params.get(param) or "").strip()
            if value:
                qs = qs.filter(**{field: value})
        return qs

    @staticmethod
    def won_between(qs, start: date, end: date):
        won = qs.filter(stage=Lead.STAGE_WON).only(
            "actual_close_date", "updated_at", "estimated_value_inr", "deal_value_inr", "source", "assigned_to"
        )
        return won.filter(actual_close_date__range=(start, end)) | won.filter(
            actual_close_date__isnull=True,
            updated_at__date__range=(start - timedelta(days=1), end + timedelta(days=1)),
        )

    @staticmethod
    def _dated_rows(qs, metric: str, start: date, end: date):
        """(date, amount, source) for each lead that counts toward the metric between start and end."""
        rows = []
        if metric == "won":
            # Won revenue belongs to the day the deal closed. Older won leads without a close date fall
            # back to their last update.
            for ld in SalesDashboardTrendView.won_between(qs, start, end):
                d = ld.actual_close_date or _local_date(ld.updated_at)
                if start <= d <= end:
                    rows.append((d, float(ld.value_inr or 0), ld.source))
        else:
            created = qs.filter(
                created_at__date__range=(start - timedelta(days=1), end + timedelta(days=1))
            ).only("created_at", "estimated_value_inr", "deal_value_inr", "source")
            for ld in created:
                d = _local_date(ld.created_at)
                if start <= d <= end:
                    rows.append((d, float(ld.value_inr or 0), ld.source))
        return rows

    @staticmethod
    def _totals(rows):
        return {"count": len(rows), "amount": round(sum(r[1] for r in rows), 2)}

    def get(self, request):
        params = request.query_params
        metric = (params.get("metric") or "leads").strip().lower()
        range_key = (params.get("range") or "1m").strip().lower()
        try:
            offset = int(params.get("offset") or 0)
        except (TypeError, ValueError) as exc:
            raise ValidationError({"offset": "Offset must be a whole number."}) from exc
        if metric not in METRICS:
            raise ValidationError({"metric": f"Metric must be one of: {', '.join(METRICS)}."})
        if range_key not in RANGES:
            raise ValidationError({"range": f"Range must be one of: {', '.join(RANGES)}."})
        if offset < 0 or offset > MAX_OFFSET:
            raise ValidationError({"offset": f"Offset must be between 0 and {MAX_OFFSET}."})

        today = get_effective_today()
        start, end, granularity, label = resolve_window(range_key, offset, today)
        p_start, p_end, _, p_label = resolve_window(range_key, offset + 1, today)

        qs = self._filtered_leads(request)
        # Source attribution counts leads by when they arrived.
        row_metric = "leads" if metric == "source" else metric
        rows = self._dated_rows(qs, row_metric, start, end)
        prev_rows = self._dated_rows(qs, row_metric, p_start, p_end)

        if metric == "source":
            granularity = "category"
            from .crm_views import _source_names

            sources = _source_names(qs)
            points = []
            for src in sources:
                cur = [r for r in rows if r[2] == src]
                prev = [r for r in prev_rows if r[2] == src]
                if not cur and not prev:
                    continue
                points.append({
                    "label": src,
                    "count": len(cur),
                    "amount": round(sum(r[1] for r in cur), 2),
                    "prev_count": len(prev),
                    "prev_amount": round(sum(r[1] for r in prev), 2),
                })
        else:
            buckets = build_buckets(start, end, granularity)
            prev_buckets = build_buckets(p_start, p_end, granularity)
            points = []
            for idx, (b_start, b_end, b_label) in enumerate(buckets):
                cur = [r for r in rows if b_start <= r[0] <= b_end]
                point = {
                    "label": b_label,
                    "start": b_start.isoformat(),
                    "end": b_end.isoformat(),
                    "count": len(cur),
                    "amount": round(sum(r[1] for r in cur), 2),
                    "prev_count": None,
                    "prev_amount": None,
                }
                # Line up with the bucket in the same position of the previous window (day 5 vs day 5).
                if idx < len(prev_buckets):
                    pb_start, pb_end, _ = prev_buckets[idx]
                    prev = [r for r in prev_rows if pb_start <= r[0] <= pb_end]
                    point["prev_count"] = len(prev)
                    point["prev_amount"] = round(sum(r[1] for r in prev), 2)
                points.append(point)

        return Response({
            "metric": metric,
            "range": range_key,
            "offset": offset,
            "granularity": granularity,
            "start": start.isoformat(),
            "end": end.isoformat(),
            "period_label": label,
            "previous_label": p_label,
            "is_current": offset == 0,
            "points": points,
            "totals": self._totals(rows),
            "previous_totals": self._totals(prev_rows),
        })
