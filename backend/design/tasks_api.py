"""Tasks of the Design department: /api/design/tasks/

The Owner sees every task and gives them out. A designer sees tasks given to them, tasks they made,
and tasks nobody has yet; the tasks a designer makes are their own.
"""

from datetime import date

from django.contrib.auth.models import User
from django.db import transaction
from django.db.models import Q
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import status
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView

from core.models import ROLE_DESIGN, get_effective_today
from core.permissions import require_roles
from core.services import log_audit, notify_user

from .models import DesignTask, DesignTaskComment
from .services import display_name, is_owner, jobs_for

DesignTeam = require_roles(ROLE_DESIGN)

TASK_QUERY = DesignTask.objects.select_related("job", "assignee", "created_by").prefetch_related("comments__author")


def tasks_for(user, qs=None):
    qs = DesignTask.objects.all() if qs is None else qs
    return qs if is_owner(user) else qs.filter(Q(assignee=user) | Q(created_by=user) | Q(assignee__isnull=True))


def task_data(task: DesignTask) -> dict:
    left = (task.due_date - get_effective_today()).days if task.due_date and task.status != DesignTask.STATUS_DONE else None
    return {
        "id": task.id, "task_key": task.task_key, "title": task.title, "description": task.description, "task_type": task.task_type,
        "status": task.status, "priority": task.priority, "due_date": task.due_date.isoformat() if task.due_date else None, "days_left": left,
        "job": task.job_id, "job_code": task.job.job_code if task.job else "", "job_title": task.job.title if task.job else "",
        "customer_name": task.job.customer_name if task.job else "",
        "assignee": task.assignee_id, "assignee_name": display_name(task.assignee),
        "created_by": task.created_by_id, "created_by_name": display_name(task.created_by),
        "checklist": task.checklist, "completed_at": task.completed_at.isoformat() if task.completed_at else None,
        "comments": [
            {"id": c.id, "author_name": display_name(c.author), "body": c.body, "created_at": c.created_at.isoformat()} for c in task.comments.all()
        ],
        "created_at": task.created_at.isoformat(),
    }


def next_task_key() -> str:
    last = max((int(k[3:]) for k in DesignTask.objects.filter(task_key__startswith="DT-").values_list("task_key", flat=True) if k[3:].isdigit()), default=0)
    return f"DT-{last + 1:03d}"


def read_checklist(raw) -> list[dict]:
    if not isinstance(raw, list) or len(raw) > 50:
        raise ValidationError({"checklist": "Send up to 50 steps."})
    steps = []
    for i, step in enumerate(raw):
        words = str(step.get("text") or "").strip()[:200] if isinstance(step, dict) else ""
        if words:
            steps.append({"id": str(step.get("id") or f"s{i}")[:40], "text": words, "done": step.get("done") is True})
    return steps


def apply(task: DesignTask, data, user) -> None:
    """Check and set the fields that were sent."""
    if "title" in data or not task.pk:
        task.title = str(data.get("title") or "").strip()[:220]
        if not task.title:
            raise ValidationError({"title": "Write what needs to be done."})
    if "description" in data:
        task.description = str(data["description"] or "").strip()[:4000]
    for field, choices in (("task_type", DesignTask.TYPE_CHOICES), ("status", DesignTask.STATUS_CHOICES), ("priority", DesignTask.PRIORITY_CHOICES)):
        if field in data:
            if data[field] not in dict(choices):
                raise ValidationError({field: f"Choose one of: {', '.join(dict(choices))}."})
            setattr(task, field, data[field])
    if "due_date" in data:
        try:
            task.due_date = date.fromisoformat(str(data["due_date"])) if data["due_date"] else None
        except ValueError:
            raise ValidationError({"due_date": "Use a valid date."}) from None
    if "checklist" in data:
        task.checklist = read_checklist(data["checklist"])
    if "job" in data and data["job"] != task.job_id:
        task.job = jobs_for(user).filter(pk=data["job"]).first() if isinstance(data["job"], int) else None
        if data["job"] and not task.job:
            raise ValidationError({"job": "Choose a design job from your list."})
    if "assignee" in data and data["assignee"] != task.assignee_id:
        wanted = data["assignee"]
        if not is_owner(user) and wanted != user.id:
            raise PermissionDenied("Only the Owner gives tasks to other people.")
        if not is_owner(user) and task.pk and task.assignee_id:
            raise PermissionDenied("This task belongs to someone else.")
        task.assignee = User.objects.filter(pk=wanted, is_active=True).filter(Q(groups__name=ROLE_DESIGN) | Q(pk=user.id)).first() if isinstance(wanted, int) else None
        if wanted and not task.assignee:
            raise ValidationError({"assignee": "Choose someone from the Design team."})
    if task.status == DesignTask.STATUS_DONE:
        task.completed_at = task.completed_at or timezone.now()
    else:
        task.completed_at = None


