"""Progress of a won order, from confirmed to delivered. Sales or the Owner moves it; Design moves its own part."""

from django.utils import timezone

from core.services import log_audit

from .models import Lead

WORK_STEPS = ["Order confirmed", "Design", "Production", "Ready", "Dispatched", "Delivered"]


def work_progress(lead) -> dict | None:
    if lead.stage != Lead.STAGE_WON:
        return None
    index = WORK_STEPS.index(lead.work_step) if lead.work_step in WORK_STEPS else 0
    return {
        "step": WORK_STEPS[index],
        "index": index,
        "steps": WORK_STEPS,
        "percent": round((index + 1) / len(WORK_STEPS) * 100),
        "done": index == len(WORK_STEPS) - 1,
        "changed_at": lead.work_step_at,
    }


def set_work_step(lead, step: str, user) -> None:
    if lead.work_step == step:
        return
    before, lead.work_step, lead.work_step_at = lead.work_step, step, timezone.now()
    lead.save(update_fields=["work_step", "work_step_at", "updated_at"])
    log_audit(
        actor=user, module="sales_crm", entity_type="Lead", entity_id=lead.id, entity_label=f"{lead.lead_code} — {lead.title}",
        action="CHANGE_WORK_STEP", previous_state=before, new_state=step, is_demo=False,
    )


def move_forward(lead, step: str, user) -> None:
    """For automatic moves: never takes an order back a step that a person already set."""
    if lead and lead.stage == Lead.STAGE_WON and WORK_STEPS.index(step) > WORK_STEPS.index(lead.work_step):
        set_work_step(lead, step, user)
