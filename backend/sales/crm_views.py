from datetime import date, timedelta
from decimal import Decimal

from django.contrib.auth.models import User
from django.db import transaction
from django.db.models import Prefetch, Q, Sum
from django.utils import timezone
from rest_framework import status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import NotFound, ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView

from core.models import AuditLog, ROLE_OWNER, ROLE_SALES, get_effective_today
from core.permissions import RoleRequiredPermission
from core.serializers import AuditLogSerializer
from core.services import log_audit
from finance.models import Invoice, Payment
from finance.serializers import InvoiceSerializer, PaymentSerializer
from masters.models import Customer, Product
from design.services import lead_stage_changed, set_hold

from .crm_serializers import (
    LeadSourceSerializer,
    FollowUpSerializer,
    LeadSerializer,
    SalesContactSerializer,
    SalesPaymentCollectionSerializer,
    SalesTaskCommentSerializer,
    SalesTaskSerializer,
)
from .models import LEAD_VALUE, FollowUp, Lead, LeadProduct, LeadSource, SalesContact, SalesPaymentCollection, SalesTask, SalesTaskComment
from .deal_terms import apply_deal, validate_deal
from .lead_documents import add_documents, document_response, remove_document, uploaded_files
from .followup_rules import CALL_LIMIT, CLOSED_STAGES, calls_since_progress, refresh_next_followup
from .lead_overlap import find_overlap, needs_confirming, tell_everyone
from .money import money_by_company, total_of
from .payment_details import account_names, clean_paid_to, clean_upi_app, refuse_reference_in_use
from .receipt_pdf import receipt_file
from .work_progress import WORK_STEPS, set_work_step
from .scoping import (
    activity_for,
    collections_for,
    contacts_for,
    finance_payments_for,
    followups_for,
    invoices_for,
    leads_for,
    sees_all_sales,
    tasks_for,
)


def _check_assignee(user, assignee, what="leads", field="assigned_to"):
    """A salesperson can only assign work to themselves; the Owner can assign it to anyone."""
    if assignee and assignee != user and not sees_all_sales(user):
        raise ValidationError({field: f"Only the Owner can assign {what} to someone else."})


def _lines_value(product_lines) -> Decimal:
    """Quantity × price of each line, using this lead's own price where one was given."""
    return sum((LeadProduct(**line).price_inr * line["quantity"] for line in product_lines), Decimal("0.00")).quantize(Decimal("0.01"))


def _next_lead_code() -> str:
    year = get_effective_today().year
    prefix = f"LD-{year}-"
    idx = Lead.objects.filter(lead_code__startswith=prefix).count() + 1
    while Lead.objects.filter(lead_code=f"{prefix}{idx:03d}").exists():
        idx += 1
    return f"{prefix}{idx:03d}"


def _next_collection_number() -> str:
    year = get_effective_today().year
    prefix = f"PAY-{year}-"
    idx = SalesPaymentCollection.objects.filter(collection_number__startswith=prefix).count() + 1
    while SalesPaymentCollection.objects.filter(collection_number=f"{prefix}{idx:03d}").exists():
        idx += 1
    return f"{prefix}{idx:03d}"


def _next_task_key() -> str:
    idx = SalesTask.objects.count() + 1
    while SalesTask.objects.filter(task_key=f"TSK-{idx:03d}").exists():
        idx += 1
    return f"TSK-{idx:03d}"


class SalesContactViewSet(viewsets.ModelViewSet):
    queryset = SalesContact.objects.select_related("company", "created_by").all()
    serializer_class = SalesContactSerializer
    permission_classes = [RoleRequiredPermission]
    allowed_roles = [ROLE_OWNER, ROLE_SALES]
    read_roles = [ROLE_OWNER, ROLE_SALES]
    filterset_fields = ["company", "company_type", "is_primary", "city"]
    search_fields = ["full_name", "designation", "phone", "whatsapp", "email", "company__name", "company_name_text", "city"]

    def get_queryset(self):
        visible = leads_for(self.request.user, Lead.objects.all()).select_related("product").prefetch_related("product_lines__product")
        return contacts_for(self.request.user, super().get_queryset()).prefetch_related(
            Prefetch("leads", queryset=visible, to_attr="visible_leads"),
            Prefetch("additional_leads", queryset=visible, to_attr="visible_additional_leads"),
        )

    def perform_create(self, serializer):
        company = serializer.validated_data.get("company")
        company_type = serializer.validated_data.get("company_type")
        if company and not company_type:
            company_type = company.company_type
        elif company:
            company_type = company.company_type
        contact = serializer.save(
            company_type=company_type or Customer.COMPANY_TYPE_INDUSTRIAL,
            created_by=self.request.user,
            is_demo=False,
        )
        log_audit(
            actor=self.request.user,
            module="sales_crm",
            entity_type="SalesContact",
            entity_id=contact.id,
            entity_label=f"{contact.full_name} ({contact.company.name if contact.company else contact.company_name_text or contact.company_type})",
            action="CREATE_CONTACT",
            new_state=f"{contact.company_type} · {contact.phone}",
            is_demo=False,
        )

    def perform_update(self, serializer):
        company = serializer.validated_data.get("company")
        extra = {}
        if company:
            extra["company_type"] = company.company_type
        contact = serializer.save(**extra)
        log_audit(
            actor=self.request.user,
            module="sales_crm",
            entity_type="SalesContact",
            entity_id=contact.id,
            entity_label=f"{contact.full_name} ({contact.company.name if contact.company else contact.company_name_text or contact.company_type})",
            action="UPDATE_CONTACT",
            new_state=f"{contact.company_type} · {contact.phone}",
            is_demo=False,
        )


