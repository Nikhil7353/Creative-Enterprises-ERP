"""Rules of the Design department: who sees a job, how it moves, and how a BOM is worked out."""

from __future__ import annotations

import math
from decimal import ROUND_HALF_UP, Decimal

from django.contrib.auth.models import User
from django.db import transaction
from django.db.models import Count, Q
from django.utils import timezone
from rest_framework.exceptions import ValidationError

from core.models import ROLE_DESIGN, ROLE_OWNER, ROLE_SALES, Notification, get_effective_today
from core.permissions import get_user_roles, get_users_for_role
from core.services import log_audit, notify_role, notify_user
from inventory.models import StockBalance, StockReservation
from masters.models import Item, StoreLocation
from sales.models import BOM, BOMLine, BOMPiece
from sales.scoping import leads_for

from . import calc
from .models import DesignJob, DesignRevision


def display_name(user) -> str:
    return (user.get_full_name() or user.username) if user else ""


def is_owner(user) -> bool:
    return ROLE_OWNER in get_user_roles(user)


def is_designer(user) -> bool:
    return ROLE_DESIGN in get_user_roles(user)


# ---------------------------------------------------------------- who sees what


def jobs_for(user, qs=None):
    """The Owner sees every job, a designer their own and unassigned ones, Sales those of their own leads."""
    from sales.models import Lead

    qs = DesignJob.objects.all() if qs is None else qs
    roles = set(get_user_roles(user))
    if ROLE_OWNER in roles:
        return qs
    visible = Q(pk__in=[])
    if ROLE_DESIGN in roles:
        visible |= Q(designer=user) | Q(designer__isnull=True)
    if ROLE_SALES in roles:
        visible |= Q(lead__in=leads_for(user, Lead.objects.all()))
    return qs.filter(visible)


# ---------------------------------------------------------------- messages


def job_link(job, tab="") -> str:
    return f"/design/jobs/{job.id}" + (f"?tab={tab}" if tab else "")


def _notify(user, job, title, message, *, tab="", severity=Notification.SEVERITY_INFO):
    if user and user.is_active:
        notify_user(
            recipient=user, title=title, message=message, severity=severity, link_path=job_link(job, tab),
            entity_type="DesignJob", entity_id=job.id, is_demo=False,
        )


def notify_designer(job, title, message, **kw):
    if job.designer_id:
        _notify(job.designer, job, title, message, **kw)
    else:
        for user in get_users_for_role(ROLE_DESIGN):
            _notify(user, job, title, message, **kw)


def notify_owner(job, title, message, *, tab=""):
    notify_role(
        role_name=ROLE_OWNER, title=title, message=message, link_path=job_link(job, tab),
        entity_type="DesignJob", entity_id=job.id, is_demo=False,
    )


def salesperson(job):
    lead = job.lead
    return (lead and (lead.assigned_to or lead.created_by)) or job.requested_by


def notify_sales(job, title, message, **kw):
    _notify(salesperson(job), job, title, message, **kw)


def audit(user, job, action, *, before="", after="", reason=""):
    log_audit(
        actor=user, module="design", entity_type="DesignJob", entity_id=job.id, entity_label=f"{job.job_code} — {job.title}",
        action=action, previous_state=before, new_state=after, reason=reason, sales_order_id=job.sales_order_id, is_demo=False,
    )


# ---------------------------------------------------------------- jobs from won leads


def next_job_code() -> str:
    year = get_effective_today().year
    prefix = f"DJ-{year}-"
    numbers = [
        int(tail) for code in DesignJob.objects.filter(job_code__startswith=prefix).values_list("job_code", flat=True)
        if (tail := code[len(prefix):]).isdigit()
    ]
    return f"{prefix}{max(numbers, default=0) + 1:03d}"


def pick_designer():
    """The designer with the fewest open jobs. None when nobody has the Design role yet."""
    return (
        User.objects.filter(is_active=True, groups__name=ROLE_DESIGN)
        .annotate(open_jobs=Count("design_jobs", filter=~Q(design_jobs__status__in=DesignJob.DONE), distinct=True))
        .order_by("open_jobs", "id")
        .first()
    )


