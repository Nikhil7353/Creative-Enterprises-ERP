"""Design department API: /api/design/..."""

import math
import re
from datetime import date
from decimal import Decimal, InvalidOperation

from django.contrib.auth.models import User
from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import transaction
from django.db.models import Count, Max, Q
from django.http import FileResponse, Http404
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import status
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView

from core.models import ROLE_DESIGN, ROLE_OWNER, ROLE_SALES, get_effective_today
from core.permissions import require_roles
from core.services import log_audit
from masters.models import Item, StoreLocation, Unit
from sales.models import BOM, Lead
from sales.scoping import leads_for

from . import calc, services
from .models import VIEWABLE, DesignFile, DesignJob, DesignRevision, extension
from .serializers import bom_data, bom_row, days_left, file_data, iso, job_detail, job_row, material_data
from .services import audit, check_open, display_name, is_designer, is_owner, jobs_for

DesignTeam = require_roles(ROLE_DESIGN)  # the Owner is always included
Everyone = require_roles(ROLE_DESIGN, ROLE_SALES)
OwnerOnly = require_roles(ROLE_OWNER)
SalesTeam = require_roles(ROLE_SALES)

JOB_QUERY = DesignJob.objects.select_related(
    "designer", "requested_by", "sales_order", "lead__assigned_to", "lead__created_by"
).prefetch_related("revisions__files", "revisions__created_by", "files__uploaded_by")


def get_job(user, pk, lock=False) -> DesignJob:
    qs = jobs_for(user)
    if lock:
        # Lock the row itself; the visibility filter may join other tables.
        get_object_or_404(qs, pk=pk)
        return DesignJob.objects.select_for_update().get(pk=pk)
    return get_object_or_404(qs, pk=pk)


def detail(job, user, code=status.HTTP_200_OK) -> Response:
    return Response(job_detail(JOB_QUERY.get(pk=job.pk), user), status=code)


def text(data, key, limit=1000) -> str:
    return str(data.get(key) or "").strip()[:limit]


def need_reason(data, message) -> str:
    reason = text(data, "reason")
    if len(reason) < 5:
        raise ValidationError({"reason": message})
    return reason


# ---------------------------------------------------------------- jobs


class JobsView(APIView):
    permission_classes = [Everyone]

    def get(self, request):
        qs = jobs_for(request.user, JOB_QUERY)
        if (lead := request.query_params.get("lead") or "").isdigit():
            qs = qs.filter(lead_id=int(lead))
        return Response([job_row(j) for j in qs])


class WonLeadsView(APIView):
    """Won leads with no design job yet: those won before the Design module existed."""

    permission_classes = [SalesTeam]

    def get(self, request):
        leads = leads_for(request.user, Lead.objects.filter(stage=Lead.STAGE_WON, design_jobs__isnull=True)).select_related("company")
        return Response([
            {"id": ld.id, "lead_code": ld.lead_code, "title": ld.title, "customer_name": ld.company.name if ld.company else ld.company_name}
            for ld in leads.order_by("-actual_close_date", "-id")[:200]
        ])

    @transaction.atomic
    def post(self, request):
        pk = request.data.get("lead")
        lead = get_object_or_404(leads_for(request.user, Lead.objects.all()), pk=pk if str(pk).isdigit() else 0)
        Lead.objects.select_for_update().get(pk=lead.pk)
        if lead.stage != Lead.STAGE_WON:
            raise ValidationError({"lead": "Only a won lead goes to Design."})
        if lead.design_jobs.exists():
            raise ValidationError({"lead": "This lead already has a design job."})
        jobs = services.open_jobs_for_lead(lead, request.user)
        return Response([job_row(j) for j in jobs], status=status.HTTP_201_CREATED)