class LeadViewSet(viewsets.ModelViewSet):
    queryset = (
        Lead.objects.select_related("company", "contact", "product", "assigned_to", "created_by")
        .prefetch_related("additional_contacts", "product_lines__product", "indiamart_enquiries", "followups", "sales_collections", "documents__uploaded_by")
        .all()
    )
    serializer_class = LeadSerializer
    permission_classes = [RoleRequiredPermission]
    allowed_roles = [ROLE_OWNER, ROLE_SALES]
    read_roles = [ROLE_OWNER, ROLE_SALES]
    filterset_fields = ["stage", "company_type", "priority", "source", "company", "product", "assigned_to"]
    search_fields = ["lead_code", "title", "company_name", "company__name", "contact_name", "contact_phone", "notes"]

    def get_queryset(self):
        return leads_for(self.request.user, super().get_queryset())

    def perform_create(self, serializer):
        _check_assignee(self.request.user, serializer.validated_data.get("assigned_to"))
        with transaction.atomic():
            company = serializer.validated_data.get("company")
            contact = serializer.validated_data.get("contact")
            product = serializer.validated_data.get("product")
            product_lines = serializer.validated_data.get("product_lines")
            extra = {
                "lead_code": _next_lead_code(),
                "created_by": self.request.user,
                "is_demo": False,
            }
            if serializer.validated_data.get("stage") in {Lead.STAGE_WON, Lead.STAGE_LOST}:
                extra["actual_close_date"] = get_effective_today()
            if not serializer.validated_data.get("assigned_to"):
                extra["assigned_to"] = self.request.user
            if company:
                extra["company_type"] = company.company_type
                if not serializer.validated_data.get("company_name"):
                    extra["company_name"] = company.name
            if contact:
                if not serializer.validated_data.get("contact_name"):
                    extra["contact_name"] = contact.full_name
                if not serializer.validated_data.get("contact_phone"):
                    extra["contact_phone"] = contact.phone
                if not serializer.validated_data.get("contact_email"):
                    extra["contact_email"] = contact.email
            if product and serializer.validated_data.get("estimated_value_inr") in (None, Decimal("0.00")):
                qty = serializer.validated_data.get("quantity") or Decimal("1.000")
                extra["estimated_value_inr"] = (product.base_selling_price_inr * qty).quantize(Decimal("0.01"))
            if product_lines and serializer.validated_data.get("estimated_value_inr") in (None, Decimal("0.00")):
                extra["estimated_value_inr"] = _lines_value(product_lines)

            lead = serializer.save(**extra)
            log_audit(
                actor=self.request.user,
                module="sales_crm",
                entity_type="Lead",
                entity_id=lead.id,
                entity_label=f"{lead.lead_code} — {lead.title}",
                action="CREATE_LEAD",
                new_state=f"{lead.stage} (INR {lead.estimated_value_inr})",
                details={
                    "company": lead.company.name if lead.company else lead.company_name,
                    "company_type": lead.company_type,
                    "priority": lead.priority,
                    "source": lead.source,
                },
                is_demo=False,
            )
            add_documents(lead, uploaded_files(self.request), self.request.user)
            lead_stage_changed(lead, self.request.user, before="")

    @action(detail=False, methods=["post"])
    def overlap(self, request):
        """Who else is working with the customer being typed."""
        return Response(self._overlap(request))

    @staticmethod
    def _overlap(request):
        def number(field):
            value = str(request.data.get(field) or "")
            return int(value) if value.isdigit() else None

        return find_overlap(
            request.user, assignee_id=number("assigned_to"), company_id=number("company"),
            company_name=str(request.data.get("company_name") or ""), phone=str(request.data.get("contact_phone") or ""),
            company_type=str(request.data.get("company_type") or ""),
        )

    def create(self, request, *args, **kwargs):
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        overlap = self._overlap(request)
        question = needs_confirming(overlap)
        if question and str(request.data.get("confirm_duplicate")).lower() != "true":
            return Response({"detail": question, "overlap": overlap}, status=409)
        self.perform_create(serializer)
        tell_everyone(serializer.instance, overlap, request.user)
        return Response(serializer.data, status=201)

    @action(detail=True, methods=["post"])
    @transaction.atomic
    def work_step(self, request, pk=None):
        """How far the order has come: shown as the progress bar on a won lead."""
        lead = self.get_object()
        if lead.stage != Lead.STAGE_WON:
            raise ValidationError({"detail": "Only a won lead has work progress."})
        step = request.data.get("step")
        if step not in WORK_STEPS:
            raise ValidationError({"step": f"Step must be one of: {', '.join(WORK_STEPS)}."})
        set_work_step(lead, step, request.user)
        lead = self.get_queryset().get(pk=lead.pk)
        return Response(LeadSerializer(lead, context={"request": request}).data)

    def perform_destroy(self, instance):
        if instance.stage in CLOSED_STAGES and not sees_all_sales(self.request.user):
            raise ValidationError({"detail": f"A {instance.stage} lead is part of your sales history. Only the Owner can delete it."})
        entity_id, label, stage = instance.id, f"{instance.lead_code} — {instance.title}", instance.stage
        with transaction.atomic():
            for job in instance.design_jobs.filter(on_hold=False).exclude(status__in=("Ready", "Not Needed")):
                set_hold(job, self.request.user, True, f"Lead {instance.lead_code} was deleted.")
            instance.delete()
            log_audit(
                actor=self.request.user, module="sales_crm", entity_type="Lead", entity_id=entity_id,
                entity_label=label, action="DELETE_LEAD", previous_state=stage, is_demo=False,
            )

    @transaction.atomic
    def perform_update(self, serializer):
        if "assigned_to" in serializer.validated_data and serializer.validated_data["assigned_to"] != serializer.instance.assigned_to:
            _check_assignee(self.request.user, serializer.validated_data["assigned_to"] or self.request.user)
        prev_stage = serializer.instance.stage
        next_stage = serializer.validated_data.get("stage", prev_stage)
        company = serializer.validated_data.get("company", serializer.instance.company)
        product_lines = serializer.validated_data.get("product_lines")
        extra = {}
        if prev_stage != next_stage:
            extra["stage_changed_at"] = timezone.now()
        if next_stage in {Lead.STAGE_WON, Lead.STAGE_LOST} and prev_stage != next_stage:
            extra["actual_close_date"] = get_effective_today()
        elif prev_stage in {Lead.STAGE_WON, Lead.STAGE_LOST} and next_stage not in {Lead.STAGE_WON, Lead.STAGE_LOST}:
            extra["actual_close_date"] = None
        if company:
            extra["company_type"] = company.company_type
            if not serializer.validated_data.get("company_name"):
                extra["company_name"] = company.name
        if product_lines and serializer.validated_data.get(
            "estimated_value_inr",
            serializer.instance.estimated_value_inr,
        ) in (None, Decimal("0.00")):
            extra["estimated_value_inr"] = _lines_value(product_lines)
        lead = serializer.save(**extra)
        add_documents(lead, uploaded_files(self.request), self.request.user)
        log_audit(
            actor=self.request.user,
            module="sales_crm",
            entity_type="Lead",
            entity_id=lead.id,
            entity_label=f"{lead.lead_code} — {lead.title}",
            action="UPDATE_LEAD",
            previous_state=prev_stage,
            new_state=lead.stage,
            is_demo=False,
        )
        lead_stage_changed(lead, self.request.user, before=prev_stage)

    @action(detail=True, methods=["post"])
    def documents(self, request, pk=None):
        """Attach more files to a lead."""
        lead = self.get_object()
        files = uploaded_files(request)
        if not files:
            raise ValidationError({"detail": "Choose at least one file."})
        with transaction.atomic():
            add_documents(lead, files, request.user)
        return Response(self.get_serializer(self.get_queryset().get(pk=lead.pk)).data, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=["get", "delete"], url_path=r"documents/(?P<document_id>\d+)")
    def document(self, request, pk=None, document_id=None):
        """Open or remove one file."""
        document = self.get_object().documents.filter(pk=document_id).first()
        if not document:
            raise NotFound("This document was removed.")
        if request.method == "GET":
            return document_response(document)
        with transaction.atomic():
            remove_document(document, request.user)
        return Response(status=status.HTTP_204_NO_CONTENT)

    @action(detail=True, methods=["post"])
    @transaction.atomic
    def change_stage(self, request, pk=None):
        lead = self.get_object()
        new_stage = request.data.get("stage")
        valid_stages = {c[0] for c in Lead.STAGE_CHOICES}
        if new_stage not in valid_stages:
            raise ValidationError({"stage": f"Stage must be one of: {', '.join(sorted(valid_stages))}."})
        lost_reason = (request.data.get("lost_reason") or "").strip()
        if new_stage == Lead.STAGE_LOST and not lost_reason and not lead.lost_reason:
            raise ValidationError({"lost_reason": "Please provide a reason when marking a lead Lost."})

        deal_clean = validate_deal(lead, request.data["deal"]) if request.data.get("deal") else None

        old_stage = lead.stage
        lead.stage = new_stage
        if new_stage in {Lead.STAGE_WON, Lead.STAGE_LOST} and (
            old_stage != new_stage or not lead.actual_close_date
        ):
            lead.actual_close_date = get_effective_today()
        elif old_stage in {Lead.STAGE_WON, Lead.STAGE_LOST}:
            lead.actual_close_date = None
        if lost_reason:
            lead.lost_reason = lost_reason
        if old_stage != new_stage:
            lead.stage_changed_at = timezone.now()
        if request.data.get("notes"):
            lead.notes = f"{lead.notes}\n{request.data['notes']}".strip() if lead.notes else request.data["notes"]
        lead.save()
        if old_stage == Lead.STAGE_NEW and new_stage != Lead.STAGE_NEW:
            # The IndiaMART response clock stops when the salesperson first moves the lead on.
            lead.indiamart_enquiries.filter(first_contacted_at__isnull=True).update(first_contacted_at=timezone.now())

        log_audit(
            actor=request.user,
            module="sales_crm",
            entity_type="Lead",
            entity_id=lead.id,
            entity_label=f"{lead.lead_code} — {lead.title}",
            action="CHANGE_LEAD_STAGE",
            previous_state=old_stage,
            new_state=new_stage,
            reason=lost_reason,
            is_demo=False,
        )
        lead_stage_changed(lead, request.user, before=old_stage)
        if deal_clean:
            apply_deal(lead, deal_clean, request.user)
        lead = self.get_queryset().get(pk=lead.pk)
        return Response(LeadSerializer(lead, context={"request": request}).data)

    @action(detail=True, methods=["post"])
    def deal(self, request, pk=None):
        """Update the deal value / advance asked, or record money the client paid, without changing stage."""
        lead = self.get_object()
        if lead.stage == Lead.STAGE_LOST:
            raise ValidationError({"detail": "This lead is Lost. Reopen it before recording payments."})
        clean = validate_deal(lead, request.data)
        with transaction.atomic():
            apply_deal(lead, clean, request.user)
        lead = self.get_queryset().get(pk=lead.pk)
        return Response(LeadSerializer(lead, context={"request": request}).data)

    @action(detail=True, methods=["post"])
    def add_note(self, request, pk=None):
        lead = self.get_object()
        note = (request.data.get("note") or "").strip()
        if not note:
            raise ValidationError({"note": "Note text is required."})

        lead.notes = f"{lead.notes}\n{note}".strip() if lead.notes else note
        lead.save(update_fields=["notes", "updated_at"])
        log_audit(
            actor=request.user,
            module="sales_crm",
            entity_type="Lead",
            entity_id=lead.id,
            entity_label=f"{lead.lead_code} — {lead.title}",
            action="ADD_LEAD_NOTE",
            new_state=note[:100],
            reason=note,
            details={"note": note},
            is_demo=False,
        )
        return Response(LeadSerializer(lead).data)

    @action(detail=True, methods=["post"])
    def keep_open(self, request, pk=None):
        """After 3 unanswered calls the salesperson chose to keep trying: the call count starts again."""
        lead = self.get_object()
        if lead.stage in CLOSED_STAGES:
            raise ValidationError({"detail": f"This lead is already {lead.stage}."})
        calls = calls_since_progress(lead)
        lead.call_count_reset_at = timezone.now()
        lead.save(update_fields=["call_count_reset_at", "updated_at"])
        note = (request.data.get("note") or "").strip()
        log_audit(
            actor=request.user,
            module="sales_crm",
            entity_type="Lead",
            entity_id=lead.id,
            entity_label=f"{lead.lead_code} — {lead.title}",
            action="KEEP_LEAD_OPEN",
            previous_state=f"{calls} calls, stage {lead.stage}",
            new_state="Kept open, call count reset",
            reason=note,
            is_demo=False,
        )
        return Response(LeadSerializer(lead, context={"request": request}).data)

    @action(detail=True, methods=["get"])
    def activity(self, request, pk=None):
        lead = self.get_object()
        followup_ids = [
            str(followup_id)
            for followup_id in FollowUp.objects.filter(lead=lead).values_list("id", flat=True)
        ]
        logs = AuditLog.objects.select_related("actor").filter(module="sales_crm").filter(
            Q(entity_type="Lead", entity_id=str(lead.id))
            | Q(entity_type="FollowUp", entity_id__in=followup_ids)
        ).order_by("-timestamp", "-id")[:100]
        return Response(AuditLogSerializer(logs, many=True).data)