def _specs_from_quotation(lead, product, several) -> dict:
    """Size, load and finish already agreed on the quotation. Prices are never copied."""
    quotes = lead.quotations.exclude(status__in=["Draft", "Rejected"]).order_by("-id")
    quote = quotes.filter(product=product).first() if product else None
    if not quote and not several:
        quote = quotes.first()
    if not quote:
        return {}
    return {
        "dimensions": quote.dimensions[:200], "load_capacity": quote.load_capacity[:120],
        "finish": quote.finish[:160], "wheel_details": quote.wheel_details[:200],
    }


def open_jobs_for_lead(lead, user) -> list[DesignJob]:
    """One job for each product on the won lead."""
    lines = [(line.product, line.display_name, line.quantity) for line in lead.product_lines.select_related("product")]
    if not lines:
        lines = [(lead.product, lead.product.name if lead.product else lead.title, lead.quantity)]
    several = len(lines) > 1
    jobs = []
    for product, name, quantity in lines:
        specs = _specs_from_quotation(lead, product, several)
        job = DesignJob.objects.create(
            job_code=next_job_code(), lead=lead, product=product, title=(name or lead.title)[:200],
            customer_name=(lead.company.name if lead.company else lead.company_name or lead.contact_name)[:200],
            quantity=quantity, designer=pick_designer(), requested_by=user, **specs,
        )
        audit(user, job, "CREATE_DESIGN_JOB", after=job.status)
        notify_designer(
            job, f"New design job {job.job_code}",
            f"{job.title} for {job.customer_name or 'a customer'}, quantity {job.quantity:g}. {display_name(user)} marked the order as won.",
        )
        jobs.append(job)
    return jobs


def lead_stage_changed(lead, user, before: str) -> None:
    """Called whenever Sales saves a lead: winning it opens design work, un-winning it stops the work."""
    won = lead.stage == lead.STAGE_WON
    was_won = before == lead.STAGE_WON
    if won == was_won:
        return
    with transaction.atomic():
        jobs = list(lead.design_jobs.select_for_update())
        if won and not jobs:
            open_jobs_for_lead(lead, user)
        for job in jobs:
            if won and job.on_hold:
                set_hold(job, user, False)
            elif not won and not job.on_hold:
                set_hold(job, user, True, f"{display_name(user)} moved the lead from Won to {lead.stage}.")


def set_hold(job, user, hold: bool, reason: str = "") -> None:
    job.on_hold, job.hold_reason = hold, reason[:255]
    job.save(update_fields=["on_hold", "hold_reason", "updated_at"])
    audit(user, job, "HOLD_DESIGN_JOB" if hold else "RESUME_DESIGN_JOB", reason=reason)
    notify_designer(
        job, f"{job.job_code} is on hold" if hold else f"{job.job_code} is back on",
        f"Stop work on {job.title}. {reason}" if hold else f"The order for {job.title} was won again. You can carry on.",
        severity=Notification.SEVERITY_WARNING if hold else Notification.SEVERITY_INFO,
    )


def link_order(order) -> None:
    """A quotation became a sales order: tie it to its design job, and that job's BOMs to the order."""
    lead = order.source_quotation.lead if order.source_quotation_id else None
    if not lead:
        return
    jobs = list(lead.design_jobs.filter(sales_order__isnull=True))
    matches = [j for j in jobs if order.product_id and j.product_id == order.product_id]
    job = matches[0] if matches else (jobs[0] if len(jobs) == 1 and lead.design_jobs.count() == 1 else None)
    if not job:
        return
    job.sales_order = order
    job.quantity = order.quantity
    job.save(update_fields=["sales_order", "quantity", "updated_at"])
    job.boms.update(sales_order=order)


def order_block(order) -> str:
    """Why Production can't start this order yet, or ''."""
    job = DesignJob.objects.filter(sales_order=order).first()
    if job and job.on_hold:
        return f"Design job {job.job_code} is on hold."
    if job and job.status not in DesignJob.DONE:
        return f"Design job {job.job_code} is not finished yet ({job.status}). Its drawing and BOM must be approved first."
    return ""


# ---------------------------------------------------------------- status


def latest_revision(job) -> DesignRevision | None:
    return job.revisions.order_by("-number").first()