class JobView(APIView):
    permission_classes = [Everyone]
    TEXT_FIELDS = {"title": 200, "dimensions": 200, "load_capacity": 120, "material": 160, "finish": 160, "wheel_details": 200, "brief": 4000}

    def get(self, request, pk):
        return detail(get_job(request.user, pk), request.user)

    @transaction.atomic
    def patch(self, request, pk):
        job, data = get_job(request.user, pk, lock=True), request.data
        if job.status in DesignJob.DONE and not set(data) <= {"designer"}:
            raise ValidationError({"detail": "This design is finished. Add a new drawing version to change it."})
        changed = []
        for field, limit in self.TEXT_FIELDS.items():
            if field in data:
                value = text(data, field, limit)
                if field == "title" and not value:
                    raise ValidationError({"title": "Enter what is being made."})
                if value != getattr(job, field):
                    changed.append(field)
                    setattr(job, field, value)
        if "due_date" in data:
            raw = data.get("due_date")
            try:
                due = date.fromisoformat(str(raw)) if raw else None
            except ValueError:
                raise ValidationError({"due_date": "Use a valid date."}) from None
            if due != job.due_date:
                changed.append("due_date")
                job.due_date = due
        if "priority" in data:
            if data["priority"] not in dict(DesignJob.PRIORITY_CHOICES):
                raise ValidationError({"priority": "Choose Normal, High or Urgent."})
            if data["priority"] != job.priority:
                changed.append("priority")
                job.priority = data["priority"]
        if "quantity" in data:
            quantity = number(data["quantity"], "quantity", low=0.001, high=1_000_000)
            if job.sales_order_id and Decimal(str(quantity)) != job.quantity:
                raise ValidationError({"quantity": "The quantity comes from the sales order."})
            if Decimal(str(quantity)) != job.quantity:
                changed.append("quantity")
                job.quantity = Decimal(str(quantity))
        old_designer = job.designer
        if "designer" in data:
            if not is_owner(request.user):
                raise PermissionDenied("Only the Owner gives a job to a designer.")
            job.designer = None
            if data["designer"]:
                job.designer = User.objects.filter(pk=data["designer"], is_active=True, groups__name=ROLE_DESIGN).first()
                if not job.designer:
                    raise ValidationError({"designer": "Choose an active user with the Design role."})
        job.save()
        if changed:
            audit(request.user, job, "UPDATE_DESIGN_BRIEF", after=", ".join(changed))
            if job.designer_id != request.user.id:
                names = ", ".join(f.replace("_", " ") for f in changed)
                services.notify_designer(job, f"{job.job_code}: details changed", f"{display_name(request.user)} changed {names} on {job.title}.")
        if job.designer_id and (old_designer.id if old_designer else None) != job.designer_id:
            audit(request.user, job, "ASSIGN_DESIGN_JOB", before=display_name(old_designer), after=display_name(job.designer))
            services.notify_designer(job, f"{job.job_code} is yours", f"{job.title} for {job.customer_name}.")
        return detail(job, request.user)


class JobStartView(APIView):
    permission_classes = [DesignTeam]

    @transaction.atomic
    def post(self, request, pk):
        job = get_job(request.user, pk, lock=True)
        check_open(job)
        services.begin_work(job, request.user)
        services.refresh_status(job)
        return detail(job, request.user)


class JobSkipView(APIView):
    """A standard product that needs no new drawing: Production uses the product's own BOM."""

    permission_classes = [DesignTeam]

    @transaction.atomic
    def post(self, request, pk):
        job = get_job(request.user, pk, lock=True)
        reopen = request.data.get("reopen") is True
        before = job.status
        if reopen:
            job.skipped, job.skip_reason = False, ""
        else:
            check_open(job)
            if job.revisions.exists() or job.boms.exists():
                raise ValidationError({"detail": "This job already has a drawing or a BOM."})
            job.skipped, job.skip_reason = True, need_reason(request.data, "Say why no design is needed (at least 5 characters).")[:255]
        job.save()
        services.refresh_status(job)
        audit(request.user, job, "REOPEN_DESIGN_JOB" if reopen else "SKIP_DESIGN", before=before, after=job.status, reason=job.skip_reason)
        if not reopen:
            services.notify_owner(job, f"{job.job_code}: no design needed", f"{display_name(request.user)}: {job.skip_reason}")
        return detail(job, request.user)


# ---------------------------------------------------------------- files


def save_files(request, job, revision=None) -> list[DesignFile]:
    uploads = request.FILES.getlist("files")
    if not uploads:
        raise ValidationError({"files": "Choose at least one file."})
    if len(uploads) > 10:
        raise ValidationError({"files": "Upload up to 10 files at a time."})
    saved = []
    for upload in uploads:
        entry = DesignFile(
            job=job, revision=revision, file=upload, name=re.sub(r"[\x00-\x1f\\/]", "_", upload.name)[-200:], size=upload.size, uploaded_by=request.user,
        )
        try:
            entry.full_clean(exclude=["job", "revision", "uploaded_by"])
        except DjangoValidationError as exc:
            raise ValidationError({"files": [f"{upload.name}: {m}" for m in exc.messages]}) from exc
        saved.append(entry)
    for entry in saved:
        entry.save()
    return saved


class JobFilesView(APIView):
    """Photos and sketches that show what the customer wants."""

    permission_classes = [Everyone]

    @transaction.atomic
    def post(self, request, pk):
        job = get_job(request.user, pk, lock=True)
        check_open(job)
        files = save_files(request, job)
        if job.designer_id != request.user.id:
            services.notify_designer(job, f"{job.job_code}: new reference file", f"{display_name(request.user)} added {', '.join(f.name for f in files)}.")
        return detail(job, request.user, status.HTTP_201_CREATED)