class FollowUpViewSet(viewsets.ModelViewSet):
    queryset = FollowUp.objects.select_related("lead", "lead__company", "company", "contact", "assigned_to").all()
    serializer_class = FollowUpSerializer
    permission_classes = [RoleRequiredPermission]
    allowed_roles = [ROLE_OWNER, ROLE_SALES]
    read_roles = [ROLE_OWNER, ROLE_SALES]
    filterset_fields = ["status", "followup_type", "lead", "company", "assigned_to"]
    search_fields = ["subject", "outcome", "lead__lead_code", "lead__title", "company__name", "contact__full_name"]

    def get_queryset(self):
        return followups_for(self.request.user, super().get_queryset())

    @action(detail=True, methods=["get"])
    def activity(self, request, pk=None):
        followup = self.get_object()
        logs = AuditLog.objects.filter(
            module="sales_crm", entity_type="FollowUp", entity_id=str(followup.pk)
        ).order_by("-timestamp", "-id")
        return Response(AuditLogSerializer(logs, many=True).data)

    @action(detail=True, methods=["post"])
    def remark(self, request, pk=None):
        followup = self.get_object()
        remark = request.data.get("remark")
        if not isinstance(remark, str) or not remark.strip():
            raise ValidationError({"remark": "Enter a remark."})
        log_audit(
            actor=request.user, module="sales_crm", entity_type="FollowUp",
            entity_id=followup.id, entity_label=followup.subject,
            action="ADD_FOLLOWUP_REMARK", reason=remark.strip(), is_demo=False,
        )
        return Response(status=status.HTTP_204_NO_CONTENT)

    @transaction.atomic
    def perform_destroy(self, instance):
        lead_id, due_date = instance.lead_id, instance.due_date
        instance.delete()
        if lead_id:
            next_date = FollowUp.objects.filter(
                lead_id=lead_id, status__in=[FollowUp.STATUS_PENDING, FollowUp.STATUS_RESCHEDULED]
            ).order_by("due_date").values_list("due_date", flat=True).first()
            Lead.objects.filter(pk=lead_id, next_followup_date=due_date).update(next_followup_date=next_date)

    def perform_update(self, serializer):
        new_owner = serializer.validated_data.get("assigned_to")
        if new_owner != serializer.instance.assigned_to:
            _check_assignee(self.request.user, new_owner, "follow-ups")
        serializer.save()

    def perform_create(self, serializer):
        _check_assignee(self.request.user, serializer.validated_data.get("assigned_to"), "follow-ups")
        lead = serializer.validated_data.get("lead")
        extra = {
            "created_by": self.request.user,
            "is_demo": False,
        }
        if not serializer.validated_data.get("assigned_to"):
            extra["assigned_to"] = self.request.user
        if lead:
            if not serializer.validated_data.get("company") and lead.company:
                extra["company"] = lead.company
            if not serializer.validated_data.get("contact") and lead.contact:
                extra["contact"] = lead.contact
        fu = serializer.save(**extra)
        if fu.lead and (not fu.lead.next_followup_date or fu.due_date < fu.lead.next_followup_date):
            fu.lead.next_followup_date = fu.due_date
            fu.lead.save(update_fields=["next_followup_date", "updated_at"])

        log_audit(
            actor=self.request.user,
            module="sales_crm",
            entity_type="FollowUp",
            entity_id=fu.id,
            entity_label=f"{fu.followup_type}: {fu.subject}",
            action="SCHEDULE_FOLLOWUP",
            new_state=f"Pending ({fu.due_date.isoformat()} {fu.due_time})",
            details={"lead": fu.lead.lead_code if fu.lead else ""},
            is_demo=False,
        )

    @action(detail=True, methods=["post"])
    def complete(self, request, pk=None):
        fu = self.get_object()
        if fu.status not in (FollowUp.STATUS_PENDING, FollowUp.STATUS_RESCHEDULED):
            raise ValidationError({"detail": f"This follow-up is already {fu.status.lower()}."})
        outcome = (request.data.get("outcome") or "").strip()
        if not outcome:
            raise ValidationError({"outcome": "Please enter the follow-up outcome or call summary."})
        prev_status = fu.status
        fu.status = FollowUp.STATUS_COMPLETED
        fu.outcome = outcome
        fu.completed_at = timezone.now()
        fu.save()

        log_audit(
            actor=request.user,
            module="sales_crm",
            entity_type="FollowUp",
            entity_id=fu.id,
            entity_label=f"{fu.followup_type}: {fu.subject}",
            action="COMPLETE_FOLLOWUP",
            previous_state=prev_status,
            new_state=FollowUp.STATUS_COMPLETED,
            reason=outcome,
            is_demo=False,
        )
        if fu.lead:
            refresh_next_followup(fu.lead)
        data = dict(FollowUpSerializer(fu).data)
        data["suggest_lost"] = None
        if fu.lead and fu.followup_type == FollowUp.TYPE_CALL and fu.lead.stage not in CLOSED_STAGES:
            calls = calls_since_progress(fu.lead)
            if calls >= CALL_LIMIT:
                data["suggest_lost"] = {
                    "lead_id": fu.lead.id,
                    "lead_code": fu.lead.lead_code,
                    "lead_title": fu.lead.title,
                    "stage": fu.lead.stage,
                    "calls": calls,
                }
        return Response(data)

    @action(detail=True, methods=["post"])
    def reschedule(self, request, pk=None):
        fu = self.get_object()
        if fu.status not in (FollowUp.STATUS_PENDING, FollowUp.STATUS_RESCHEDULED):
            raise ValidationError({"detail": f"A {fu.status.lower()} follow-up can't be rescheduled. Schedule a new one instead."})
        new_date_raw = request.data.get("due_date")
        if not new_date_raw:
            raise ValidationError({"due_date": "New due date is required."})
        try:
            new_date = date.fromisoformat(str(new_date_raw))
        except ValueError as exc:
            raise ValidationError({"due_date": "Invalid date format (YYYY-MM-DD)."}) from exc

        prev_due = f"{fu.due_date.isoformat()} {fu.due_time}".strip()
        fu.due_date = new_date
        if request.data.get("due_time"):
            fu.due_time = request.data["due_time"]
        fu.status = FollowUp.STATUS_RESCHEDULED
        fu.save()
        if fu.lead:
            refresh_next_followup(fu.lead)

        log_audit(
            actor=request.user,
            module="sales_crm",
            entity_type="FollowUp",
            entity_id=fu.id,
            entity_label=f"{fu.followup_type}: {fu.subject}",
            action="RESCHEDULE_FOLLOWUP",
            previous_state=prev_due,
            new_state=f"{fu.due_date.isoformat()} {fu.due_time}".strip(),
            reason=(request.data.get("reason") or "").strip(),
            is_demo=False,
        )
        return Response(FollowUpSerializer(fu).data)


