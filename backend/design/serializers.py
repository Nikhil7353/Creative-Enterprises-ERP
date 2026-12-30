"""What each screen gets. BOM and material prices are added only for the Owner."""


from core.models import get_effective_today
from sales.models import BOM

from . import services
from .models import DesignFile, DesignJob, DesignRevision


def iso(value):
    return value.isoformat() if value else None


def file_data(f: DesignFile) -> dict:
    return {
        "id": f.id, "name": f.name, "size": f.size, "viewable": f.viewable,
        "uploaded_by": services.display_name(f.uploaded_by), "created_at": iso(f.created_at),
    }


def revision_data(rev: DesignRevision) -> dict:
    return {
        "id": rev.id, "number": rev.number, "label": rev.label, "status": rev.status, "note": rev.note,
        "created_by": services.display_name(rev.created_by), "created_at": iso(rev.created_at), "submitted_at": iso(rev.submitted_at),
        "owner_by": services.display_name(rev.owner_by), "owner_at": iso(rev.owner_at), "owner_note": rev.owner_note,
        "customer_by": services.display_name(rev.customer_by), "customer_at": iso(rev.customer_at), "customer_note": rev.customer_note,
        "files": [file_data(f) for f in rev.files.all()],
    }


def days_left(job):
    if not job.due_date or job.status in DesignJob.DONE:
        return None
    return (job.due_date - get_effective_today()).days


def job_row(job: DesignJob) -> dict:
    revisions = list(job.revisions.all())  # newest first
    return {
        "id": job.id, "job_code": job.job_code, "title": job.title, "customer_name": job.customer_name,
        "quantity": str(job.quantity), "status": job.status, "on_hold": job.on_hold, "priority": job.priority,
        "due_date": iso(job.due_date), "days_left": days_left(job),
        "designer": job.designer_id, "designer_name": services.display_name(job.designer),
        "salesperson": services.display_name(services.salesperson(job)),
        "lead": job.lead_id, "lead_code": job.lead.lead_code if job.lead else "",
        "order_number": job.sales_order.order_number if job.sales_order else "",
        "revision": revisions[0].label if revisions else "", "revision_status": revisions[0].status if revisions else "",
        "created_at": iso(job.created_at), "updated_at": iso(job.updated_at),
    }


def job_detail(job: DesignJob, user) -> dict:
    owner, designer = services.is_owner(user), services.is_designer(user)
    bom = services.latest_bom(job)
    return {
        **job_row(job),
        "dimensions": job.dimensions, "load_capacity": job.load_capacity, "material": job.material, "finish": job.finish,
        "wheel_details": job.wheel_details, "brief": job.brief, "skip_reason": job.skip_reason, "hold_reason": job.hold_reason,
        "started_at": iso(job.started_at), "ready_at": iso(job.ready_at),
        "references": [file_data(f) for f in job.files.all() if f.revision_id is None],
        "revisions": [revision_data(r) for r in job.revisions.all()],
        "bom_summary": {"id": bom.id, "version": bom.version, "status": bom.status} if bom else None,
        "can": {
            "edit_brief": job.status not in DesignJob.DONE,
            "draw": owner or designer,
            "decide": owner,
            "record_customer": owner or not designer,
            "see_bom": owner or designer,
            "assign": owner,
        },
    }


def material_data(item, *, owner: bool) -> dict:
    from . import calc

    shape = services.shape_of(item)
    data = {
        "id": item.id, "code": item.code, "name": item.name, "form": item.form, "form_label": item.get_form_display(),
        "grade": item.grade, "unit_code": item.unit.code,
        **{f: float(getattr(item, f)) for f in (
            "size_a_mm", "size_b_mm", "thickness_mm", "density_kg_m3", "chart_weight", "stock_length_mm", "stock_width_mm",
            "coat_microns", "wastage_percent",
        )},
        "unit_weight": round(calc.unit_weight(shape), 3) if item.form in calc.SHAPED_FORMS else None,
        "problem": calc.shape_problem(shape), "is_active": item.is_active,
    }
    if owner:
        data["standard_cost_inr"] = str(item.standard_cost_inr)
    return data


def bom_data(bom: BOM, *, owner: bool) -> dict:
    job = bom.design_job
    lines = services.lines_of(bom)
    worked = services.calculate(lines, job.quantity, order=job.sales_order, with_cost=owner)
    approved = services.approved_revision(job)
    return {
        "id": bom.id, "bom_code": bom.bom_code, "version": bom.version, "status": bom.status, "notes": bom.notes,
        "job": job.id, "job_code": job.job_code, "title": job.title, "customer_name": job.customer_name, "quantity": str(job.quantity),
        "sent_back_reason": bom.sent_back_reason, "submitted_at": iso(bom.submitted_at),
        "created_by": services.display_name(bom.created_by), "approved_by": services.display_name(bom.approved_by), "approved_at": iso(bom.approved_at),
        "drawing_outdated": bool(approved and bom.drawing_revision and bom.drawing_revision != approved.number),
        "drawing_approved": bool(approved),
        "lines": [
            {
                "material": material_data(ln["item"], owner=owner), "item": ln["item"].id, "wastage_percent": ln["wastage"], "coated": ln["coated"],
                "base_qty": ln["base_qty"], "operation_step": ln["operation_step"], "notes": ln["notes"],
                "pieces": [
                    {"label": label, "length_mm": p.length, "width_mm": p.width, "count": p.count} for p, label in zip(ln["pieces"], ln["labels"])
                ],
            }
            for ln in lines
        ],
        "calculated": worked,
    }


def bom_row(bom: BOM) -> dict:
    job = bom.design_job
    return {
        "id": bom.id, "bom_code": bom.bom_code, "version": bom.version, "status": bom.status, "job": job.id, "job_code": job.job_code,
        "title": job.title, "customer_name": job.customer_name, "quantity": str(job.quantity), "lines": bom.line_count,
        "created_at": iso(bom.created_at), "approved_at": iso(bom.approved_at),
    }