class FileView(APIView):
    """Drawings are private, so they are read through this login check and never from a public link."""

    permission_classes = [Everyone]

    def _file(self, request, pk) -> DesignFile:
        return get_object_or_404(DesignFile.objects.select_related("job", "revision").filter(job__in=jobs_for(request.user)), pk=pk)

    def get(self, request, pk):
        entry = self._file(request, pk)
        try:
            handle = entry.file.open("rb")
        except FileNotFoundError:
            raise Http404("This file is no longer on the server. Please upload it again.") from None
        content_type = VIEWABLE.get(extension(entry.name), "application/octet-stream")
        response = FileResponse(handle, as_attachment=not entry.viewable, filename=entry.name, content_type=content_type)
        response["X-Content-Type-Options"] = "nosniff"
        response["Cache-Control"] = "private, no-store"
        return response

    @transaction.atomic
    def delete(self, request, pk):
        entry = self._file(request, pk)
        if entry.revision_id:
            if entry.revision.status != DesignRevision.STATUS_DRAFT:
                raise ValidationError({"detail": "A drawing that was sent for approval can't be changed. Add a new version."})
            if not (is_owner(request.user) or is_designer(request.user)):
                raise PermissionDenied("Only the designer can remove a drawing.")
        elif entry.uploaded_by_id != request.user.id and not is_owner(request.user):
            raise PermissionDenied("Only the person who added this file, or the Owner, can remove it.")
        job = entry.job
        stored = entry.file
        audit(request.user, job, "DELETE_DESIGN_FILE", before=entry.name)
        entry.delete()
        transaction.on_commit(lambda: stored.delete(save=False))
        return detail(job, request.user)


# ---------------------------------------------------------------- drawing versions


class RevisionsView(APIView):
    """Upload the next drawing version. While it is still a draft, more files go into the same version."""

    permission_classes = [DesignTeam]

    @transaction.atomic
    def post(self, request, pk):
        job = get_job(request.user, pk, lock=True)
        check_open(job)
        last = services.latest_revision(job)
        if last and last.status == DesignRevision.STATUS_WITH_OWNER:
            raise ValidationError({"detail": f"{last.label} is with the Owner. Take it back first to change it."})
        if last and last.status == DesignRevision.STATUS_WITH_CUSTOMER:
            raise ValidationError({"detail": f"{last.label} is with the customer. Wait for their answer."})
        bom = services.latest_bom(job)
        if bom and bom.status == BOM.STATUS_WITH_OWNER:
            raise ValidationError({"detail": "The BOM is with the Owner. Take it back before changing the drawing."})
        if last and last.status == DesignRevision.STATUS_DRAFT:
            revision = last
        else:
            revision = DesignRevision.objects.create(job=job, number=(last.number if last else 0) + 1, created_by=request.user)
        if "note" in request.data:
            revision.note = text(request.data, "note", 2000)
            revision.save(update_fields=["note"])
        save_files(request, job, revision)
        services.begin_work(job, request.user)
        services.refresh_status(job)
        audit(request.user, job, "UPLOAD_DRAWING", after=revision.label)
        if str(request.data.get("submit") or "").lower() == "true":
            submit_revision(revision, job, request.user)
        return detail(job, request.user, status.HTTP_201_CREATED)


def submit_revision(revision, job, user):
    if revision.status != DesignRevision.STATUS_DRAFT:
        raise ValidationError({"detail": f"{revision.label} was already sent."})
    if not revision.files.exists():
        raise ValidationError({"detail": "Add the drawing file first."})
    revision.status, revision.submitted_at = DesignRevision.STATUS_WITH_OWNER, timezone.now()
    revision.save(update_fields=["status", "submitted_at"])
    services.refresh_status(job)
    audit(user, job, "SUBMIT_DRAWING", after=revision.label)
    services.notify_owner(job, f"Drawing to check: {job.job_code} {revision.label}", f"{job.title} for {job.customer_name}, from {display_name(user)}.")