class SalesPaymentCollectionViewSet(viewsets.ModelViewSet):
    queryset = SalesPaymentCollection.objects.select_related(
        "customer", "lead", "sales_order", "invoice", "recorded_by"
    ).all()
    serializer_class = SalesPaymentCollectionSerializer
    permission_classes = [RoleRequiredPermission]
    allowed_roles = [ROLE_OWNER, ROLE_SALES]
    read_roles = [ROLE_OWNER, ROLE_SALES]
    # Money records: Sales can record, only the Owner can change, delete or verify them.
    action_roles = {
        "update": [ROLE_OWNER],
        "partial_update": [ROLE_OWNER],
        "destroy": [ROLE_OWNER],
    }
    filterset_fields = ["customer", "lead", "payment_type", "method", "status", "paid_to"]
    search_fields = ["collection_number", "customer__name", "reference_no", "paid_to", "notes"]

    def get_queryset(self):
        return collections_for(self.request.user, super().get_queryset())

    def perform_create(self, serializer):
        with transaction.atomic():
            extra = {}
            if not sees_all_sales(self.request.user):
                extra["status"] = SalesPaymentCollection.STATUS_PENDING  # only the Owner verifies
            collection = serializer.save(
                collection_number=_next_collection_number(),
                recorded_by=self.request.user,
                is_demo=False,
                **extra,
            )
            log_audit(
                actor=self.request.user,
                module="sales_crm",
                entity_type="SalesPaymentCollection",
                entity_id=collection.id,
                entity_label=f"{collection.collection_number} — {collection.customer.name}",
                action="RECORD_PAYMENT_COLLECTION",
                new_state=f"INR {collection.amount_inr} via {collection.method_label} ({collection.payment_type})",
                sales_order_id=collection.sales_order_id,
                details={
                    "reference_no": collection.reference_no,
                    "paid_to": collection.paid_to,
                    "payment_type": collection.payment_type,
                    "status": collection.status,
                },
                is_demo=False,
            )

    @action(detail=False, methods=["get"])
    def accounts(self, request):
        """Account holders' names used before, to pick from."""
        return Response({"names": account_names()})

    @action(detail=True, methods=["post"])
    @transaction.atomic
    def details(self, request, pk=None):
        """Adds or corrects the reference, UPI app and account name. Sales can until it is verified; the Owner always."""
        # get_object() checks the payment is in this person's list; the lock is a separate query because that list uses DISTINCT.
        payment = SalesPaymentCollection.objects.select_for_update().get(pk=self.get_object().pk)
        if payment.status == SalesPaymentCollection.STATUS_VERIFIED and not sees_all_sales(request.user):
            raise ValidationError({"detail": "This payment is verified. Ask the Owner to change it."})
        reference = str(request.data.get("reference_no") or "").strip()[:80]
        refuse_reference_in_use(reference, "reference_no", exclude_id=payment.pk)
        new = {
            "reference_no": reference,
            "upi_app": clean_upi_app(request.data.get("upi_app"), payment.method),
            "paid_to": clean_paid_to(request.data.get("paid_to")),
        }
        if not new["paid_to"]:
            raise ValidationError({"paid_to": "Say whose account received the money."})
        before = {field: getattr(payment, field) for field in new}
        if new != before:
            for field, value in new.items():
                setattr(payment, field, value)
            payment.save(update_fields=list(new))
            log_audit(
                actor=request.user, module="sales_crm", entity_type="SalesPaymentCollection", entity_id=payment.id,
                entity_label=f"{payment.collection_number} — {payment.customer.name}", action="EDIT_PAYMENT_DETAILS",
                previous_state=" · ".join(v for v in before.values() if v), new_state=" · ".join(v for v in new.values() if v), is_demo=False,
            )
        return Response(self.get_serializer(payment).data)

    @action(detail=True, methods=["get"])
    def receipt(self, request, pk=None):
        """The payment receipt as a PDF on the company letterhead."""
        return receipt_file(self.get_object())

    @action(detail=True, methods=["post"])
    @transaction.atomic
    def link_lead(self, request, pk=None):
        """Names the lead on a payment that was saved without one, so the lead shows it as paid."""
        payment = self.get_queryset().get(pk=self.get_object().pk)
        if payment.lead_id:
            raise ValidationError({"lead": f"This payment is already on {payment.lead.lead_code}."})
        lead = request.data.get("lead")
        if not lead:
            raise ValidationError({"lead": "Pick the lead."})
        serializer = self.get_serializer(payment, data={"lead": lead}, partial=True)
        serializer.is_valid(raise_exception=True)
        payment = serializer.save()
        log_audit(
            actor=request.user, module="sales_crm", entity_type="Lead", entity_id=payment.lead_id,
            entity_label=f"{payment.lead.lead_code} — {payment.lead.title}", action="RECORD_PAYMENT_COLLECTION",
            new_state=f"₹{payment.amount_inr:,.2f} via {payment.method_label} · {payment.collection_number}",
            reason=payment.reference_no, is_demo=False,
        )
        return Response(serializer.data)

    @action(detail=False, methods=["get"])
    def overview(self, request):
        invoices = invoices_for(request.user, Invoice.objects.select_related(
            "sales_order", "sales_order__customer", "sales_order__unit", "project", "shipment"
        ).prefetch_related("payments__recorded_by").all())
        finance_payments = finance_payments_for(
            request.user, Payment.objects.select_related("invoice", "invoice__sales_order", "recorded_by").all()
        )
        collections = self.get_queryset()

        inv_totals = invoices.aggregate(
            billed=Sum("total_amount_inr"),
            paid=Sum("paid_amount_inr"),
        )
        total_billed = inv_totals["billed"] or Decimal("0.00")
        total_invoice_paid = inv_totals["paid"] or Decimal("0.00")
        money = money_by_company(leads_for(request.user, Lead.objects.all()), collections, invoices)
        sales_collected = collections.aggregate(s=Sum("amount_inr"))["s"] or Decimal("0.00")

        return Response({
            "kpis": {
                "total_invoiced_inr": str(total_billed.quantize(Decimal("0.01"))),
                "total_invoice_paid_inr": str(total_invoice_paid.quantize(Decimal("0.01"))),
                "order_value_inr": str(total_of(money, "value")),
                "open_receivables_inr": str(total_of(money, "due")),
                "sales_collections_inr": str(sales_collected.quantize(Decimal("0.01"))),
                "invoices_count": invoices.count(),
                "collections_count": collections.count(),
            },
            "invoices": InvoiceSerializer(invoices, many=True).data,
            "finance_payments": PaymentSerializer(finance_payments, many=True).data,
            "collections": SalesPaymentCollectionSerializer(collections, many=True).data,
        })


class SalesActivityNoteView(APIView):
    permission_classes = [RoleRequiredPermission]
    allowed_roles = [ROLE_OWNER, ROLE_SALES]

    def post(self, request):
        action_label = (request.data.get("activity_type") or "FIELD_ACTIVITY").strip().upper().replace(" ", "_")
        subject = (request.data.get("subject") or "").strip()
        notes = (request.data.get("notes") or "").strip()
        entity_label = (request.data.get("related_label") or subject).strip()
        if not subject:
            raise ValidationError({"subject": "Activity summary is required."})

        # Optionally about one lead: then it is filed on that lead and shows in the lead's history too.
        lead = None
        lead_ref = str(request.data.get("lead") or "").strip()
        if lead_ref:
            lead = leads_for(request.user, Lead.objects.all()).filter(pk=int(lead_ref)).first() if lead_ref.isdigit() else None
            if lead is None:
                raise ValidationError({"lead": "That lead is not in your list."})

        log = log_audit(
            actor=request.user,
            module="sales_crm",
            entity_type="Lead" if lead else "SalesActivity",
            entity_id=str(lead.id) if lead else f"ACT-{int(timezone.now().timestamp())}",
            entity_label=(f"{lead.lead_code} — {lead.title}" if lead else entity_label)[:200],
            action=action_label[:100],
            new_state=subject[:100],
            reason=notes,
            details={
                "subject": subject,
                "notes": notes,
                "logged_activity": True,
                "reference": (request.data.get("related_label") or "").strip(),
                **({"lead_id": lead.id} if lead else {}),
            },
            is_demo=False,
        )
        return Response(AuditLogSerializer(log).data, status=status.HTTP_201_CREATED)


def _money(value) -> str:
    return str((value or Decimal("0.00")).quantize(Decimal("0.01")))