def approved_revision(job) -> DesignRevision | None:
    """The drawing to build from: only when the newest version is the approved one."""
    rev = latest_revision(job)
    return rev if rev and rev.status == DesignRevision.STATUS_APPROVED else None


def latest_bom(job) -> BOM | None:
    return job.boms.order_by("-version").first()


def work_out_status(job) -> str:
    if job.skipped:
        return DesignJob.STATUS_NOT_NEEDED
    rev = latest_revision(job)
    if not rev:
        return DesignJob.STATUS_IN_PROGRESS if job.started_at else DesignJob.STATUS_NEW
    by_drawing = {
        DesignRevision.STATUS_DRAFT: DesignJob.STATUS_IN_PROGRESS,
        DesignRevision.STATUS_WITH_OWNER: DesignJob.STATUS_WITH_OWNER,
        DesignRevision.STATUS_SENT_BACK: DesignJob.STATUS_CHANGES,
        DesignRevision.STATUS_WITH_CUSTOMER: DesignJob.STATUS_WITH_CUSTOMER,
        DesignRevision.STATUS_CUSTOMER_CHANGES: DesignJob.STATUS_CHANGES,
    }
    if rev.status in by_drawing:
        return by_drawing[rev.status]
    bom = latest_bom(job)
    if bom and bom.status == BOM.STATUS_WITH_OWNER:
        return DesignJob.STATUS_BOM_WITH_OWNER
    if bom and bom.status == BOM.STATUS_APPROVED and bom.drawing_revision == rev.number:
        return DesignJob.STATUS_READY
    return DesignJob.STATUS_MAKE_BOM


def refresh_status(job) -> DesignJob:
    status = work_out_status(job)
    if status != job.status:
        job.status = status
        job.ready_at = timezone.now() if status in DesignJob.DONE else None
        job.save(update_fields=["status", "ready_at", "updated_at"])
        move_order_progress(job)
    return job


def move_order_progress(job) -> None:
    """The progress bar on the won lead follows the design: Design once work starts, Production when every job is done."""
    from sales.work_progress import move_forward

    lead = job.lead
    if not lead or job.status == DesignJob.STATUS_NEW:
        return
    waiting = lead.design_jobs.exclude(status__in=DesignJob.DONE).exists()
    move_forward(lead, "Design" if waiting else "Production", None)


def check_open(job) -> None:
    if job.on_hold:
        raise ValidationError({"detail": f"{job.job_code} is on hold. {job.hold_reason}".strip()})
    if job.skipped:
        raise ValidationError({"detail": f"{job.job_code} is marked as not needing a design. Reopen it first."})


def begin_work(job, user) -> None:
    """First thing a designer does on a job makes it theirs."""
    fields = []
    if not job.started_at:
        job.started_at = timezone.now()
        fields.append("started_at")
    if not job.designer_id and is_designer(user):
        job.designer = user
        fields.append("designer")
    if fields:
        job.save(update_fields=[*fields, "updated_at"])


# ---------------------------------------------------------------- waiting for the Owner


def waiting_for_owner() -> list[dict]:
    now = timezone.now()
    rows = []

    def row(kind, obj, job, reference, by, since):
        return {
            "kind": kind, "id": obj.id, "job_id": job.id, "job_code": job.job_code, "reference": reference, "title": job.title,
            "customer_name": job.customer_name, "requested_by": by, "requested_at": since.isoformat(),
            "waiting_hours": round((now - since).total_seconds() / 3600, 1),
        }

    revisions = DesignRevision.objects.filter(status=DesignRevision.STATUS_WITH_OWNER, job__on_hold=False).select_related("job", "created_by")
    for rev in revisions:
        rows.append(row("drawing", rev, rev.job, rev.label, display_name(rev.created_by), rev.submitted_at or rev.created_at))
    boms = BOM.objects.filter(status=BOM.STATUS_WITH_OWNER, design_job__on_hold=False).select_related("design_job", "created_by")
    for bom in boms:
        rows.append(row("bom", bom, bom.design_job, f"{bom.bom_code} v{bom.version}", display_name(bom.created_by), bom.submitted_at or bom.created_at))
    return sorted(rows, key=lambda r: r["requested_at"])