class RevisionActionView(APIView):
    permission_classes = [Everyone]

    @transaction.atomic
    def post(self, request, pk, action):
        revision = get_object_or_404(DesignRevision.objects.filter(job__in=jobs_for(request.user)), pk=pk)
        job = DesignJob.objects.select_for_update().get(pk=revision.job_id)
        revision.refresh_from_db()
        revision.job = job
        check_open(job)
        if revision.number != services.latest_revision(job).number:
            raise ValidationError({"detail": "There is a newer version of this drawing."})
        getattr(self, action)(request, revision, job)
        services.refresh_status(job)
        return detail(job, request.user)

    @staticmethod
    def _expect(revision, expected, message):
        if revision.status != expected:
            raise ValidationError({"detail": f"{revision.label} {message} (it is: {revision.status})."})

    @staticmethod
    def _team(user, *, owner=False):
        if owner and not is_owner(user):
            raise PermissionDenied("Only the Owner can approve a drawing or send it back.")
        if not owner and not (is_owner(user) or is_designer(user)):
            raise PermissionDenied("Only the designer can do this.")

    def submit(self, request, revision, job):
        self._team(request.user)
        submit_revision(revision, job, request.user)

    def take_back(self, request, revision, job):
        self._team(request.user)
        self._expect(revision, DesignRevision.STATUS_WITH_OWNER, "is not with the Owner")
        revision.status, revision.submitted_at = DesignRevision.STATUS_DRAFT, None
        revision.save(update_fields=["status", "submitted_at"])
        audit(request.user, job, "TAKE_BACK_DRAWING", after=revision.label)

    def approve(self, request, revision, job):
        self._team(request.user, owner=True)
        self._expect(revision, DesignRevision.STATUS_WITH_OWNER, "is not waiting for you")
        self._owner_says(request, revision, job, DesignRevision.STATUS_WITH_CUSTOMER, "", "OWNER_APPROVE_DRAWING")
        services.notify_designer(job, f"{job.job_code} {revision.label}: approved by the Owner", f"Now waiting for {job.customer_name or 'the customer'}.")
        services.notify_sales(
            job, f"Send drawing to customer: {job.job_code} {revision.label}",
            f"{job.title} for {job.customer_name}. Send it to the customer, then record their answer here.",
        )

    def send_back(self, request, revision, job):
        self._team(request.user, owner=True)
        self._expect(revision, DesignRevision.STATUS_WITH_OWNER, "is not waiting for you")
        reason = need_reason(request.data, "Tell the designer what to change (at least 5 characters).")
        self._owner_says(request, revision, job, DesignRevision.STATUS_SENT_BACK, reason, "OWNER_SEND_BACK_DRAWING")
        services.notify_designer(job, f"{job.job_code} {revision.label}: changes needed", f"{display_name(request.user)}: {reason}", severity="warning")

    @staticmethod
    def _owner_says(request, revision, job, new_status, note, action):
        revision.status, revision.owner_by, revision.owner_at, revision.owner_note = new_status, request.user, timezone.now(), note
        revision.save(update_fields=["status", "owner_by", "owner_at", "owner_note"])
        audit(request.user, job, action, before=revision.label, after=new_status, reason=note)

    def customer(self, request, revision, job):
        """Sales (or the Owner) records what the customer answered."""
        if not is_owner(request.user) and not leads_for(request.user, Lead.objects.filter(pk=job.lead_id)).exists():
            raise PermissionDenied("Sales or the Owner records the customer's answer.")
        self._expect(revision, DesignRevision.STATUS_WITH_CUSTOMER, "is not with the customer")
        approved = request.data.get("approved")
        if approved not in (True, False):
            raise ValidationError({"approved": "Choose whether the customer approved it."})
        note = text(request.data, "reason") if approved else need_reason(request.data, "Write what the customer wants changed (at least 5 characters).")
        revision.status = DesignRevision.STATUS_APPROVED if approved else DesignRevision.STATUS_CUSTOMER_CHANGES
        revision.customer_by, revision.customer_at, revision.customer_note = request.user, timezone.now(), note
        revision.save(update_fields=["status", "customer_by", "customer_at", "customer_note"])
        audit(request.user, job, "CUSTOMER_APPROVED_DRAWING" if approved else "CUSTOMER_WANTS_CHANGES", before=revision.label, after=revision.status, reason=note)
        if approved:
            services.notify_designer(job, f"{job.job_code} {revision.label}: customer approved", "You can finish the BOM now and send it to the Owner.", tab="bom")
        else:
            services.notify_designer(job, f"{job.job_code} {revision.label}: customer wants changes", note, severity="warning")


class DrawingsView(APIView):
    """Every job's drawings, newest version first."""

    permission_classes = [Everyone]

    def get(self, request):
        rows = []
        for job in jobs_for(request.user, JOB_QUERY).filter(revisions__isnull=False).distinct():
            revisions = list(job.revisions.all())
            rows.append({
                "job": job.id, "job_code": job.job_code, "title": job.title, "customer_name": job.customer_name, "job_status": job.status,
                "designer_name": display_name(job.designer), "revisions": [
                    {
                        "id": r.id, "label": r.label, "status": r.status, "created_at": iso(r.created_at), "files": [file_data(f) for f in r.files.all()],
                    } for r in revisions
                ],
            })
        rows.sort(key=lambda r: r["revisions"][0]["created_at"], reverse=True)
        return Response(rows)


# ---------------------------------------------------------------- approvals and dashboard