def _dashboard_today(user, today):
    """What needs doing now, for the Today panel. Ignores the dashboard filters on purpose."""
    from .models import Quotation
    from .scoping import quotations_for

    pending_fu = followups_for(user, FollowUp.objects.select_related("lead", "lead__company", "company")).filter(
        status__in=[FollowUp.STATUS_PENDING, FollowUp.STATUS_RESCHEDULED]
    )

    def _fu(f):
        if f is None:
            return None
        company = (f.company.name if f.company_id else "") or (f.lead.company.name if f.lead_id and f.lead.company_id else "")
        return {
            "id": f.id, "subject": f.subject, "company": company, "lead": f.lead_id,
            "due_date": f.due_date.isoformat(), "due_time": f.due_time or "",
            "days_late": max(0, (today - f.due_date).days),
        }

    overdue = pending_fu.filter(due_date__lt=today).order_by("due_date", "due_time")
    tasks = tasks_for(user, SalesTask.objects.all()).exclude(status=SalesTask.STATUS_DONE)
    quotes = quotations_for(user, Quotation.objects.exclude(status=Quotation.STATUS_SUPERSEDED))
    submitted = quotes.filter(status=Quotation.STATUS_SUBMITTED).order_by("submitted_at", "id")
    first_submitted = submitted.select_related("created_by").first()
    open_quotes = quotes.filter(status__in=[Quotation.STATUS_DRAFT, Quotation.STATUS_SUBMITTED, Quotation.STATUS_APPROVED])
    pending_pay = collections_for(user, SalesPaymentCollection.objects.filter(status=SalesPaymentCollection.STATUS_PENDING))
    return {
        "overdue_followups": overdue.count(),
        "oldest_overdue": _fu(overdue.first()),
        "due_today_followups": pending_fu.filter(due_date=today).count(),
        "next_followup": _fu(pending_fu.filter(due_date__gte=today).order_by("due_date", "due_time").first()),
        "open_tasks": tasks.count(),
        "tasks_due_today": tasks.filter(due_date=today).count(),
        "tasks_late": tasks.filter(due_date__lt=today).count(),
        "quotations_waiting": submitted.count(),
        "quotations_waiting_inr": _money(submitted.aggregate(s=Sum("selling_price_inr"))["s"]),
        "first_waiting_quotation": {
            "id": first_submitted.id,
            "ref": f"{first_submitted.quote_number} v{first_submitted.version}",
            "amount_inr": _money(first_submitted.selling_price_inr),
            "by": (first_submitted.created_by.get_full_name() or first_submitted.created_by.username) if first_submitted.created_by else "",
        } if first_submitted else None,
        "quotations_sent_back": quotes.filter(status=Quotation.STATUS_DRAFT, created_by=user).exclude(rejection_reason="").count(),
        "open_quotations": open_quotes.count(),
        "open_quotations_inr": _money(open_quotes.aggregate(s=Sum("selling_price_inr"))["s"]),
        "payments_waiting": pending_pay.count(),
        "payments_waiting_inr": _money(pending_pay.aggregate(s=Sum("amount_inr"))["s"]),
    }


