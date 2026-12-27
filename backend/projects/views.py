from datetime import date

from django.db import transaction
from django.utils import timezone
from rest_framework import status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response

from core.models import Notification, ROLE_OWNER, ROLE_PRODUCTION, ROLE_SALES, get_effective_today
from core.permissions import RoleRequiredPermission, user_has_any_role
from core.services import log_audit, notify_user
from .models import (
    DeadlineRescheduleLog,
    DeliveryDateChangeRequest,
    Milestone,
    Project,
    ProjectNote,
    Requirement,
    RequirementRevision,
    Task,
)
from .serializers import (
    DeliveryDateChangeRequestSerializer,
    MilestoneSerializer,
    ProjectDetailSerializer,
    ProjectListSerializer,
    ProjectNoteSerializer,
    RequirementRevisionSerializer,
    RequirementSerializer,
    TaskSerializer,
)
from .services import supersede_reminders


def _next_project_code() -> str:
    year = get_effective_today().year
    prefix = f"PRJ-{year}-"
    existing = Project.objects.filter(project_code__startswith=prefix).count()
    idx = existing + 1
    while Project.objects.filter(project_code=f"{prefix}{idx:03d}").exists():
        idx += 1
    return f"{prefix}{idx:03d}"


class ProjectViewSet(viewsets.ModelViewSet):
    queryset = Project.objects.select_related("customer", "owner").prefetch_related(
        "milestones__owner", "milestones__depends_on", "requirements__unit", "requirements__assignee"
    ).all()
    permission_classes = [RoleRequiredPermission]
    allowed_roles = [ROLE_OWNER, ROLE_SALES]
    action_roles = {
        "add_note": [ROLE_OWNER, ROLE_SALES, ROLE_PRODUCTION],
        "request_delivery_change": [ROLE_OWNER, ROLE_SALES],
        "approve_delivery_change": [ROLE_OWNER],
    }
    filterset_fields = ["status", "customer", "owner"]
    search_fields = ["project_code", "title", "customer__name", "latest_update", "next_action"]

    def get_serializer_class(self):
        if self.action == "retrieve":
            return ProjectDetailSerializer
        return ProjectListSerializer

    def perform_create(self, serializer):
        with transaction.atomic():
            project = serializer.save(project_code=_next_project_code(), is_demo=False)
            log_audit(
                actor=self.request.user,
                module="projects",
                entity_type="Project",
                entity_id=project.id,
                entity_label=project.project_code,
                action="CREATE_PROJECT",
                new_state=project.status,
                project_id=project.id,
                details={"title": project.title, "customer": project.customer.name},
            )
            notify_user(
                recipient=project.owner,
                title=f"Assigned Project Owner: {project.project_code}",
                message=f"You were assigned owner for {project.title} ({project.customer.name}).",
                severity=Notification.SEVERITY_INFO,
                link_path=f"/projects/{project.id}",
                entity_type="Project",
                entity_id=project.id,
            )

    def perform_update(self, serializer):
        with transaction.atomic():
            old_owner_id = serializer.instance.owner_id
            old_owner_name = serializer.instance.owner.username
            project = serializer.save()
            if project.owner_id != old_owner_id:
                log_audit(
                    actor=self.request.user,
                    module="projects",
                    entity_type="Project",
                    entity_id=project.id,
                    entity_label=project.project_code,
                    action="REASSIGN_PROJECT_OWNER",
                    previous_state=old_owner_name,
                    new_state=project.owner.username,
                    project_id=project.id,
                )
                notify_user(
                    recipient=project.owner,
                    title=f"Assigned Project Owner: {project.project_code}",
                    message=f"You were assigned owner for {project.title} ({project.customer.name}).",
                    severity=Notification.SEVERITY_INFO,
                    link_path=f"/projects/{project.id}",
                    entity_type="Project",
                    entity_id=project.id,
                )

    @action(detail=True, methods=["post"])
    def update_status(self, request, pk=None):
        project = self.get_object()
        new_status = request.data.get("status")
        reason = (request.data.get("reason") or "").strip()
        next_action = request.data.get("next_action")
        valid_statuses = {c[0] for c in Project.STATUS_CHOICES}
        if new_status not in valid_statuses:
            raise ValidationError({"status": "Invalid project status."})
        old_status = project.status
        with transaction.atomic():
            project.status = new_status
            if next_action is not None:
                project.next_action = next_action
            project.latest_update = reason or f"Status moved to {new_status}"
            project.save()
            if new_status in (Project.STATUS_COMPLETED, Project.STATUS_CANCELLED):
                supersede_reminders("ProjectDelivery", project.id)
            log_audit(
                actor=request.user,
                module="projects",
                entity_type="Project",
                entity_id=project.id,
                entity_label=project.project_code,
                action="PROJECT_STATUS_CHANGE",
                previous_state=old_status,
                new_state=new_status,
                reason=reason,
                project_id=project.id,
            )
        return Response(ProjectDetailSerializer(project).data)

    @action(detail=True, methods=["post"])
    def add_note(self, request, pk=None):
        project = self.get_object()
        note_text = (request.data.get("note") or "").strip()
        if not note_text:
            raise ValidationError({"note": "Progress note cannot be empty."})
        with transaction.atomic():
            note = ProjectNote.objects.create(project=project, author=request.user, note=note_text)
            project.latest_update = note_text[:255]
            if request.data.get("next_action"):
                project.next_action = request.data["next_action"][:255]
            project.save()
            log_audit(
                actor=request.user,
                module="projects",
                entity_type="ProjectNote",
                entity_id=note.id,
                entity_label=project.project_code,
                action="ADD_PROJECT_NOTE",
                new_state=note_text[:100],
                project_id=project.id,
            )
        return Response(ProjectNoteSerializer(note).data, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=["post"])
    def request_delivery_change(self, request, pk=None):
        project = self.get_object()
        raw_date = request.data.get("new_date")
        reason = (request.data.get("reason") or "").strip()
        if not raw_date or not reason:
            raise ValidationError({"detail": "Both new_date and reason are required for delivery date changes."})
        try:
            new_date = date.fromisoformat(raw_date)
        except ValueError as exc:
            raise ValidationError({"new_date": "Invalid ISO date format (YYYY-MM-DD)."}) from exc

        req_obj = DeliveryDateChangeRequest.objects.create(
            project=project,
            old_date=project.committed_delivery_date,
            requested_new_date=new_date,
            reason=reason,
            requested_by=request.user,
        )
        log_audit(
            actor=request.user,
            module="projects",
            entity_type="DeliveryDateChangeRequest",
            entity_id=req_obj.id,
            entity_label=project.project_code,
            action="REQUEST_DELIVERY_DATE_CHANGE",
            previous_state=str(project.committed_delivery_date or ""),
            new_state=new_date.isoformat(),
            reason=reason,
            project_id=project.id,
        )
        notify_user(
            recipient=project.owner,
            title=f"Delivery Date Change Approval Needed: {project.project_code}",
            message=f"Requested date {new_date} (reason: {reason}).",
            severity=Notification.SEVERITY_WARNING,
            link_path=f"/projects/{project.id}",
            entity_type="DeliveryDateChangeRequest",
            entity_id=req_obj.id,
        )
        return Response(DeliveryDateChangeRequestSerializer(req_obj).data, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=["post"])
    def approve_delivery_change(self, request, pk=None):
        if not user_has_any_role(request.user, [ROLE_OWNER]):
            raise PermissionDenied("Only Owner can approve committed delivery date changes.")
        project = self.get_object()
        req_id = request.data.get("request_id")
        decision = request.data.get("decision", "Approved")
        req_obj = DeliveryDateChangeRequest.objects.filter(id=req_id, project=project).first()
        if not req_obj:
            raise ValidationError({"request_id": "Delivery date change request not found."})
        if req_obj.status != DeliveryDateChangeRequest.STATUS_PENDING:
            raise ValidationError({"detail": "This delivery date request was already processed."})

        with transaction.atomic():
            if decision == "Rejected":
                req_obj.status = DeliveryDateChangeRequest.STATUS_REJECTED
                req_obj.reviewed_by = request.user
                req_obj.reviewed_at = timezone.now()
                req_obj.save()
                log_audit(
                    actor=request.user,
                    module="projects",
                    entity_type="DeliveryDateChangeRequest",
                    entity_id=req_obj.id,
                    entity_label=project.project_code,
                    action="REJECT_DELIVERY_DATE_CHANGE",
                    previous_state=DeliveryDateChangeRequest.STATUS_PENDING,
                    new_state=DeliveryDateChangeRequest.STATUS_REJECTED,
                    reason=req_obj.reason,
                    project_id=project.id,
                )
            else:
                old_date = project.committed_delivery_date
                project.committed_delivery_date = req_obj.requested_new_date
                project.latest_update = f"Committed delivery rescheduled to {req_obj.requested_new_date}"
                project.save()
                req_obj.status = DeliveryDateChangeRequest.STATUS_APPROVED
                req_obj.reviewed_by = request.user
                req_obj.reviewed_at = timezone.now()
                req_obj.save()
                if old_date:
                    supersede_reminders("ProjectDelivery", project.id, old_due_date=old_date)
                DeadlineRescheduleLog.objects.create(
                    entity_type=DeadlineRescheduleLog.ENTITY_PROJECT_DELIVERY,
                    entity_id=project.id,
                    project=project,
                    old_date=old_date,
                    new_date=req_obj.requested_new_date,
                    reason=req_obj.reason,
                    editor=req_obj.requested_by or request.user,
                    approved_by=request.user,
                )
                log_audit(
                    actor=request.user,
                    module="projects",
                    entity_type="Project",
                    entity_id=project.id,
                    entity_label=project.project_code,
                    action="APPROVE_DELIVERY_DATE_CHANGE",
                    previous_state=str(old_date or ""),
                    new_state=req_obj.requested_new_date.isoformat(),
                    reason=req_obj.reason,
                    project_id=project.id,
                )
        return Response(ProjectDetailSerializer(project).data)