def waiting_count() -> int:
    return (
        DesignRevision.objects.filter(status=DesignRevision.STATUS_WITH_OWNER, job__on_hold=False).count()
        + BOM.objects.filter(status=BOM.STATUS_WITH_OWNER, design_job__on_hold=False).count()
    )


# ---------------------------------------------------------------- BOM arithmetic


def shape_of(item: Item) -> calc.Shape:
    return calc.Shape(
        form=item.form, a=float(item.size_a_mm), b=float(item.size_b_mm), t=float(item.thickness_mm), density=float(item.density_kg_m3),
        unit_weight=float(item.chart_weight), stock_length=float(item.stock_length_mm), stock_width=float(item.stock_width_mm),
        microns=float(item.coat_microns),
    )


def _q(value, places="0.001") -> Decimal:
    return Decimal(repr(float(value))).quantize(Decimal(places), rounding=ROUND_HALF_UP)


def free_stock(item_ids, order=None) -> dict[int, Decimal]:
    """Stock in the raw-material stores that no other order has reserved."""
    free: dict[int, Decimal] = {}
    balances = StockBalance.objects.filter(item_id__in=item_ids, store_location__location_type=StoreLocation.TYPE_STORES)
    for balance in balances:
        free[balance.item_id] = free.get(balance.item_id, Decimal("0")) + balance.quantity_on_hand
    held = StockReservation.objects.filter(
        item_id__in=item_ids, status=StockReservation.STATUS_ACTIVE, store_location__location_type=StoreLocation.TYPE_STORES
    )
    if order:
        held = held.exclude(sales_order=order)
    for reservation in held:
        free[reservation.item_id] = free.get(reservation.item_id, Decimal("0")) - reservation.remaining_reserved_qty
    return {pk: max(qty, Decimal("0")) for pk, qty in free.items()}


def calculate(lines: list[dict], quantity, *, order=None, with_cost=False) -> dict:
    """Work out a whole BOM.

    `lines`: [{"item": Item, "wastage": float, "coated": bool, "base_qty": float, "pieces": [calc.Piece]}].
    base_qty is typed only for counted items; everything else comes from the pieces, and powder from the
    painted area of the coated lines.
    """
    quantity = float(quantity)
    sets = max(1, math.ceil(quantity - 1e-9))
    area = sum(calc.painted_area(shape_of(ln["item"]), ln["pieces"]) for ln in lines if ln["coated"])
    stock = free_stock([ln["item"].id for ln in lines], order)
    out, weight, cost, no_price = [], 0.0, Decimal("0"), []

    for ln in lines:
        item, pieces, waste = ln["item"], ln["pieces"], ln["wastage"]
        shape = shape_of(item)
        problem = calc.shape_problem(shape)
        shaped = item.form in calc.SHAPED_FORMS
        if problem:
            problem = f"{problem} Open the material to fix it."
            base = 0.0
        elif shaped:
            base = calc.net_weight(shape, pieces)
            weight += base
            problem = "" if pieces else "Add the cut sizes."
        elif item.form == calc.POWDER:
            base = calc.powder_kg(shape, area, 0)
            problem = "" if area else "Nothing on this BOM is marked for coating yet."
        else:
            base = ln["base_qty"]
            problem = "" if base > 0 else "Enter the quantity."

        if item.form == calc.POWDER:
            per_unit = _q(calc.powder_kg(shape, area, waste)) if not problem else Decimal("0")
        else:
            per_unit = _q(base * (1 + waste / 100))
        order_qty = _q(float(per_unit) * quantity)

        whole, whole_kg, whole_label = 0, 0.0, ""
        if shaped and pieces and not problem and shape.stock_length:
            if item.form in calc.LENGTH_FORMS:
                plan = calc.bars_needed(pieces, sets, shape.stock_length)
                whole_label = f"{'pipe' if 'pipe' in item.form else 'length'} of {shape.stock_length / 1000:g} m"
            else:
                plan = calc.sheets_needed(pieces, sets, shape.stock_length, shape.stock_width)
                whole_label = f"sheet of {shape.stock_length:g} × {shape.stock_width:g} mm"
            whole, problem = plan.count, plan.problem
            whole_kg = calc.stock_weight(shape)
            if whole and whole_kg:
                # Wastage can push the need past what the cutting plan alone uses.
                whole = max(whole, math.ceil(round(float(order_qty) / whole_kg, 4)))
        if item.form == calc.COUNT and item.unit.decimal_places == 0:
            order_qty = Decimal(math.ceil(order_qty))

        in_stock = stock.get(item.id, Decimal("0"))
        need = _q(whole * whole_kg) if whole and whole_kg else order_qty
        short = max(need - in_stock, Decimal("0"))
        row = {
            "item": item.id, "problem": problem, "unit_weight": round(calc.unit_weight(shape), 3) if shaped else None,
            "base_qty": str(_q(base)), "qty_per_unit": str(per_unit), "order_qty": str(order_qty),
            "whole_count": whole, "whole_label": whole_label, "need_qty": str(need), "in_stock": str(in_stock), "short_qty": str(short),
            "short_whole": math.ceil(round(float(short) / whole_kg, 4)) if whole and whole_kg else 0,
            "area_m2": round(calc.painted_area(shape, pieces), 3) if ln["coated"] else 0,
        }
        if with_cost:
            row["unit_cost"] = str(item.standard_cost_inr)
            row["cost"] = str((per_unit * item.standard_cost_inr).quantize(Decimal("0.01")))
            cost += per_unit * item.standard_cost_inr
            if not item.standard_cost_inr:
                no_price.append(item.name)
        out.append(row)

    totals = {
        "weight_kg": round(weight, 2), "order_weight_kg": round(weight * quantity, 2),
        "area_m2": round(area, 3), "order_area_m2": round(area * quantity, 2),
        "short_items": sum(1 for r in out if Decimal(r["short_qty"]) > 0), "problems": sum(1 for r in out if r["problem"]),
    }
    if with_cost:
        totals.update(cost=str(cost.quantize(Decimal("0.01"))), order_cost=str((cost * Decimal(str(quantity))).quantize(Decimal("0.01"))), no_price=no_price)
    return {"lines": out, "totals": totals}