class ApprovalsView(APIView):
    permission_classes = [Everyone]

    def get(self, request):
        visible = set(jobs_for(request.user).values_list("id", flat=True))
        owner = [r for r in services.waiting_for_owner() if r["job_id"] in visible]
        if not (is_owner(request.user) or is_designer(request.user)):
            owner = [r for r in owner if r["kind"] == "drawing"]
        now = timezone.now()
        customer = [
            {
                "id": r.id, "job_id": r.job_id, "job_code": r.job.job_code, "reference": r.label, "title": r.job.title,
                "customer_name": r.job.customer_name, "salesperson": display_name(services.salesperson(r.job)),
                "since": iso(r.owner_at), "waiting_hours": round((now - r.owner_at).total_seconds() / 3600, 1) if r.owner_at else 0,
            }
            for r in DesignRevision.objects.filter(status=DesignRevision.STATUS_WITH_CUSTOMER, job_id__in=visible, job__on_hold=False)
            .select_related("job__lead__assigned_to", "job__lead__created_by", "job__requested_by").order_by("owner_at")
        ]
        return Response({"owner": owner, "customer": customer})


class DashboardView(APIView):
    permission_classes = [DesignTeam]

    def get(self, request):
        jobs = list(jobs_for(request.user, JOB_QUERY))
        active = [j for j in jobs if j.status not in DesignJob.DONE and not j.on_hold]
        late = [j for j in active if (days_left(j) or 0) < 0]
        mine = [j for j in active if j.status in DesignJob.WITH_DESIGNER]
        far = 10**6

        def urgency(j):
            left = days_left(j)
            return ({"Urgent": 0, "High": 1}.get(j.priority, 2), far if left is None else left, j.id)

        month = get_effective_today().replace(day=1)
        return Response({
            "counts": {
                "new": sum(j.status == DesignJob.STATUS_NEW for j in active),
                "in_progress": sum(j.status in (DesignJob.STATUS_IN_PROGRESS, DesignJob.STATUS_CHANGES, DesignJob.STATUS_MAKE_BOM) for j in active),
                "waiting": sum(j.status in (DesignJob.STATUS_WITH_OWNER, DesignJob.STATUS_WITH_CUSTOMER, DesignJob.STATUS_BOM_WITH_OWNER) for j in active),
                "late": len(late), "on_hold": sum(j.on_hold for j in jobs),
                "ready_this_month": sum(1 for j in jobs if j.status == DesignJob.STATUS_READY and j.ready_at and timezone.localdate(j.ready_at) >= month),
                "active": len(active), "no_due_date": sum(j.due_date is None for j in active),
            },
            "stages": [{"status": s, "count": sum(j.status == s for j in active)} for s, _ in DesignJob.STATUS_CHOICES if s not in DesignJob.DONE],
            "to_do": [job_row(j) for j in sorted(mine, key=urgency)[:8]], "to_do_total": len(mine),
            "waiting": [job_row(j) for j in sorted((j for j in active if j not in mine), key=lambda j: j.updated_at)[:6]],
            "designers": User.objects.filter(is_active=True, groups__name=ROLE_DESIGN).count(),
        })


class DesignersView(APIView):
    permission_classes = [OwnerOnly]

    def get(self, request):
        users = User.objects.filter(is_active=True, groups__name=ROLE_DESIGN).order_by("first_name", "username")
        return Response([{"id": u.id, "name": display_name(u)} for u in users])


# ---------------------------------------------------------------- materials


def number(raw, field, low=0.0, high=1_000_000_000.0) -> float:
    try:
        value = float(Decimal(str(raw).strip() or "0"))
    except (InvalidOperation, ValueError):
        raise ValidationError({field: "Enter a number."}) from None
    if not math.isfinite(value) or value < low or value > high:
        raise ValidationError({field: f"Enter a number from {low:g} to {high:g}."})
    return value


NUMBER_FIELDS = {
    "size_a_mm": 100_000, "size_b_mm": 100_000, "thickness_mm": 1_000, "density_kg_m3": 25_000, "chart_weight": 10_000,
    "stock_length_mm": 100_000, "stock_width_mm": 100_000, "coat_microns": 2_000, "wastage_percent": 90,
}
CATEGORY = {
    calc.COUNT: Item.CATEGORY_HARDWARE, calc.POWDER: Item.CATEGORY_CONSUMABLE, calc.SHEET: Item.CATEGORY_MESH, calc.MESH: Item.CATEGORY_MESH,
}


def locked_items(ids=None) -> set[int]:
    """Materials on a BOM that is with the Owner or decided: their size must not move under it."""
    boms = BOM.objects.exclude(status=BOM.STATUS_DRAFT)
    qs = Item.objects.filter(bom_lines__bom__in=boms)
    return set((qs.filter(pk__in=ids) if ids else qs).values_list("pk", flat=True))