class RequirementViewSet(viewsets.ModelViewSet):
    queryset = Requirement.objects.select_related("project", "unit", "product", "assignee", "reviewer").prefetch_related("revisions").all()
    serializer_class = RequirementSerializer
    permission_classes = [RoleRequiredPermission]
    allowed_roles = [ROLE_OWNER, ROLE_SALES]
    filterset_fields = ["project", "status", "priority"]

    def perform_create(self, serializer):
        project = serializer.validated_data["project"]
        count = Requirement.objects.filter(project=project).count() + 1
        req_code = f"REQ-{count:03d}"
        while Requirement.objects.filter(project=project, req_code=req_code).exists():
            count += 1
            req_code = f"REQ-{count:03d}"
        with transaction.atomic():
            req = serializer.save(req_code=req_code)
            if project.status == Project.STATUS_NEW:
                project.status = Project.STATUS_IN_REVIEW
            project.latest_update = f"Requirement {req.req_code} captured ({req.quantity} {req.unit.code})"
            project.next_action = f"Review and approve {req.req_code}"
            project.save()
            log_audit(
                actor=self.request.user,
                module="projects",
                entity_type="Requirement",
                entity_id=req.id,
                entity_label=f"{project.project_code}/{req.req_code}",
                action="CREATE_REQUIREMENT",
                new_state=req.status,
                project_id=project.id,
            )
            notify_user(
                recipient=project.owner,
                title=f"New Requirement Arrived: {project.project_code} / {req.req_code}",
                message=f"{req.title} ({req.quantity} {req.unit.code}) added for review.",
                severity=Notification.SEVERITY_INFO,
                link_path=f"/projects/{project.id}",
                entity_type="Requirement",
                entity_id=req.id,
            )

    @action(detail=True, methods=["post"])
    def submit_for_review(self, request, pk=None):
        req = self.get_object()
        if req.status != Requirement.STATUS_NEW:
            raise ValidationError({"detail": f"Cannot submit requirement in {req.status} state."})
        with transaction.atomic():
            old_state = req.status
            req.status = Requirement.STATUS_IN_REVIEW
            req.save()
            req.project.status = Project.STATUS_IN_REVIEW
            req.project.latest_update = f"{req.req_code} submitted for scope review"
            req.project.next_action = f"Approve {req.req_code} scope"
            req.project.save()
            log_audit(
                actor=request.user,
                module="projects",
                entity_type="Requirement",
                entity_id=req.id,
                entity_label=f"{req.project.project_code}/{req.req_code}",
                action="SUBMIT_REQUIREMENT_REVIEW",
                previous_state=old_state,
                new_state=req.status,
                project_id=req.project_id,
            )
            reviewer = req.reviewer or req.project.owner
            notify_user(
                recipient=reviewer,
                title=f"Approval Due: {req.project.project_code} / {req.req_code}",
                message=f"Requirement '{req.title}' is ready for scope approval.",
                severity=Notification.SEVERITY_WARNING,
                link_path=f"/projects/{req.project_id}",
                entity_type="Requirement",
                entity_id=req.id,
            )
        return Response(RequirementSerializer(req).data)

    @action(detail=True, methods=["post"])
    def approve(self, request, pk=None):
        req = self.get_object()
        if req.status == Requirement.STATUS_APPROVED:
            raise ValidationError({"detail": "Requirement is already approved."})
        is_owner_or_reviewer = user_has_any_role(request.user, [ROLE_OWNER]) or (req.reviewer_id == request.user.id)
        if not is_owner_or_reviewer:
            raise PermissionDenied("Only the Owner or assigned Reviewer can approve requirements.")

        with transaction.atomic():
            old_state = req.status
            req.status = Requirement.STATUS_APPROVED
            req.baseline_version = max(1, req.baseline_version + 1)
            req.signed_off_baseline = req.build_baseline_snapshot()
            req.approved_by = request.user
            req.approved_at = timezone.now()
            req.save()
            supersede_reminders("Requirement", req.id)
            if req.project.status in (Project.STATUS_NEW, Project.STATUS_IN_REVIEW):
                req.project.status = Project.STATUS_ACTIVE
            req.project.latest_update = f"{req.req_code} approved (Baseline v{req.baseline_version})"
            req.project.next_action = "Prepare quotation and convert to sales order"
            req.project.save()
            log_audit(
                actor=request.user,
                module="projects",
                entity_type="Requirement",
                entity_id=req.id,
                entity_label=f"{req.project.project_code}/{req.req_code}",
                action="APPROVE_REQUIREMENT",
                previous_state=old_state,
                new_state=req.status,
                project_id=req.project_id,
                details={"baseline_version": req.baseline_version},
            )
        return Response(RequirementSerializer(req).data)

    @action(detail=True, methods=["post"])
    def log_revision(self, request, pk=None):
        req = self.get_object()
        if req.status != Requirement.STATUS_APPROVED:
            raise ValidationError({"detail": "Revisions are logged after a requirement has an approved baseline."})
        summary = (request.data.get("summary") or "").strip()
        if not summary:
            raise ValidationError({"summary": "Revision summary is required."})
        rev_num = (req.revisions.first().revision_number + 1) if req.revisions.exists() else 1
        with transaction.atomic():
            rev = RequirementRevision.objects.create(
                requirement=req,
                revision_number=rev_num,
                summary=summary,
                changes_json=request.data.get("changes_json") or {},
                cost_impact_inr=request.data.get("cost_impact_inr") or "0.00",
                schedule_impact_days=int(request.data.get("schedule_impact_days") or 0),
                requested_by=request.user,
            )
            log_audit(
                actor=request.user,
                module="projects",
                entity_type="RequirementRevision",
                entity_id=rev.id,
                entity_label=f"{req.project.project_code}/{req.req_code}-R{rev_num}",
                action="CREATE_REQUIREMENT_REVISION",
                new_state=rev.status,
                reason=summary,
                project_id=req.project_id,
            )
            notify_user(
                recipient=req.project.owner,
                title=f"Scope Revision Approval Due: {req.req_code} Rev {rev_num}",
                message=f"{summary} (Cost impact: INR {rev.cost_impact_inr}, Schedule: {rev.schedule_impact_days}d).",
                severity=Notification.SEVERITY_WARNING,
                link_path=f"/projects/{req.project_id}",
                entity_type="RequirementRevision",
                entity_id=rev.id,
            )
        return Response(RequirementRevisionSerializer(rev).data, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=["post"])
    def approve_revision(self, request, pk=None):
        if not user_has_any_role(request.user, [ROLE_OWNER]):
            raise PermissionDenied("Only Owner can approve requirement scope revisions.")
        req = self.get_object()
        rev_id = request.data.get("revision_id")
        rev = RequirementRevision.objects.filter(id=rev_id, requirement=req).first()
        if not rev:
            raise ValidationError({"revision_id": "Revision not found."})
        if rev.status != RequirementRevision.STATUS_PENDING:
            raise ValidationError({"detail": "Revision already processed."})
        with transaction.atomic():
            changes = rev.changes_json or {}
            for field in ("scope", "dimensions", "load_capacity", "finish", "material", "wheel_details", "site_details", "quantity"):
                if field in changes and changes[field] not in (None, ""):
                    setattr(req, field, changes[field])
            req.baseline_version += 1
            req.signed_off_baseline = req.build_baseline_snapshot()
            req.save()
            rev.status = RequirementRevision.STATUS_APPROVED
            rev.approved_by = request.user
            rev.approved_at = timezone.now()
            rev.save()
            log_audit(
                actor=request.user,
                module="projects",
                entity_type="RequirementRevision",
                entity_id=rev.id,
                entity_label=f"{req.project.project_code}/{req.req_code}-R{rev.revision_number}",
                action="APPROVE_REQUIREMENT_REVISION",
                previous_state=RequirementRevision.STATUS_PENDING,
                new_state=RequirementRevision.STATUS_APPROVED,
                reason=rev.summary,
                project_id=req.project_id,
            )
        return Response(RequirementSerializer(req).data)

    @action(detail=True, methods=["post"])
    def reschedule(self, request, pk=None):
        req = self.get_object()
        raw_date = request.data.get("new_date")
        reason = (request.data.get("reason") or "").strip()
        if not raw_date or not reason:
            raise ValidationError({"detail": "new_date and reason are required."})
        new_date = date.fromisoformat(raw_date)
        with transaction.atomic():
            old_date = req.due_date
            req.due_date = new_date
            req.save()
            if old_date:
                supersede_reminders("Requirement", req.id, old_due_date=old_date)
            DeadlineRescheduleLog.objects.create(
                entity_type=DeadlineRescheduleLog.ENTITY_REQUIREMENT,
                entity_id=req.id,
                project=req.project,
                old_date=old_date,
                new_date=new_date,
                reason=reason,
                editor=request.user,
            )
            log_audit(
                actor=request.user,
                module="projects",
                entity_type="Requirement",
                entity_id=req.id,
                entity_label=f"{req.project.project_code}/{req.req_code}",
                action="RESCHEDULE_REQUIREMENT",
                previous_state=str(old_date or ""),
                new_state=new_date.isoformat(),
                reason=reason,
                project_id=req.project_id,
            )
        return Response(RequirementSerializer(req).data)