def lines_of(bom: BOM) -> list[dict]:
    """A saved BOM in the form `calculate` takes."""
    return [
        {
            "item": line.item, "wastage": float(line.wastage_percent), "coated": line.coated, "base_qty": float(line.base_qty),
            "operation_step": line.operation_step, "notes": line.notes,
            "pieces": [calc.Piece(float(p.length_mm), float(p.width_mm), p.count) for p in line.pieces.all()],
            "labels": [p.label for p in line.pieces.all()],
        }
        for line in bom.lines.select_related("item__unit").prefetch_related("pieces")
    ]


def write_lines(bom: BOM, lines: list[dict]) -> None:
    """Replace the BOM's lines and store the worked-out quantities Production and Stores read."""
    result = calculate(lines, bom.design_job.quantity)
    bom.lines.all().delete()
    for ln, worked in zip(lines, result["lines"]):
        line = BOMLine.objects.create(
            bom=bom, item=ln["item"], unit=ln["item"].unit, qty_per_unit=Decimal(worked["qty_per_unit"]),
            base_qty=Decimal(worked["base_qty"]), wastage_percent=_q(ln["wastage"], "0.01"), coated=ln["coated"],
            operation_step=ln["operation_step"], notes=ln["notes"], is_demo=False,
        )
        BOMPiece.objects.bulk_create([
            BOMPiece(line=line, label=label, length_mm=_q(p.length, "0.01"), width_mm=_q(p.width, "0.01"), count=p.count)
            for p, label in zip(ln["pieces"], ln["labels"])
        ])


def new_bom(job, user, source: BOM | None = None) -> BOM:
    """Next version for a job: empty, or a copy of `source` with its sizes."""
    last = latest_bom(job)
    bom = BOM.objects.create(
        bom_code=f"BOM-{job.job_code}", version=(last.version if last else 0) + 1, design_job=job, sales_order=job.sales_order,
        title=job.title, notes=source.notes if source else "", created_by=user, is_demo=False,
    )
    if source:
        write_lines(bom, lines_of(source))
    return bom