class SalesDashboardView(APIView):
    permission_classes = [RoleRequiredPermission]
    allowed_roles = [ROLE_OWNER, ROLE_SALES]
    read_roles = [ROLE_OWNER, ROLE_SALES]

    @staticmethod
    def _resolve_date_bounds(date_range: str, today: date, date_from_raw: str | None, date_to_raw: str | None):
        if date_range == "today":
            return today, today
        if date_range == "yesterday":
            y = today - timedelta(days=1)
            return y, y
        if date_range == "this_week":
            start = today - timedelta(days=today.weekday())
            return start, today
        if date_range == "last_week":
            this_mon = today - timedelta(days=today.weekday())
            return this_mon - timedelta(days=7), this_mon - timedelta(days=1)
        if date_range == "this_month":
            return today.replace(day=1), today
        if date_range == "last_month":
            first_this = today.replace(day=1)
            last_prev = first_this - timedelta(days=1)
            return last_prev.replace(day=1), last_prev
        if date_range == "this_year":
            return today.replace(month=1, day=1), today
        if date_range == "custom":
            d_from = date.fromisoformat(date_from_raw) if date_from_raw else None
            d_to = date.fromisoformat(date_to_raw) if date_to_raw else None
            return d_from, d_to
        return None, None

    def get(self, request):
        today = get_effective_today()
        date_range = (request.query_params.get("date_range") or "all_time").strip().lower()
        source_filter = (request.query_params.get("source") or "").strip()
        company_type_filter = (request.query_params.get("company_type") or "").strip()
        assigned_to_filter = (request.query_params.get("assigned_to") or "").strip()
        company_filter = (request.query_params.get("company") or "").strip()
        stage_filter = (request.query_params.get("stage") or "").strip()
        date_from_raw = (request.query_params.get("date_from") or "").strip() or None
        date_to_raw = (request.query_params.get("date_to") or "").strip() or None

        try:
            d_from, d_to = self._resolve_date_bounds(date_range, today, date_from_raw, date_to_raw)
        except ValueError as exc:
            raise ValidationError({"date_range": "Invalid custom date format (YYYY-MM-DD)."}) from exc

        user = request.user
        leads_qs = leads_for(user, (
            Lead.objects.select_related("company", "contact", "product", "assigned_to")
            .prefetch_related("product_lines__product")
            .all()
        ))
        if source_filter:
            leads_qs = leads_qs.filter(source=source_filter)
        if company_type_filter:
            leads_qs = leads_qs.filter(company_type=company_type_filter)
        if assigned_to_filter:
            leads_qs = leads_qs.filter(assigned_to_id=assigned_to_filter)
        if company_filter:
            leads_qs = leads_qs.filter(company_id=company_filter)
        if stage_filter:
            leads_qs = leads_qs.filter(stage=stage_filter)
        # Every filter except the period: won and lost deals count by the day they closed, not the day they came in.
        base_leads_qs = leads_qs
        if d_from:
            leads_qs = leads_qs.filter(created_at__date__gte=d_from)
        if d_to:
            leads_qs = leads_qs.filter(created_at__date__lte=d_to)

        followups_qs = followups_for(user, FollowUp.objects.select_related("lead", "lead__company", "company", "contact", "assigned_to").all())
        companies_qs = Customer.objects.filter(is_active=True)
        contacts_qs = contacts_for(user, SalesContact.objects.all())
        products_qs = Product.objects.filter(is_active=True)
        collections_qs = collections_for(user, SalesPaymentCollection.objects.all())
        invoices_qs = invoices_for(user, Invoice.objects.all())

        if company_type_filter:
            companies_qs = companies_qs.filter(company_type=company_type_filter)
            contacts_qs = contacts_qs.filter(company_type=company_type_filter)
        if company_filter:
            followups_qs = followups_qs.filter(company_id=company_filter)
            collections_qs = collections_qs.filter(customer_id=company_filter)
            invoices_qs = invoices_qs.filter(sales_order__customer_id=company_filter)
        if assigned_to_filter:
            followups_qs = followups_qs.filter(assigned_to_id=assigned_to_filter)
            # A payment belongs to the person who has the lead, even when the Owner typed it in.
            collections_qs = collections_qs.filter(
                Q(lead__assigned_to_id=assigned_to_filter) | Q(lead__isnull=True, recorded_by_id=assigned_to_filter)
            )
            invoices_qs = invoices_qs.filter(sales_order__source_quotation__lead__assigned_to_id=assigned_to_filter)
        all_collections_qs = collections_qs  # what is still due does not depend on the period
        if d_from:
            collections_qs = collections_qs.filter(payment_date__gte=d_from)
        if d_to:
            collections_qs = collections_qs.filter(payment_date__lte=d_to)

        open_leads_qs = leads_qs.exclude(stage__in=[Lead.STAGE_WON, Lead.STAGE_LOST])
        def _closed_in_period(qs):
            """Leads closed inside the period; older ones without a close date fall back to their last update."""
            if not d_from and not d_to:
                return qs
            dated = Q(actual_close_date__isnull=False)
            undated = Q(actual_close_date__isnull=True)
            if d_from:
                dated &= Q(actual_close_date__gte=d_from)
                undated &= Q(updated_at__date__gte=d_from)
            if d_to:
                dated &= Q(actual_close_date__lte=d_to)
                undated &= Q(updated_at__date__lte=d_to)
            return qs.filter(dated | undated)

        won_leads_qs = _closed_in_period(base_leads_qs.filter(stage=Lead.STAGE_WON))
        lost_leads_qs = _closed_in_period(base_leads_qs.filter(stage=Lead.STAGE_LOST))

        total_count = leads_qs.count()
        total_val = leads_qs.aggregate(s=Sum(LEAD_VALUE))["s"] or Decimal("0.00")
        pipeline_val = open_leads_qs.aggregate(s=Sum(LEAD_VALUE))["s"] or Decimal("0.00")
        won_val = won_leads_qs.aggregate(s=Sum(LEAD_VALUE))["s"] or Decimal("0.00")
        lost_val = lost_leads_qs.aggregate(s=Sum(LEAD_VALUE))["s"] or Decimal("0.00")

        def _pct(part: int, whole: int) -> int:
            return round((part / whole) * 100) if whole > 0 else 0

        summary_strip = {
            "total": {"count": total_count, "value_inr": str(total_val.quantize(Decimal("0.01"))), "pct": 100 if total_count > 0 else 0},
            "open": {"count": open_leads_qs.count(), "value_inr": str(pipeline_val.quantize(Decimal("0.01"))), "pct": _pct(open_leads_qs.count(), total_count)},
            "lost": {"count": lost_leads_qs.count(), "value_inr": str(lost_val.quantize(Decimal("0.01"))), "pct": _pct(lost_leads_qs.count(), lost_leads_qs.count() + won_leads_qs.count())},
            "won": {"count": won_leads_qs.count(), "value_inr": str(won_val.quantize(Decimal("0.01"))), "pct": _pct(won_leads_qs.count(), lost_leads_qs.count() + won_leads_qs.count())},
        }

        pending_fu = followups_qs.filter(status__in=[FollowUp.STATUS_PENDING, FollowUp.STATUS_RESCHEDULED])
        overdue_fu = pending_fu.filter(due_date__lt=today)
        due_today_fu = pending_fu.filter(due_date=today)

        open_receivables = total_of(money_by_company(base_leads_qs, all_collections_qs, invoices_qs), "due")
        collected_sales = collections_qs.aggregate(s=Sum("amount_inr"))["s"] or Decimal("0.00")

        stage_breakdown = []
        for stage_val, stage_label in Lead.STAGE_CHOICES:
            s_qs = (
                won_leads_qs if stage_val == Lead.STAGE_WON
                else lost_leads_qs if stage_val == Lead.STAGE_LOST
                else leads_qs.filter(stage=stage_val)
            )
            val = s_qs.aggregate(s=Sum(LEAD_VALUE))["s"] or Decimal("0.00")
            stage_breakdown.append({
                "stage": stage_val,
                "label": stage_label,
                "count": s_qs.count(),
                "value_inr": str(val.quantize(Decimal("0.01"))),
            })

        source_breakdown = []
        source_wise_series = []
        for src_val in _source_names(leads_qs):
            src_label = src_val
            src_qs = leads_qs.filter(source=src_val)
            if src_qs.exists():
                s_val = src_qs.aggregate(s=Sum(LEAD_VALUE))["s"] or Decimal("0.00")
                w_qs = src_qs.filter(stage=Lead.STAGE_WON)
                w_val = w_qs.aggregate(s=Sum(LEAD_VALUE))["s"] or Decimal("0.00")
                source_breakdown.append({
                    "source": src_val,
                    "label": src_label,
                    "count": src_qs.count(),
                    "value_inr": str(s_val.quantize(Decimal("0.01"))),
                })
                source_wise_series.append({
                    "source": src_val,
                    "label": src_label,
                    "lead_count": src_qs.count(),
                    "lead_amount": float(s_val.quantize(Decimal("0.01"))),
                    "won_count": w_qs.count(),
                    "won_amount": float(w_val.quantize(Decimal("0.01"))),
                })

        # Daily time-series over the active window (7-day window ending at d_to or today)
        anchor_end = d_to or today
        anchor_start = d_from or (anchor_end - timedelta(days=6))
        if (anchor_end - anchor_start).days > 30:
            anchor_start = anchor_end - timedelta(days=29)
        if anchor_start > anchor_end:
            anchor_start = anchor_end - timedelta(days=6)

        daily_buckets = {}
        cursor_day = anchor_start
        while cursor_day <= anchor_end:
            daily_buckets[cursor_day] = {
                "date": cursor_day.isoformat(),
                "label": cursor_day.strftime("%d %b"),
                "lead_count": 0,
                "lead_amount": 0.0,
                "won_count": 0,
                "won_amount": 0.0,
            }
            cursor_day += timedelta(days=1)

        for ld in leads_qs:
            ld_day = timezone.localtime(ld.created_at).date() if timezone.is_aware(ld.created_at) else ld.created_at.date()
            if ld_day in daily_buckets:
                b = daily_buckets[ld_day]
                amt = float(ld.value_inr or 0)
                b["lead_count"] += 1
                b["lead_amount"] = round(b["lead_amount"] + amt, 2)
                if ld.stage == Lead.STAGE_WON:
                    b["won_count"] += 1
                    b["won_amount"] = round(b["won_amount"] + amt, 2)

        daily_timeline = [daily_buckets[k] for k in sorted(daily_buckets.keys())]

        # Salesperson performance & contribution
        sp_map = {}
        for ld in leads_qs:
            uid = ld.assigned_to_id or 0
            uname = (ld.assigned_to.get_full_name() or ld.assigned_to.username) if ld.assigned_to else "Unassigned"
            if uid not in sp_map:
                sp_map[uid] = {
                    "user_id": uid,
                    "name": uname,
                    "total_leads": 0,
                    "won_count": 0,
                    "won_amount": 0.0,
                    "open_amount": 0.0,
                }
            rec = sp_map[uid]
            rec["total_leads"] += 1
            amt = float(ld.value_inr or 0)
            if ld.stage == Lead.STAGE_WON:
                rec["won_count"] += 1
                rec["won_amount"] = round(rec["won_amount"] + amt, 2)
            elif ld.stage != Lead.STAGE_LOST:
                rec["open_amount"] = round(rec["open_amount"] + amt, 2)

        total_won_amt_f = sum(r["won_amount"] for r in sp_map.values())
        total_won_cnt_f = sum(r["won_count"] for r in sp_map.values())
        salesperson_performance = []
        for rec in sorted(sp_map.values(), key=lambda x: (-x["won_amount"], -x["total_leads"])):
            rec["amount_share_pct"] = round((rec["won_amount"] / total_won_amt_f) * 100) if total_won_amt_f > 0 else 0
            rec["won_count_share_pct"] = round((rec["won_count"] / total_won_cnt_f) * 100) if total_won_cnt_f > 0 else 0
            salesperson_performance.append(rec)

        # Same rule as the Activity page: a salesperson sees only their own work, the Owner sees everyone's.
        my_logs_qs = activity_for(user, AuditLog.objects.select_related("actor").order_by("-timestamp", "-id"))
        actor_logs_count = AuditLog.objects.filter(actor=request.user).count()

        # --- Tabbed Operational & Breakdown Reports ---
        fu_report_qs = followups_qs
        if assigned_to_filter:
            fu_report_qs = fu_report_qs.filter(assigned_to_id=assigned_to_filter)
        if d_from:
            fu_report_qs = fu_report_qs.filter(due_date__gte=d_from)
        if d_to:
            fu_report_qs = fu_report_qs.filter(due_date__lte=d_to)

        fu_person_map = {}
        for f in fu_report_qs:
            uid = f.assigned_to_id or 0
            uname = (f.assigned_to.get_full_name() or f.assigned_to.username) if f.assigned_to else "Unassigned"
            row = fu_person_map.setdefault(
                uid,
                {"user_id": uid, "name": uname, "total": 0, "open": 0, "completed": 0, "today": 0, "overdue": 0, "upcoming": 0},
            )
            row["total"] += 1
            if f.status in (FollowUp.STATUS_PENDING, FollowUp.STATUS_RESCHEDULED):
                row["open"] += 1
                if f.due_date < today:
                    row["overdue"] += 1
                elif f.due_date == today:
                    row["today"] += 1
                else:
                    row["upcoming"] += 1
            elif f.status == FollowUp.STATUS_COMPLETED:
                row["completed"] += 1
        followup_by_person = sorted(fu_person_map.values(), key=lambda r: (-r["overdue"], -r["total"]))

        act_logs_qs = activity_for(user, AuditLog.objects.select_related("actor").filter(module__in=["sales_crm", "sales", "masters"]))
        if d_from:
            act_logs_qs = act_logs_qs.filter(timestamp__date__gte=d_from)
        if d_to:
            act_logs_qs = act_logs_qs.filter(timestamp__date__lte=d_to)
        if assigned_to_filter:
            act_logs_qs = act_logs_qs.filter(actor_id=assigned_to_filter)

        act_person_map = {}
        for lg in act_logs_qs:
            uid = lg.actor_id or 0
            uname = (lg.actor.get_full_name() or lg.actor.username) if lg.actor else (lg.actor_username or "System")
            row = act_person_map.setdefault(
                uid,
                {
                    "user_id": uid,
                    "name": uname,
                    "total_actions": 0,
                    "lead_updates": 0,
                    "followups_done": 0,
                    "field_notes": 0,
                    "payments_logged": 0,
                },
            )
            row["total_actions"] += 1
            act_up = lg.action.upper()
            if "LEAD" in act_up:
                row["lead_updates"] += 1
            elif "COMPLETE_FOLLOWUP" in act_up:
                row["followups_done"] += 1
            elif "PAYMENT" in act_up:
                row["payments_logged"] += 1
            elif lg.entity_type == "SalesActivity":
                row["field_notes"] += 1
        activity_by_person = sorted(act_person_map.values(), key=lambda r: -r["total_actions"])

        aging_buckets = [
            {"bucket": "0–7 Days", "min_d": 0, "max_d": 7, "count": 0, "value_inr": 0.0},
            {"bucket": "8–15 Days", "min_d": 8, "max_d": 15, "count": 0, "value_inr": 0.0},
            {"bucket": "16–30 Days", "min_d": 16, "max_d": 30, "count": 0, "value_inr": 0.0},
            {"bucket": "30+ Days", "min_d": 31, "max_d": 99999, "count": 0, "value_inr": 0.0},
        ]
        for ld in open_leads_qs:
            ld_day = timezone.localtime(ld.created_at).date() if timezone.is_aware(ld.created_at) else ld.created_at.date()
            age_days = max(0, (today - ld_day).days)
            for b in aging_buckets:
                if b["min_d"] <= age_days <= b["max_d"]:
                    b["count"] += 1
                    b["value_inr"] = round(b["value_inr"] + float(ld.value_inr or 0), 2)
                    break
        open_leads_aging = [
            {"bucket": b["bucket"], "count": b["count"], "value_inr": str(Decimal(str(b["value_inr"])).quantize(Decimal("0.01")))}
            for b in aging_buckets
        ]

        lost_map = {}
        for ld in lost_leads_qs:
            rsn = (ld.lost_reason or "").strip() or "Reason not specified"
            row = lost_map.setdefault(rsn, {"reason": rsn, "count": 0, "value_inr": Decimal("0.00")})
            row["count"] += 1
            row["value_inr"] += ld.value_inr or Decimal("0.00")
        lost_reasons = [
            {"reason": r["reason"], "count": r["count"], "value_inr": str(r["value_inr"].quantize(Decimal("0.01")))}
            for r in sorted(lost_map.values(), key=lambda x: (-x["count"], -x["value_inr"]))
        ]

        prod_map = {}
        for ld in leads_qs:
            val = ld.value_inr or Decimal("0.00")
            lines = [(line.product, line.price_inr * line.quantity) for line in ld.product_lines.all()]
            if not lines and ld.product_id:
                lines = [(ld.product, ld.product.base_selling_price_inr * ld.quantity)]
            product_values = {}
            for product, base_value in lines:
                product_id = product.id if product else 0
                details = product_values.setdefault(
                    product_id,
                    {"product": product, "base_value": Decimal("0.00")},
                )
                details["base_value"] += base_value
            if not product_values:
                product_values = {0: {"product": None, "base_value": Decimal("0.00")}}

            base_total = sum((details["base_value"] for details in product_values.values()), Decimal("0.00"))
            allocated = {}
            remaining_value = val
            product_ids = list(product_values)
            for index, product_id in enumerate(product_ids):
                if index == len(product_ids) - 1:
                    product_value = remaining_value
                elif base_total > 0:
                    product_value = (val * product_values[product_id]["base_value"] / base_total).quantize(Decimal("0.01"))
                    remaining_value -= product_value
                else:
                    product_value = (val / len(product_ids)).quantize(Decimal("0.01"))
                    remaining_value -= product_value
                allocated[product_id] = product_value

            for product_id, details in product_values.items():
                product = details["product"]
                row = prod_map.setdefault(
                    product_id,
                    {
                        "product_id": product_id,
                        "code": product.code if product else "CUSTOM",
                        "name": product.name if product else "Custom / Unlisted Enquiry",
                        "category": product.category if product else "Custom",
                        "total": 0,
                        "open": 0,
                        "won": 0,
                        "lost": 0,
                        "won_value_inr": Decimal("0.00"),
                        "pipeline_value_inr": Decimal("0.00"),
                    },
                )
                row["total"] += 1
                if ld.stage == Lead.STAGE_WON:
                    row["won"] += 1
                    row["won_value_inr"] += allocated[product_id]
                elif ld.stage == Lead.STAGE_LOST:
                    row["lost"] += 1
                else:
                    row["open"] += 1
                    row["pipeline_value_inr"] += allocated[product_id]
        product_wise = [
            {
                **r,
                "won_value_inr": str(r["won_value_inr"].quantize(Decimal("0.01"))),
                "pipeline_value_inr": str(r["pipeline_value_inr"].quantize(Decimal("0.01"))),
            }
            for r in sorted(prod_map.values(), key=lambda x: (-x["total"], -x["won_value_inr"]))
        ]

        city_map = {}
        for ld in leads_qs:
            city_name = (ld.company.city if ld.company else "") or "Unspecified"
            row = city_map.setdefault(
                city_name,
                {
                    "city": city_name,
                    "total": 0,
                    "open": 0,
                    "won": 0,
                    "lost": 0,
                    "won_value_inr": Decimal("0.00"),
                    "pipeline_value_inr": Decimal("0.00"),
                },
            )
            row["total"] += 1
            val = ld.value_inr or Decimal("0.00")
            if ld.stage == Lead.STAGE_WON:
                row["won"] += 1
                row["won_value_inr"] += val
            elif ld.stage == Lead.STAGE_LOST:
                row["lost"] += 1
            else:
                row["open"] += 1
                row["pipeline_value_inr"] += val
        city_wise = [
            {
                **r,
                "won_value_inr": str(r["won_value_inr"].quantize(Decimal("0.01"))),
                "pipeline_value_inr": str(r["pipeline_value_inr"].quantize(Decimal("0.01"))),
            }
            for r in sorted(city_map.values(), key=lambda x: (-x["total"], -x["won_value_inr"]))
        ]

        seg_wise = []
        for seg_val, seg_label in Customer.COMPANY_TYPE_CHOICES:
            sq = leads_qs.filter(company_type=seg_val)
            w_sq = sq.filter(stage=Lead.STAGE_WON)
            o_sq = sq.exclude(stage__in=[Lead.STAGE_WON, Lead.STAGE_LOST])
            l_sq = sq.filter(stage=Lead.STAGE_LOST)
            w_val = w_sq.aggregate(s=Sum(LEAD_VALUE))["s"] or Decimal("0.00")
            p_val = o_sq.aggregate(s=Sum(LEAD_VALUE))["s"] or Decimal("0.00")
            seg_wise.append({
                "segment": seg_label,
                "total": sq.count(),
                "open": o_sq.count(),
                "won": w_sq.count(),
                "lost": l_sq.count(),
                "won_value_inr": str(w_val.quantize(Decimal("0.01"))),
                "pipeline_value_inr": str(p_val.quantize(Decimal("0.01"))),
            })

        upcoming_followups = pending_fu.order_by("due_date", "due_time")[:8]
        hot_leads = open_leads_qs.filter(priority__in=["Urgent", "High"]).order_by(LEAD_VALUE.desc())[:6]
        if not hot_leads:
            hot_leads = open_leads_qs[:6]

        salespeople_opts = [
            {"id": u.id, "name": u.get_full_name() or u.username}
            for u in (
                User.objects.filter(is_active=True, groups__name=ROLE_SALES).distinct().order_by("id")
                if sees_all_sales(user)
                else User.objects.filter(pk=user.pk)
            )
        ]
        company_opts = [
            {"id": c.id, "name": c.name, "company_type": c.company_type}
            for c in Customer.objects.filter(is_active=True).order_by("name")
        ]
        owner_view = sees_all_sales(user)
        if not owner_view:
            # These compare people, so only the Owner gets them.
            followup_by_person, activity_by_person = [], []

        recent_logs = list(my_logs_qs[:10])
        fu_ids = [int(r.entity_id) for r in recent_logs if r.entity_type == "FollowUp" and str(r.entity_id).isdigit()]
        log_context = {"request": request, "followup_leads": {
            str(fid): lead_id
            for fid, lead_id in FollowUp.objects.filter(id__in=fu_ids, lead__isnull=False).values_list("id", "lead_id")
        }}

        return Response({
            "effective_today": today.isoformat(),
            "filters": {
                "date_range": date_range,
                "date_from": d_from.isoformat() if d_from else None,
                "date_to": d_to.isoformat() if d_to else None,
                "source": source_filter,
                "company_type": company_type_filter,
                "assigned_to": assigned_to_filter,
                "company": company_filter,
                "stage": stage_filter,
            },
            "filter_options": {
                "sources": LeadSource.active_names(),
                "stages": [s[0] for s in Lead.STAGE_CHOICES],
                "salespeople": salespeople_opts,
                "companies": company_opts,
            },
            "summary_strip": summary_strip,
            "series": {
                "daily_timeline": daily_timeline,
                "source_wise": source_wise_series,
                "salesperson_performance": salesperson_performance,
            },
            "reports": {
                "followup_by_person": followup_by_person,
                "activity_by_person": activity_by_person,
                "open_leads_aging": open_leads_aging,
                "lost_reasons": lost_reasons,
                "product_wise": product_wise,
                "city_wise": city_wise,
                "segment_wise": seg_wise,
            },
            "kpis": {
                "total_leads": total_count,
                "open_leads": open_leads_qs.count(),
                "won_leads": won_leads_qs.count(),
                "pipeline_value_inr": str(pipeline_val.quantize(Decimal("0.01"))),
                "won_value_inr": str(won_val.quantize(Decimal("0.01"))),
                "total_companies": companies_qs.count(),
                "domestic_companies": companies_qs.filter(company_type=Customer.COMPANY_TYPE_DOMESTIC).count(),
                "industrial_companies": companies_qs.filter(company_type=Customer.COMPANY_TYPE_INDUSTRIAL).count(),
                "total_contacts": contacts_qs.count(),
                "pending_followups": pending_fu.count(),
                "overdue_followups": overdue_fu.count(),
                "due_today_followups": due_today_fu.count(),
                "active_products": products_qs.count(),
                "sales_collections_inr": str(collected_sales.quantize(Decimal("0.01"))),
                "open_receivables_inr": str(open_receivables.quantize(Decimal("0.01"))),
                "my_logs_count": actor_logs_count,
                "open_tasks": tasks_for(user, SalesTask.objects.all()).exclude(status=SalesTask.STATUS_DONE).count(),
            },
            "stage_breakdown": stage_breakdown,
            "source_breakdown": source_breakdown,
            "upcoming_followups": FollowUpSerializer(upcoming_followups, many=True).data,
            "hot_leads": LeadSerializer(hot_leads, many=True).data,
            "recent_logs": AuditLogSerializer(recent_logs, many=True, context=log_context).data,
            "today": _dashboard_today(user, today),
        })