class MaterialsView(APIView):
    permission_classes = [DesignTeam]

    def get(self, request):
        owner, locked = is_owner(request.user), locked_items()
        items = list(Item.objects.select_related("unit").order_by("-is_active", "name"))
        stock = services.free_stock([i.id for i in items])
        return Response({
            "materials": [
                {**material_data(i, owner=owner), "free_stock": str(stock.get(i.id, Decimal("0"))), "size_locked": i.id in locked} for i in items
            ],
            "forms": [{"value": v, "label": label} for v, label in Item.FORM_CHOICES],
            "units": list(Unit.objects.values("code", "name")),
        })

    def post(self, request):
        return save_material(request, None)


class MaterialView(APIView):
    permission_classes = [DesignTeam]

    def patch(self, request, pk):
        return save_material(request, get_object_or_404(Item, pk=pk))


@transaction.atomic
def save_material(request, item):
    data, owner = request.data, is_owner(request.user)
    creating = item is None
    if creating:
        store = StoreLocation.objects.filter(location_type=StoreLocation.TYPE_STORES, is_active=True).order_by("id").first()
        if not store:
            store = StoreLocation.objects.create(code="MAIN-STORE", name="Main Store", location_type=StoreLocation.TYPE_STORES, is_demo=False)
        item = Item(default_location=store, is_demo=False)
    before = {f: getattr(item, f) for f in ("form", *NUMBER_FIELDS)}

    name = text(data, "name", 200) if "name" in data else item.name
    if not name:
        raise ValidationError({"name": "Enter a name."})
    if Item.objects.filter(name__iexact=name).exclude(pk=item.pk).exists():
        raise ValidationError({"name": "This material is already on the list."})
    item.name = name
    if "form" in data:
        if data["form"] not in dict(Item.FORM_CHOICES):
            raise ValidationError({"form": "Choose the type of material."})
        item.form = data["form"]
    if "grade" in data:
        item.grade = text(data, "grade", 40)
    for field, high in NUMBER_FIELDS.items():
        if field in data:
            setattr(item, field, Decimal(str(round(number(data[field], field, high=high), 4))))
    if "is_active" in data:
        item.is_active = data["is_active"] is True
    if "standard_cost_inr" in data:
        if not owner:
            raise PermissionDenied("Only the Owner sets material prices.")
        item.standard_cost_inr = Decimal(str(round(number(data["standard_cost_inr"], "standard_cost_inr"), 2)))
    if problem := calc.shape_problem(services.shape_of(item)):
        raise ValidationError({"detail": problem})

    code = "nos" if item.form == calc.COUNT else "kg"
    if item.form == calc.COUNT and data.get("unit_code"):
        code = str(data["unit_code"])
    elif item.form == calc.COUNT and not creating:
        code = item.unit.code
    unit = Unit.objects.filter(code__iexact=code).first()
    if not unit:
        if code not in ("nos", "kg"):
            raise ValidationError({"unit_code": "Choose a unit from the list."})
        unit = Unit.objects.create(code=code, name="Numbers" if code == "nos" else "Kilograms", decimal_places=0 if code == "nos" else 3, is_demo=False)
    if not creating:
        used = item.bom_lines.exists() or item.stock_balances.exists()
        if unit.pk != item.unit_id and used:
            raise ValidationError({"form": "This material is already used in kg or numbers, so its type can't change. Add a new material instead."})
        moved = [f for f in before if (Decimal(str(before[f])) != Decimal(str(getattr(item, f))) if f != "form" else before[f] != item.form)]
        if set(moved) - {"wastage_percent", "stock_length_mm", "stock_width_mm"} and locked_items([item.pk]):
            raise ValidationError({"detail": "This material is on a BOM that was already sent for approval, so its size can't change. Add a new material instead."})
    item.unit = unit
    if creating:
        item.category = CATEGORY.get(item.form, Item.CATEGORY_RAW_STEEL)
        top = Item.objects.filter(code__regex=r"^MAT-\d+$").aggregate(m=Max("id"))["m"]
        last = Item.objects.filter(pk=top).values_list("code", flat=True).first() if top else None
        n = int(last.split("-")[1]) + 1 if last else 1
        while Item.objects.filter(code=f"MAT-{n:04d}").exists():
            n += 1
        item.code = f"MAT-{n:04d}"
    item.save()
    log_audit(
        actor=request.user, module="design", entity_type="Material", entity_id=item.id, entity_label=f"{item.code} — {item.name}",
        action="CREATE_MATERIAL" if creating else "UPDATE_MATERIAL", is_demo=False,
    )
    return Response(
        {**material_data(item, owner=owner), "free_stock": str(services.free_stock([item.id]).get(item.id, Decimal("0"))), "size_locked": bool(locked_items([item.id]))},
        status=status.HTTP_201_CREATED if creating else status.HTTP_200_OK,
    )