class MilestoneViewSet(viewsets.ModelViewSet):
    queryset = Milestone.objects.select_related("project", "owner").prefetch_related("depends_on").all()
    serializer_class = MilestoneSerializer
    permission_classes = [RoleRequiredPermission]
    allowed_roles = [ROLE_OWNER, ROLE_SALES, ROLE_PRODUCTION]
    filterset_fields = ["project", "status", "is_blocked", "owner"]

    def perform_create(self, serializer):
        with transaction.atomic():
            m = serializer.save()
            log_audit(
                actor=self.request.user,
                module="projects",
                entity_type="Milestone",
                entity_id=m.id,
                entity_label=f"{m.project.project_code}: {m.title}",
                action="CREATE_MILESTONE",
                new_state=m.status,
                project_id=m.project_id,
            )

    @action(detail=True, methods=["post"])
    def complete(self, request, pk=None):
        m = self.get_object()
        if m.is_blocked:
            raise ValidationError({"detail": "Resolve the milestone blocker before marking it complete."})
        if m.status == Milestone.STATUS_COMPLETED:
            raise ValidationError({"detail": "Milestone is already completed."})
        with transaction.atomic():
            old_status = m.status
            m.status = Milestone.STATUS_COMPLETED
            m.completed_at = timezone.now()
            m.next_action = "Completed"
            m.save()
            supersede_reminders("Milestone", m.id)
            m.project.latest_update = f"Milestone '{m.title}' completed"
            if not m.project.milestones.filter(is_blocked=True).exclude(status="Cancelled").exists() and m.project.status == Project.STATUS_BLOCKED:
                m.project.status = Project.STATUS_ACTIVE
            m.project.save()
            log_audit(
                actor=request.user,
                module="projects",
                entity_type="Milestone",
                entity_id=m.id,
                entity_label=f"{m.project.project_code}: {m.title}",
                action="COMPLETE_MILESTONE",
                previous_state=old_status,
                new_state=Milestone.STATUS_COMPLETED,
                project_id=m.project_id,
            )
        return Response(MilestoneSerializer(m).data)

    @action(detail=True, methods=["post"])
    def toggle_block(self, request, pk=None):
        m = self.get_object()
        blocked = bool(request.data.get("is_blocked"))
        reason = (request.data.get("blocker_reason") or "").strip()
        next_action = (request.data.get("next_action") or "").strip()
        if blocked and not reason:
            raise ValidationError({"blocker_reason": "Provide a blocker reason when blocking a milestone."})
        with transaction.atomic():
            prev = "Blocked" if m.is_blocked else "Unblocked"
            m.is_blocked = blocked
            m.blocker_reason = reason if blocked else ""
            if next_action:
                m.next_action = next_action
            elif not blocked and m.status == Milestone.STATUS_PENDING:
                m.status = Milestone.STATUS_IN_PROGRESS
            m.save()
            if blocked:
                m.project.status = Project.STATUS_BLOCKED
                m.project.latest_update = f"Milestone '{m.title}' blocked: {reason}"
            else:
                if not m.project.milestones.filter(is_blocked=True).exclude(status__in=["Completed", "Cancelled"]).exists():
                    m.project.status = Project.STATUS_ACTIVE
                m.project.latest_update = f"Blocker resolved on milestone '{m.title}'"
            if next_action:
                m.project.next_action = next_action
            m.project.save()
            log_audit(
                actor=request.user,
                module="projects",
                entity_type="Milestone",
                entity_id=m.id,
                entity_label=f"{m.project.project_code}: {m.title}",
                action="TOGGLE_MILESTONE_BLOCK",
                previous_state=prev,
                new_state="Blocked" if blocked else "Unblocked",
                reason=reason,
                project_id=m.project_id,
            )
        return Response(MilestoneSerializer(m).data)

    @action(detail=True, methods=["post"])
    def reschedule(self, request, pk=None):
        m = self.get_object()
        raw_date = request.data.get("new_date")
        reason = (request.data.get("reason") or "").strip()
        if not raw_date or not reason:
            raise ValidationError({"detail": "Both new_date and reason are required."})
        new_date = date.fromisoformat(raw_date)
        with transaction.atomic():
            old_date = m.due_date
            m.due_date = new_date
            m.save()
            supersede_reminders("Milestone", m.id, old_due_date=old_date)
            DeadlineRescheduleLog.objects.create(
                entity_type=DeadlineRescheduleLog.ENTITY_MILESTONE,
                entity_id=m.id,
                project=m.project,
                old_date=old_date,
                new_date=new_date,
                reason=reason,
                editor=request.user,
            )
            log_audit(
                actor=request.user,
                module="projects",
                entity_type="Milestone",
                entity_id=m.id,
                entity_label=f"{m.project.project_code}: {m.title}",
                action="RESCHEDULE_MILESTONE",
                previous_state=old_date.isoformat(),
                new_state=new_date.isoformat(),
                reason=reason,
                project_id=m.project_id,
            )
        return Response(MilestoneSerializer(m).data)


class TaskViewSet(viewsets.ModelViewSet):
    queryset = Task.objects.select_related("project", "milestone", "assignee").all()
    serializer_class = TaskSerializer
    permission_classes = [RoleRequiredPermission]
    allowed_roles = [ROLE_OWNER, ROLE_SALES, ROLE_PRODUCTION]
    filterset_fields = ["project", "milestone", "status"]

    def perform_create(self, serializer):
        with transaction.atomic():
            task = serializer.save()
            log_audit(
                actor=self.request.user,
                module="projects",
                entity_type="Task",
                entity_id=task.id,
                entity_label=f"{task.project.project_code}: {task.title}",
                action="CREATE_TASK",
                new_state=task.status,
                project_id=task.project_id,
            )

    def perform_update(self, serializer):
        with transaction.atomic():
            old_status = serializer.instance.status
            task = serializer.save()
            log_audit(
                actor=self.request.user,
                module="projects",
                entity_type="Task",
                entity_id=task.id,
                entity_label=f"{task.project.project_code}: {task.title}",
                action="UPDATE_TASK",
                previous_state=old_status,
                new_state=task.status,
                project_id=task.project_id,
            )