def tell(recipient, actor, task, title, message) -> None:
    if recipient and recipient.is_active and recipient.pk != actor.pk:
        notify_user(
            recipient=recipient, title=title, message=message, link_path=f"/design/tasks?task={task.id}", entity_type="DesignTask",
            entity_id=task.id, is_demo=False,
        )


def record(user, task, action, before="", after="") -> None:
    log_audit(
        actor=user, module="design", entity_type="DesignTask", entity_id=task.id, entity_label=f"{task.task_key} — {task.title}", action=action,
        previous_state=before, new_state=after, is_demo=False,
    )


def fresh(task, code=status.HTTP_200_OK) -> Response:
    return Response(task_data(TASK_QUERY.get(pk=task.pk)), status=code)


class TasksView(APIView):
    permission_classes = [DesignTeam]

    def get(self, request):
        qs = tasks_for(request.user, TASK_QUERY)
        if (job := request.query_params.get("job") or "").isdigit():
            qs = qs.filter(job_id=int(job))
        team = User.objects.filter(is_active=True, groups__name=ROLE_DESIGN).order_by("first_name", "username") if is_owner(request.user) else [request.user]
        return Response({"tasks": [task_data(t) for t in qs], "team": [{"id": u.id, "name": display_name(u)} for u in team]})

    @transaction.atomic
    def post(self, request):
        task = DesignTask(created_by=request.user, assignee=None if is_owner(request.user) else request.user)
        data = dict(request.data)
        if not is_owner(request.user):
            data.pop("assignee", None)  # a designer's own task is always theirs
        apply(task, data, request.user)
        task.task_key = next_task_key()
        task.save()
        record(request.user, task, "CREATE_TASK", after=task.status)
        tell(task.assignee, request.user, task, f"New task {task.task_key}", f"{task.title}. From {display_name(request.user)}.")
        return fresh(task, status.HTTP_201_CREATED)


class TaskView(APIView):
    permission_classes = [DesignTeam]

    def _task(self, request, pk) -> DesignTask:
        get_object_or_404(tasks_for(request.user), pk=pk)
        return DesignTask.objects.select_for_update().get(pk=pk)

    @transaction.atomic
    def patch(self, request, pk):
        task = self._task(request, pk)
        before, was_with = task.status, task.assignee_id
        apply(task, request.data, request.user)
        if not task.assignee_id and task.status != DesignTask.STATUS_TODO and not is_owner(request.user):
            task.assignee = request.user  # whoever starts an open task takes it
        task.save()
        if before != task.status:
            record(request.user, task, "MOVE_TASK_STATUS", before, task.status)
            if task.status in (DesignTask.STATUS_IN_REVIEW, DesignTask.STATUS_DONE):
                words = "is ready for you to check" if task.status == DesignTask.STATUS_IN_REVIEW else "is done"
                tell(task.created_by, request.user, task, f"{task.task_key} {words}", f"{task.title}. From {display_name(request.user)}.")
        elif set(request.data) != {"checklist"}:
            record(request.user, task, "UPDATE_TASK", after=task.status)
        if task.assignee_id != was_with:
            tell(task.assignee, request.user, task, f"New task {task.task_key}", f"{task.title}. From {display_name(request.user)}.")
        return fresh(task)

    @transaction.atomic
    def delete(self, request, pk):
        task = self._task(request, pk)
        if not is_owner(request.user) and task.created_by_id != request.user.id:
            raise PermissionDenied("Only the Owner, or the person who made this task, can delete it.")
        record(request.user, task, "DELETE_TASK", before=task.status)
        task.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


class TaskCommentView(APIView):
    permission_classes = [DesignTeam]

    @transaction.atomic
    def post(self, request, pk):
        task = get_object_or_404(tasks_for(request.user), pk=pk)
        body = str(request.data.get("body") or "").strip()[:2000]
        if not body:
            raise ValidationError({"body": "Write a comment first."})
        DesignTaskComment.objects.create(task=task, author=request.user, body=body)
        record(request.user, task, "COMMENT_TASK", after=body)
        for person in {task.assignee, task.created_by} - {None}:
            tell(person, request.user, task, f"Comment on {task.task_key}", f"{display_name(request.user)}: {body}")
        return fresh(task, status.HTTP_201_CREATED)