# ---------------------------------------------------------------- BOM


def read_lines(raw) -> list[dict]:
    """Check the lines the editor sent. Unfinished lines are fine here; sending to the Owner is stricter."""
    if not isinstance(raw, list) or len(raw) > 200:
        raise ValidationError({"lines": "Send a list of up to 200 materials."})
    items = {i.id: i for i in Item.objects.select_related("unit").filter(pk__in=[ln.get("item") for ln in raw if isinstance(ln, dict) and isinstance(ln.get("item"), int)])}
    lines, seen = [], set()
    for ln in raw:
        item = items.get(ln.get("item")) if isinstance(ln, dict) else None
        if not item:
            raise ValidationError({"lines": "Choose a material on every line."})
        if item.id in seen:
            raise ValidationError({"lines": f"{item.name} is listed twice. Put all its cut sizes on one line."})
        seen.add(item.id)
        pieces, labels = [], []
        if item.form in calc.SHAPED_FORMS:
            rows = ln.get("pieces") or []
            if not isinstance(rows, list) or len(rows) > 100:
                raise ValidationError({"lines": f"{item.name}: up to 100 cut sizes."})
            for p in rows:
                if not isinstance(p, dict):
                    raise ValidationError({"lines": f"{item.name}: a cut size is not valid."})
                length = number(p.get("length_mm") or 0, "lines", high=100_000)
                width = number(p.get("width_mm") or 0, "lines", high=100_000) if item.form in calc.SHEET_FORMS else 0
                count = number(p.get("count") or 0, "lines", high=10_000)
                if length < 0.01 or count < 1 or count != int(count) or (item.form in calc.SHEET_FORMS and width < 0.01):
                    continue  # a row still being typed
                pieces.append(calc.Piece(length, width, int(count)))
                labels.append(str(p.get("label") or "").strip()[:80])
        lines.append({
            "item": item, "pieces": pieces, "labels": labels,
            "wastage": number(ln.get("wastage_percent") or 0, "lines", high=90),
            "coated": ln.get("coated") is True and item.form in calc.LENGTH_FORMS | {calc.SHEET},
            "base_qty": number(ln.get("base_qty") or 0, "lines", high=1_000_000) if item.form == calc.COUNT else 0,
            "operation_step": str(ln.get("operation_step") or "Cutting").strip()[:64], "notes": str(ln.get("notes") or "").strip()[:200],
        })
    return lines


class CalculateView(APIView):
    """Live figures while the designer types. Saves nothing."""

    permission_classes = [DesignTeam]

    def post(self, request, pk):
        job = get_job(request.user, pk)
        return Response(services.calculate(read_lines(request.data.get("lines")), job.quantity, order=job.sales_order, with_cost=is_owner(request.user)))


class JobBomView(APIView):
    """The job's newest BOM. POST starts one, or the next version once the last was approved."""

    permission_classes = [DesignTeam]

    def get(self, request, pk):
        job = get_job(request.user, pk)
        bom = services.latest_bom(job)
        return Response({
            "bom": bom_data(bom, owner=is_owner(request.user)) if bom else None,
            "versions": [{"id": b.id, "version": b.version, "status": b.status, "approved_at": iso(b.approved_at)} for b in job.boms.order_by("-version")],
        })

    @transaction.atomic
    def post(self, request, pk):
        job = get_job(request.user, pk, lock=True)
        check_open(job)
        last = services.latest_bom(job)
        if last and last.status not in (BOM.STATUS_APPROVED, BOM.STATUS_ARCHIVED):
            raise ValidationError({"detail": f"{last.bom_code} v{last.version} is still open."})
        source = last
        if request.data.get("copy_from"):
            source = get_object_or_404(BOM.objects.filter(design_job__in=jobs_for(request.user)), pk=request.data["copy_from"])
        bom = services.new_bom(job, request.user, source)
        services.begin_work(job, request.user)
        services.refresh_status(job)
        audit(request.user, job, "CREATE_BOM", after=f"v{bom.version}", reason=f"Copied from {source.bom_code} v{source.version}" if source else "")
        return Response(bom_data(bom, owner=is_owner(request.user)), status=status.HTTP_201_CREATED)


class BomsView(APIView):
    permission_classes = [DesignTeam]

    def get(self, request):
        boms = BOM.objects.filter(design_job__in=jobs_for(request.user)).select_related("design_job").annotate(line_count=Count("lines")).order_by("-created_at", "-id")
        return Response([bom_row(b) for b in boms])


