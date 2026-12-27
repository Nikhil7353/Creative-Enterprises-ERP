"""Follow-up rules: the lead's next follow-up date and the 3-call rule.

3-call rule: when a lead has had CALL_LIMIT completed Call follow-ups since its stage last changed
(or since the salesperson last chose "Keep open"), the salesperson is asked whether to move it to Lost.
Nothing moves on its own.
"""

from django.db.models import Q

from .models import FollowUp, Lead

CALL_LIMIT = 3
CLOSED_STAGES = (Lead.STAGE_WON, Lead.STAGE_LOST)


def progress_mark(lead: Lead):
    marks = [m for m in (lead.stage_changed_at, lead.call_count_reset_at) if m]
    return max(marks) if marks else None


def calls_since_progress(lead: Lead) -> int:
    qs = FollowUp.objects.filter(lead=lead, followup_type=FollowUp.TYPE_CALL, status=FollowUp.STATUS_COMPLETED)
    mark = progress_mark(lead)
    if mark:
        qs = qs.filter(completed_at__gt=mark)
    return qs.count()


def refresh_next_followup(lead: Lead) -> None:
    """The lead's next follow-up = its earliest open follow-up, or none."""
    nxt = (
        FollowUp.objects.filter(lead=lead)
        .filter(Q(status=FollowUp.STATUS_PENDING) | Q(status=FollowUp.STATUS_RESCHEDULED))
        .order_by("due_date", "due_time")
        .values_list("due_date", flat=True)
        .first()
    )
    if lead.next_followup_date != nxt:
        lead.next_followup_date = nxt
        lead.save(update_fields=["next_followup_date", "updated_at"])