class SalesTaskViewSet(viewsets.ModelViewSet):
    queryset = (
        SalesTask.objects.select_related("lead", "company", "assignee", "reporter")
        .prefetch_related("comments__author")
        .all()
    )
    serializer_class = SalesTaskSerializer
    permission_classes = [RoleRequiredPermission]
    allowed_roles = [ROLE_OWNER, ROLE_SALES]
    read_roles = [ROLE_OWNER, ROLE_SALES]
    filterset_fields = ["status", "task_type", "priority", "lead", "company", "assignee"]
    search_fields = ["task_key", "title", "description", "labels", "lead__lead_code", "company__name"]

    def get_queryset(self):
        return tasks_for(self.request.user, super().get_queryset())

    def perform_create(self, serializer):
        _check_assignee(self.request.user, serializer.validated_data.get("assignee"), "tasks", "assignee")
        with transaction.atomic():
            extra = {
                "task_key": _next_task_key(),
                "reporter": self.request.user,
                "is_demo": False,
            }
            if not serializer.validated_data.get("assignee"):
                extra["assignee"] = self.request.user
            if serializer.validated_data.get("status") == SalesTask.STATUS_DONE:
                extra["completed_at"] = timezone.now()
            task = serializer.save(**extra)
            log_audit(
                actor=self.request.user,
                module="sales_crm",
                entity_type="SalesTask",
                entity_id=task.id,
                entity_label=f"{task.task_key} — {task.title}",
                action="CREATE_TASK",
                new_state=f"{task.status} ({task.priority})",
                is_demo=False,
            )

    def perform_update(self, serializer):
        new_owner = serializer.validated_data.get("assignee")
        if new_owner != serializer.instance.assignee:
            _check_assignee(self.request.user, new_owner, "tasks", "assignee")
        prev_status = serializer.instance.status
        new_status = serializer.validated_data.get("status", prev_status)
        extra = {}
        if new_status == SalesTask.STATUS_DONE and not serializer.instance.completed_at:
            extra["completed_at"] = timezone.now()
        elif new_status != SalesTask.STATUS_DONE:
            extra["completed_at"] = None
        task = serializer.save(**extra)
        log_audit(
            actor=self.request.user,
            module="sales_crm",
            entity_type="SalesTask",
            entity_id=task.id,
            entity_label=f"{task.task_key} — {task.title}",
            action="UPDATE_TASK",
            previous_state=prev_status,
            new_state=task.status,
            is_demo=False,
        )

    @action(detail=True, methods=["post"])
    def move_status(self, request, pk=None):
        task = self.get_object()
        new_status = request.data.get("status")
        valid = {c[0] for c in SalesTask.STATUS_CHOICES}
        if new_status not in valid:
            raise ValidationError({"status": f"Status must be one of: {', '.join(sorted(valid))}."})
        prev_status = task.status
        task.status = new_status
        task.completed_at = timezone.now() if new_status == SalesTask.STATUS_DONE else None
        task.save()
        log_audit(
            actor=request.user,
            module="sales_crm",
            entity_type="SalesTask",
            entity_id=task.id,
            entity_label=f"{task.task_key} — {task.title}",
            action="MOVE_TASK_STATUS",
            previous_state=prev_status,
            new_state=new_status,
            is_demo=False,
        )
        return Response(SalesTaskSerializer(task).data)

    @action(detail=True, methods=["post"])
    def add_comment(self, request, pk=None):
        task = self.get_object()
        body = (request.data.get("body") or "").strip()
        if not body:
            raise ValidationError({"body": "Comment text is required."})
        SalesTaskComment.objects.create(task=task, author=request.user, body=body, is_demo=False)
        log_audit(
            actor=request.user,
            module="sales_crm",
            entity_type="SalesTask",
            entity_id=task.id,
            entity_label=f"{task.task_key} — {task.title}",
            action="COMMENT_TASK",
            new_state=body[:100],
            is_demo=False,
        )
        task = self.get_queryset().get(pk=task.pk)
        return Response(SalesTaskSerializer(task).data, status=status.HTTP_201_CREATED)

    @action(detail=True, methods=["post"])
    def update_checklist(self, request, pk=None):
        task = self.get_object()
        checklist = request.data.get("checklist")
        if not isinstance(checklist, list):
            raise ValidationError({"checklist": "Checklist must be a list of items."})
        task.checklist = checklist
        task.save(update_fields=["checklist", "updated_at"])
        return Response(SalesTaskSerializer(task).data)