class BomView(APIView):
    permission_classes = [DesignTeam]

    def get(self, request, pk):
        bom = get_object_or_404(BOM.objects.filter(design_job__in=jobs_for(request.user)), pk=pk)
        return Response(bom_data(bom, owner=is_owner(request.user)))

    @transaction.atomic
    def put(self, request, pk):
        bom = locked_bom(request.user, pk)
        if bom.status != BOM.STATUS_DRAFT:
            raise ValidationError({"detail": "This BOM was already sent. Take it back, or make a new version."})
        bom.notes = text(request.data, "notes", 2000)
        bom.save(update_fields=["notes"])
        services.write_lines(bom, read_lines(request.data.get("lines")))
        return Response(bom_data(bom, owner=is_owner(request.user)))

    @transaction.atomic
    def delete(self, request, pk):
        """Throw away a draft. An earlier approved version then counts again."""
        bom = locked_bom(request.user, pk)
        if bom.status != BOM.STATUS_DRAFT:
            raise ValidationError({"detail": "Only a draft can be deleted."})
        job, ref = bom.design_job, f"{bom.bom_code} v{bom.version}"
        bom.delete()
        services.refresh_status(job)
        audit(request.user, job, "DELETE_BOM_DRAFT", before=ref)
        return Response(status=status.HTTP_204_NO_CONTENT)


def locked_bom(user, pk) -> BOM:
    bom = get_object_or_404(BOM.objects.filter(design_job__in=jobs_for(user)), pk=pk)
    job = DesignJob.objects.select_for_update().get(pk=bom.design_job_id)
    check_open(job)
    bom.refresh_from_db()
    bom.design_job = job
    return bom


class BomActionView(APIView):
    permission_classes = [DesignTeam]

    @transaction.atomic
    def post(self, request, pk, action):
        bom = locked_bom(request.user, pk)
        job, user, ref = bom.design_job, request.user, f"{bom.bom_code} v{bom.version}"
        if action in ("approve", "send_back") and not is_owner(user):
            raise PermissionDenied("Only the Owner can approve a BOM or send it back.")
        expected = BOM.STATUS_DRAFT if action == "submit" else BOM.STATUS_WITH_OWNER
        if bom.status != expected:
            raise ValidationError({"detail": f"{ref} is {bom.status}. Reload the page."})

        if action in ("submit", "approve"):
            drawing = services.approved_revision(job)
            if not drawing:
                raise ValidationError({"detail": "The customer must approve the drawing before the BOM can be sent or approved."})
        if action == "submit":
            lines = services.lines_of(bom)
            if not lines:
                raise ValidationError({"detail": "Add the materials first."})
            worked = services.calculate(lines, job.quantity)
            bad = [f"{ln['item'].name}: {row['problem']}" for ln, row in zip(lines, worked["lines"]) if row["problem"]]
            if bad:
                raise ValidationError({"detail": " ".join(bad[:3])})
            services.write_lines(bom, lines)
            bom.status, bom.submitted_at, bom.sent_back_reason, bom.drawing_revision = expected_next(action), timezone.now(), "", drawing.number
            services.notify_owner(job, f"BOM to check: {job.job_code}", f"{job.title} for {job.customer_name}, from {display_name(user)}.", tab="bom")
        elif action == "take_back":
            bom.status, bom.submitted_at = expected_next(action), None
        elif action == "send_back":
            bom.sent_back_reason = need_reason(request.data, "Tell the designer what to change (at least 5 characters).")
            bom.status = expected_next(action)
            services.notify_designer(job, f"{ref}: changes needed", f"{display_name(user)}: {bom.sent_back_reason}", tab="bom", severity="warning")
        elif action == "approve":
            BOM.objects.filter(Q(design_job=job) | Q(sales_order=job.sales_order, sales_order__isnull=False), status=BOM.STATUS_APPROVED).exclude(pk=bom.pk).update(status=BOM.STATUS_ARCHIVED)
            bom.status, bom.approved_by, bom.approved_at = expected_next(action), user, timezone.now()
            services.notify_designer(job, f"{job.job_code} is finished", f"{ref} was approved. {job.title} is ready for Production.", tab="bom")
            services.notify_sales(job, f"Design ready: {job.job_code}", f"The drawing and material list for {job.title} are approved.")
        bom.save()
        services.refresh_status(job)
        audit(user, job, f"{action.upper()}_BOM", before=expected, after=f"{ref} {bom.status}", reason=bom.sent_back_reason if action == "send_back" else "")
        return Response(bom_data(bom, owner=is_owner(user)))


def expected_next(action) -> str:
    return {
        "submit": BOM.STATUS_WITH_OWNER, "take_back": BOM.STATUS_DRAFT, "send_back": BOM.STATUS_DRAFT, "approve": BOM.STATUS_APPROVED,
    }[action]