def _source_names(leads_qs):
    """Active sources plus any older value still used by these leads, so nothing drops off the charts."""
    names = LeadSource.active_names()
    used = set(leads_qs.values_list("source", flat=True).distinct())
    return names + sorted(n for n in used - set(names) if n)


class LeadSourceViewSet(viewsets.ModelViewSet):
    """Lead sources. Sales and the Owner add sources from the lead form; only the Owner renames or retires one."""

    queryset = LeadSource.objects.all()
    serializer_class = LeadSourceSerializer
    permission_classes = [RoleRequiredPermission]
    allowed_roles = [ROLE_OWNER, ROLE_SALES]
    action_roles = {
        "update": [ROLE_OWNER],
        "partial_update": [ROLE_OWNER],
        "destroy": [ROLE_OWNER],
    }
    http_method_names = ["get", "post", "patch", "head", "options"]

    def get_queryset(self):
        qs = super().get_queryset()
        if self.request.query_params.get("all") != "1":
            qs = qs.filter(is_active=True)
        return qs

    def perform_create(self, serializer):
        source = serializer.save(created_by=self.request.user)
        log_audit(
            actor=self.request.user,
            module="sales_crm",
            entity_type="LeadSource",
            entity_id=source.id,
            entity_label=source.name,
            action="CREATE_LEAD_SOURCE",
            new_state="Active",
            is_demo=False,
        )
