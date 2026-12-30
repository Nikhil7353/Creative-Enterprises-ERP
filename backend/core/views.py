from datetime import date
from decimal import Decimal

from django.contrib.auth import authenticate
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError as DjangoValidationError
from django.contrib.auth.models import update_last_login
from django.contrib.auth.models import User
from django.db.models import Q, Sum
from rest_framework import permissions, status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView
from rest_framework_simplejwt.tokens import RefreshToken

from .models import (
    AuditLog,
    DemoConfig,
    Notification,
    ROLE_DISPATCH,
    ROLE_FINANCE,
    ROLE_OWNER,
    ROLE_PRODUCTION,
    ROLE_PURCHASE,
    ROLE_QC,
    ROLE_SALES,
    ROLE_STORES,
    ReminderDispatch,
    get_effective_today,
)
from .permissions import user_has_any_role
from .serializers import (
    AuditLogSerializer,
    DemoConfigSerializer,
    NotificationSerializer,
    ReminderDispatchSerializer,
    UserSummarySerializer,
)
from .services import log_audit


class LoginView(APIView):
    permission_classes = [permissions.AllowAny]

    def post(self, request):
        username = (request.data.get("username") or "").strip()
        password = request.data.get("password") or ""
        if not username or not password:
            return Response({"detail": "Username and password are required."}, status=status.HTTP_400_BAD_REQUEST)
        user = authenticate(request, username=username, password=password)
        if not user or not user.is_active:
            return Response({"detail": "Invalid username or password."}, status=status.HTTP_401_UNAUTHORIZED)
        update_last_login(None, user)  # token logins don't record this on their own
        refresh = RefreshToken.for_user(user)
        payload = {
            "access": str(refresh.access_token),
            "user": UserSummarySerializer(user).data,
        }
        # "Keep me signed in on this device": only then does the browser get a
        # refresh token, which lets it renew the 12-hour access token silently.
        # Without it the user is signed out when the access token expires.
        if request.data.get("remember") in (True, "true", "1", 1):
            payload["refresh"] = str(refresh)
        return Response(payload)


class MeView(APIView):
    def get(self, request):
        return Response(UserSummarySerializer(request.user).data)


class ChangePasswordView(APIView):
    """Anyone signed in can change their own password; they must type the current one."""

    def post(self, request):
        user = request.user
        current = request.data.get("current_password") or ""
        new = request.data.get("new_password") or ""
        if not current or not user.check_password(current):
            raise ValidationError({"current_password": "That is not your current password."})
        if not new:
            raise ValidationError({"new_password": "Enter a new password."})
        if new == current:
            raise ValidationError({"new_password": "Choose a password different from the current one."})
        try:
            validate_password(new, user)
        except DjangoValidationError as exc:
            raise ValidationError({"new_password": list(exc.messages)}) from exc
        user.set_password(new)
        user.save(update_fields=["password"])
        log_audit(
            actor=user, module="admin", entity_type="User", entity_id=user.id,
            entity_label=user.username, action="CHANGE_OWN_PASSWORD", is_demo=False,
        )
        return Response(status=status.HTTP_204_NO_CONTENT)


class UserListView(APIView):
    def get(self, request):
        users = User.objects.filter(is_active=True).prefetch_related("groups").order_by("id")
        return Response(UserSummarySerializer(users, many=True).data)


class DemoConfigView(APIView):
    def get(self, request):
        cfg, _ = DemoConfig.objects.get_or_create(pk=1)
        return Response(DemoConfigSerializer(cfg).data)

    def patch(self, request):
        if not user_has_any_role(request.user, [ROLE_OWNER]):
            raise PermissionDenied("Only Owner can modify the controlled demo date.")
        cfg, _ = DemoConfig.objects.get_or_create(pk=1)
        raw_date = request.data.get("demo_date")
        prev = cfg.demo_date.isoformat() if cfg.demo_date else "Live"
        if raw_date in (None, ""):
            cfg.demo_date = None
        else:
            try:
                cfg.demo_date = date.fromisoformat(str(raw_date))
            except ValueError as exc:
                raise ValidationError({"demo_date": "Invalid date format (YYYY-MM-DD)."}) from exc
        cfg.updated_by = request.user
        cfg.save()
        log_audit(
            actor=request.user,
            module="core",
            entity_type="DemoConfig",
            entity_id=1,
            entity_label="Demo Date Control",
            action="SET_DEMO_DATE",
            previous_state=prev,
            new_state=cfg.demo_date.isoformat() if cfg.demo_date else "Live",
        )
        return Response(DemoConfigSerializer(cfg).data)


class RunRemindersView(APIView):
    def get(self, request):
        records = ReminderDispatch.objects.select_related("recipient").all()[:50]
        return Response({
            "effective_today": get_effective_today().isoformat(),
            "dispatches": ReminderDispatchSerializer(records, many=True).data,
        })

    def post(self, request):
        if not user_has_any_role(request.user, [ROLE_OWNER]):
            raise PermissionDenied("Only Owner can manually trigger the deadline reminder job.")
        from projects.services import run_deadline_reminders_job

        override_raw = request.data.get("effective_date")
        eff_date = date.fromisoformat(override_raw) if override_raw else get_effective_today()
        result = run_deadline_reminders_job(effective_date=eff_date, actor=request.user)
        return Response(result)


class NotificationViewSet(viewsets.ReadOnlyModelViewSet):
    serializer_class = NotificationSerializer

    def get_queryset(self):
        return Notification.objects.filter(recipient=self.request.user)

    @action(detail=True, methods=["post"])
    def read(self, request, pk=None):
        notif = self.get_object()
        notif.is_read = True
        notif.save()
        return Response(NotificationSerializer(notif).data)

    # The frontend calls /notifications/read-all/.
    @action(detail=False, methods=["post"], url_path="read-all")
    def read_all(self, request):
        self.get_queryset().filter(is_read=False).update(is_read=True)
        return Response({"status": "ok"})


class AuditLogViewSet(viewsets.ReadOnlyModelViewSet):
    queryset = AuditLog.objects.all()
    serializer_class = AuditLogSerializer
    filterset_fields = ["module", "entity_type", "actor_role", "project_id_ref", "sales_order_id_ref"]
    search_fields = ["entity_label", "action", "actor_username", "reason", "previous_state", "new_state"]

    def get_queryset(self):
        from sales.scoping import activity_for

        # Everyone but the Owner sees only their own activity.
        qs = activity_for(self.request.user, super().get_queryset().select_related("actor"))
        params = self.request.query_params
        mine = (params.get("mine") or "").lower()
        if mine in ("1", "true", "yes"):
            qs = qs.filter(actor=self.request.user)
        actor = params.get("actor") or ""
        if actor.isdigit():
            qs = qs.filter(actor_id=int(actor))
        for key, lookup in (("date_from", "timestamp__date__gte"), ("date_to", "timestamp__date__lte")):
            value = params.get(key)
            if value:
                try:
                    qs = qs.filter(**{lookup: date.fromisoformat(value)})
                except ValueError:
                    raise ValidationError({key: "Use a date like 2026-12-25."})
        return qs

    def list(self, request, *args, **kwargs):
        """The whole list; ?limit=50&offset=100 for a slice; ?page=2&page_size=25 for a numbered page with its total."""
        qs = self.filter_queryset(self.get_queryset())
        page_size = request.query_params.get("page_size") or ""
        if page_size.isdigit():
            size = max(1, min(int(page_size), 200))
            total = qs.count()
            pages = max(1, -(-total // size))
            page = request.query_params.get("page") or "1"
            page = min(max(1, int(page)), pages) if page.isdigit() else 1
            rows = list(qs[(page - 1) * size:page * size])
            return Response({
                "count": total,
                "page": page,
                "pages": pages,
                "results": self.get_serializer(rows, many=True, context=self._link_context(rows)).data,
            })
        limit = request.query_params.get("limit") or ""
        offset = request.query_params.get("offset") or ""
        if limit.isdigit():
            start = int(offset) if offset.isdigit() else 0
            rows = list(qs[start:start + max(1, min(int(limit), 200))])
        else:
            rows = list(qs)
        return Response(self.get_serializer(rows, many=True, context=self._link_context(rows)).data)

    def _link_context(self, rows):
        """A follow-up entry opens its lead, so look up the leads in one query."""
        from sales.models import FollowUp

        context = self.get_serializer_context()
        ids = [int(r.entity_id) for r in rows if r.entity_type == "FollowUp" and str(r.entity_id).isdigit()]
        context["followup_leads"] = {
            str(fid): lead_id
            for fid, lead_id in FollowUp.objects.filter(id__in=ids, lead__isnull=False).values_list("id", "lead_id")
        }
        return context

    @action(detail=False, methods=["get"])
    def overview(self, request):
        """Counts for the page header and the choices for its filters."""
        from datetime import timedelta

        from django.utils import timezone

        from sales.scoping import activity_for

        qs = activity_for(request.user, AuditLog.objects.all())
        today = timezone.localdate()
        week_start = today - timedelta(days=today.weekday())
        people = {}
        for uid, first, last, username in qs.exclude(actor=None).values_list(
            "actor_id", "actor__first_name", "actor__last_name", "actor__username"
        ).distinct():
            people[uid] = f"{first} {last}".strip() or username
        return Response({
            "today": qs.filter(timestamp__date=today).count(),
            "this_week": qs.filter(timestamp__date__gte=week_start).count(),
            "people": [{"id": uid, "name": name} for uid, name in sorted(people.items(), key=lambda item: item[1].lower())],
            "types": sorted(set(qs.values_list("entity_type", flat=True))),
        })


class GlobalSearchView(APIView):
    def get(self, request):
        q = (request.query_params.get("q") or "").strip()
        if not q:
            return Response({"results": []})

        from core.permissions import is_design_only
        from design.services import jobs_for
        from finance.models import Invoice
        from masters.models import Customer, Item, Product
        from production.models import WorkOrder
        from projects.models import Project
        from purchasing.models import PurchaseOrder
        from sales.models import Lead, SalesContact, SalesOrder, SalesTask
        from sales.scoping import contacts_for, leads_for, tasks_for

        results = [
            {"type": "Design job", "label": f"{job.job_code} — {job.title}", "sub": " · ".join(x for x in [job.status, job.customer_name] if x), "link": f"/design/jobs/{job.id}"}
            for job in jobs_for(request.user).filter(Q(job_code__icontains=q) | Q(title__icontains=q) | Q(customer_name__icontains=q)).order_by("-id")[:5]
        ]
        if is_design_only(request.user):
            # Nothing below is for designers: it leads to prices, customers and invoices.
            for item in Item.objects.filter(Q(code__icontains=q) | Q(name__icontains=q))[:5]:
                results.append({"type": "Material", "label": f"{item.code} — {item.name}", "sub": item.get_form_display(), "link": "/design/bom?tab=materials"})
            from design.tasks_api import tasks_for as design_tasks_for

            for task in design_tasks_for(request.user).filter(Q(task_key__icontains=q) | Q(title__icontains=q))[:5]:
                results.append({"type": "Task", "label": f"{task.task_key} — {task.title}", "sub": task.status, "link": f"/design/tasks?task={task.id}"})
            return Response({"results": results})
        is_sales_only = user_has_any_role(request.user, [ROLE_SALES]) and not user_has_any_role(request.user, [ROLE_OWNER])

        if user_has_any_role(request.user, [ROLE_OWNER, ROLE_SALES]):
            lead_match = (
                Q(lead_code__icontains=q) | Q(title__icontains=q) | Q(company_name__icontains=q) | Q(company__name__icontains=q)
                | Q(product__name__icontains=q) | Q(product__code__icontains=q) | Q(product_lines__product__name__icontains=q) | Q(product_lines__custom_name__icontains=q)
                | Q(contact__full_name__icontains=q) | Q(contact_name__icontains=q) | Q(contact_phone__icontains=q)
            )
            lead_ids = list(leads_for(request.user, Lead.objects.all()).filter(lead_match).values_list("id", flat=True).distinct()[:8])
            for ld in Lead.objects.filter(id__in=lead_ids).select_related("company", "product").prefetch_related("product_lines__product").order_by("-id"):
                products = [ld.product.name] if ld.product else []
                products += [pl.display_name for pl in ld.product_lines.all() if pl.display_name and pl.display_name not in products]
                company = ld.company.name if ld.company else ld.company_name
                sub = " · ".join(x for x in [ld.stage, company, ", ".join(products)] if x)
                results.append({"type": "Lead", "label": f"{ld.lead_code} — {ld.title}", "sub": sub, "link": f"/sales/leads?lead={ld.id}"})
            for tsk in tasks_for(request.user, SalesTask.objects.all()).filter(
                Q(task_key__icontains=q) | Q(title__icontains=q) | Q(labels__icontains=q)
            )[:5]:
                results.append({"type": "Task", "label": f"{tsk.task_key} — {tsk.title}", "sub": f"{tsk.status} · {tsk.priority}", "link": "/sales/tasks"})
            product_leads = leads_for(request.user, Lead.objects.all()).filter(
                Q(product__name__icontains=q) | Q(product__code__icontains=q) | Q(product_lines__product__name__icontains=q)
                | Q(product_lines__custom_name__icontains=q)
            ).values("id")
            contact_match = (
                Q(full_name__icontains=q) | Q(phone__icontains=q) | Q(company__name__icontains=q)
                | Q(leads__in=product_leads) | Q(additional_leads__in=product_leads)
            )
            contact_ids = list(contacts_for(request.user, SalesContact.objects.all()).filter(contact_match).values_list("id", flat=True).distinct()[:5])
            for ct in SalesContact.objects.filter(id__in=contact_ids).select_related("company"):
                results.append({"type": "Contact", "label": ct.full_name, "sub": ct.company.name if ct.company else ct.phone, "link": "/sales/contacts"})
            for prod in Product.objects.filter(Q(code__icontains=q) | Q(name__icontains=q) | Q(category__icontains=q))[:5]:
                results.append({"type": "Product", "label": f"{prod.code} — {prod.name}", "sub": prod.category, "link": "/sales/products"})

        for cust in Customer.objects.filter(Q(code__icontains=q) | Q(name__icontains=q) | Q(city__icontains=q))[:5]:
            results.append({
                "type": f"{cust.company_type} Company",
                "label": f"{cust.code} — {cust.name}",
                "sub": cust.city,
                "link": "/sales/companies" if user_has_any_role(request.user, [ROLE_SALES]) else "/masters",
            })

        if not is_sales_only:
            for p in Project.objects.filter(Q(project_code__icontains=q) | Q(title__icontains=q) | Q(customer__name__icontains=q))[:6]:
                results.append({"type": "Project", "label": f"{p.project_code} — {p.title}", "sub": p.customer.name, "link": f"/projects/{p.id}"})
            for so in SalesOrder.objects.filter(Q(order_number__icontains=q) | Q(title__icontains=q) | Q(customer__name__icontains=q))[:6]:
                results.append({"type": "Sales Order", "label": f"{so.order_number} — {so.title}", "sub": so.status, "link": f"/orders/{so.id}"})
            for wo in WorkOrder.objects.filter(Q(wo_number__icontains=q) | Q(sales_order__order_number__icontains=q))[:5]:
                results.append({"type": "Work Order", "label": f"{wo.wo_number} ({wo.sales_order.order_number})", "sub": wo.status, "link": f"/orders/{wo.sales_order_id}?tab=production"})
            for po in PurchaseOrder.objects.filter(Q(po_number__icontains=q) | Q(vendor__name__icontains=q))[:5]:
                results.append({"type": "Purchase Order", "label": f"{po.po_number} — {po.vendor.name}", "sub": po.status, "link": "/purchasing"})
            for item in Item.objects.filter(Q(code__icontains=q) | Q(name__icontains=q))[:5]:
                results.append({"type": "Item", "label": f"{item.code} — {item.name}", "sub": item.category, "link": "/stores"})

        for inv in Invoice.objects.filter(Q(invoice_number__icontains=q) | Q(sales_order__order_number__icontains=q))[:5]:
            results.append({
                "type": "Invoice",
                "label": f"{inv.invoice_number} (INR {inv.total_amount_inr})",
                "sub": inv.status,
                "link": "/sales/payments" if is_sales_only else f"/orders/{inv.sales_order_id}?tab=finance",
            })

        return Response({"results": results})


def _fmt_num(val) -> str:
    d = Decimal(str(val or 0))
    if d == d.to_integral():
        return str(int(d))
    return format(d.normalize(), "f")


def _fmt_inr(val) -> str:
    d = Decimal(str(val or 0)).quantize(Decimal("0.01"))
    return f"₹{d:,.2f}"


def _format_due_label(delta: int | None) -> str:
    if delta is None:
        return ""
    if delta < 0:
        d = abs(delta)
        return f"Overdue by {d} {'day' if d == 1 else 'days'}"
    if delta == 0:
        return "Due today"
    if delta == 1:
        return "Due in 1 day"
    return f"Due in {delta} days"


def _apply_due_urgency(entry: dict, due_date, today) -> dict:
    """Populate due_label and promote overdue or due-today exceptions in the priority queue."""
    if not due_date:
        return entry
    delta = (due_date - today).days
    entry["due_label"] = _format_due_label(delta)
    labels = list(entry.get("status_labels") or [])
    if delta < 0:
        if "Overdue" not in labels:
            labels.append("Overdue")
        entry["priority_rank"] = min(entry.get("priority_rank", 99), 2)
        entry["severity"] = "alert"
    elif delta == 0:
        if "Due Today" not in labels:
            labels.append("Due Today")
        entry["priority_rank"] = min(entry.get("priority_rank", 99), 3)
        entry["severity"] = "alert"
    entry["status_labels"] = labels
    if labels:
        entry["timing_badge"] = " · ".join(labels)
    return entry


class OwnerDashboardView(APIView):
    def get(self, request):
        from core.permissions import is_design_only

        if is_design_only(request.user):
            raise PermissionDenied("This dashboard is not for the Design role.")
        from finance.models import Invoice
        from inventory.models import MaterialAlert, StockAdjustmentRequest
        from logistics.models import Shipment
        from production.models import WorkOrder
        from projects.models import DeliveryDateChangeRequest, Milestone, Project, Requirement, RequirementRevision
        from purchasing.models import PurchaseRequest
        from quality.models import QCInspection, ReworkItem
        from sales.models import Quotation, SalesOrder

        today = get_effective_today()
        category_filter = (request.query_params.get("category") or "").strip()
        search_q = (request.query_params.get("search") or "").strip().lower()

        exceptions = []

        # 1. New or In Review Projects
        for p in Project.objects.select_related("customer", "owner").filter(status__in=[Project.STATUS_NEW, Project.STATUS_IN_REVIEW]):
            exceptions.append(_apply_due_urgency({
                "id": f"prj-{p.id}",
                "category": "NEW_PROJECT",
                "category_label": "New Enquiry",
                "title": f"{p.project_code}: {p.title}",
                "reference": p.customer.name,
                "severity": "info" if p.status == Project.STATUS_NEW else "warning",
                "timing_badge": p.status,
                "status_labels": [p.status],
                "due_date": p.committed_delivery_date.isoformat() if p.committed_delivery_date else None,
                "due_label": "",
                "blocker_text": "",
                "priority_rank": 10,
                "owner": p.owner.get_full_name() or p.owner.username,
                "last_update": p.latest_update or f"Received {p.received_date}",
                "next_action": p.next_action or "Capture & approve customer specs",
                "link_path": f"/projects/{p.id}",
            }, p.committed_delivery_date, today))

        # 2. Pending Approvals (Requirements, Revisions, Delivery Changes, Quotations, Stock Adjustments, PRs)
        for req in Requirement.objects.select_related("project", "reviewer", "project__owner").filter(status__in=[Requirement.STATUS_NEW, Requirement.STATUS_IN_REVIEW]):
            exceptions.append(_apply_due_urgency({
                "id": f"req-{req.id}",
                "category": "PENDING_APPROVAL",
                "category_label": "Needs Approval",
                "title": f"Spec {req.req_code}: {req.title}",
                "reference": req.project.project_code,
                "severity": "warning",
                "timing_badge": req.status,
                "status_labels": [req.status],
                "due_date": req.due_date.isoformat() if req.due_date else None,
                "due_label": "",
                "blocker_text": "",
                "priority_rank": 8,
                "owner": (req.reviewer.get_full_name() or req.reviewer.username) if req.reviewer else (req.project.owner.get_full_name() or req.project.owner.username),
                "last_update": f"{_fmt_num(req.quantity)} {req.unit.code}",
                "next_action": "Review specs and approve",
                "link_path": f"/projects/{req.project_id}",
            }, req.due_date, today))
        for rev in RequirementRevision.objects.select_related("requirement", "requirement__project", "requirement__project__owner").filter(status=RequirementRevision.STATUS_PENDING):
            exceptions.append({
                "id": f"rev-{rev.id}",
                "category": "PENDING_APPROVAL",
                "category_label": "Needs Approval",
                "title": f"Spec Revision R{rev.revision_number} on {rev.requirement.req_code}",
                "reference": rev.requirement.project.project_code,
                "severity": "warning",
                "timing_badge": "Pending Revision",
                "status_labels": ["Pending Revision"],
                "due_date": None,
                "due_label": "",
                "blocker_text": "",
                "priority_rank": 8,
                "owner": rev.requirement.project.owner.get_full_name() or rev.requirement.project.owner.username,
                "last_update": rev.summary,
                "next_action": "Approve or reject spec change",
                "link_path": f"/projects/{rev.requirement.project_id}",
            })
        for dcr in DeliveryDateChangeRequest.objects.select_related("project", "project__owner").filter(status=DeliveryDateChangeRequest.STATUS_PENDING):
            exceptions.append({
                "id": f"dcr-{dcr.id}",
                "category": "PENDING_APPROVAL",
                "category_label": "Needs Approval",
                "title": f"Delivery Date Change ({dcr.old_date} → {dcr.requested_new_date})",
                "reference": dcr.project.project_code,
                "severity": "warning",
                "timing_badge": "Pending Approval",
                "status_labels": ["Pending Approval"],
                "due_date": dcr.requested_new_date.isoformat(),
                "due_label": "",
                "blocker_text": "",
                "priority_rank": 8,
                "owner": ROLE_OWNER,
                "last_update": dcr.reason,
                "next_action": "Approve or reject new delivery date",
                "link_path": f"/projects/{dcr.project_id}",
            })
        for qtn in Quotation.objects.select_related("project", "project__owner").filter(status=Quotation.STATUS_SUBMITTED):
            exceptions.append({
                "id": f"qtn-{qtn.id}",
                "category": "PENDING_APPROVAL",
                "category_label": "Needs Approval",
                "title": f"Quote {qtn.quote_number} v{qtn.version} ({_fmt_inr(qtn.selling_price_inr)})",
                "reference": qtn.project.project_code,
                "severity": "warning",
                "timing_badge": "Submitted",
                "status_labels": ["Submitted"],
                "due_date": None,
                "due_label": "",
                "blocker_text": "",
                "priority_rank": 8,
                "owner": ROLE_OWNER,
                "last_update": qtn.title,
                "next_action": "Approve customer quotation",
                "link_path": f"/projects/{qtn.project_id}?tab=orders",
            })
        for adj in StockAdjustmentRequest.objects.select_related("item", "item__unit").filter(status=StockAdjustmentRequest.STATUS_PENDING):
            exceptions.append({
                "id": f"adj-{adj.id}",
                "category": "PENDING_APPROVAL",
                "category_label": "Needs Approval",
                "title": f"Stock Count Correction ({adj.direction} {_fmt_num(adj.quantity)} {adj.item.unit.code} {adj.item.code})",
                "reference": adj.store_location.name,
                "severity": "warning",
                "timing_badge": "Pending Approval",
                "status_labels": ["Pending Approval"],
                "due_date": None,
                "due_label": "",
                "blocker_text": "",
                "priority_rank": 8,
                "owner": ROLE_OWNER,
                "last_update": adj.reason,
                "next_action": "Approve stock count correction",
                "link_path": "/stores",
            })
        for pr in PurchaseRequest.objects.select_related("item", "unit", "sales_order").filter(status=PurchaseRequest.STATUS_DRAFT):
            exceptions.append(_apply_due_urgency({
                "id": f"pr-{pr.id}",
                "category": "PENDING_APPROVAL",
                "category_label": "Needs Approval",
                "title": f"{pr.pr_number}: {_fmt_num(pr.requested_qty)} {pr.unit.code} {pr.item.code}",
                "reference": pr.sales_order.order_number if pr.sales_order else "General Stock",
                "severity": "warning",
                "timing_badge": "Draft Request",
                "status_labels": ["Draft"],
                "due_date": pr.needed_by_date.isoformat() if pr.needed_by_date else None,
                "due_label": "",
                "blocker_text": "",
                "priority_rank": 8,
                "owner": ROLE_PURCHASE,
                "last_update": pr.reason or "Material purchase request",
                "next_action": "Approve request and order from vendor",
                "link_path": "/purchasing",
            }, pr.needed_by_date, today))

        # 3. Near, Overdue, Blocked, or At-Risk Milestones
        for m in Milestone.objects.select_related("project", "owner").prefetch_related("depends_on").exclude(
            status__in=[Milestone.STATUS_COMPLETED, Milestone.STATUS_CANCELLED]
        ):
            t_state, delta = m.timing_info(today)
            at_risk, risk_reasons = m.downstream_risk_info(today)
            if m.is_blocked or at_risk or t_state in ("Overdue", "Due Today", "Due Soon"):
                status_labels = []
                if m.is_blocked:
                    status_labels.append("Blocked")
                if t_state == "Overdue":
                    status_labels.append("Overdue")
                elif t_state == "Due Today":
                    status_labels.append("Due Today")
                elif at_risk:
                    status_labels.append("At Risk")
                elif not status_labels:
                    status_labels.append(t_state)

                if m.is_blocked and t_state == "Overdue":
                    rank = 0
                elif m.is_blocked:
                    rank = 1
                elif t_state == "Overdue":
                    rank = 2
                elif t_state == "Due Today":
                    rank = 3
                elif at_risk:
                    rank = 5
                else:
                    rank = 6

                blocker_text = m.blocker_reason or (risk_reasons[0] if risk_reasons else "")
                exceptions.append({
                    "id": f"ms-{m.id}",
                    "category": "DEADLINE",
                    "category_label": "Work Stage",
                    "title": f"{m.project.project_code} — {m.title}",
                    "reference": m.project.customer.name,
                    "severity": "alert" if (t_state in ("Overdue", "Due Today") or m.is_blocked or at_risk) else "warning",
                    "timing_badge": " · ".join(status_labels),
                    "status_labels": status_labels,
                    "due_date": m.due_date.isoformat(),
                    "due_label": _format_due_label(delta),
                    "blocker_text": blocker_text,
                    "priority_rank": rank,
                    "owner": m.owner.get_full_name() or m.owner.username,
                    "last_update": f"{m.status} · {_fmt_num(m.weight)}% weight",
                    "next_action": m.next_action or "Resolve blocker and complete stage",
                    "link_path": f"/projects/{m.project_id}",
                })

        # 4. Material Alerts (Material to Issue, Purchase Shortages, Min-Stock Replenishment)
        for alert in MaterialAlert.objects.select_related("item", "unit", "sales_order", "work_order").filter(status=MaterialAlert.STATUS_OPEN):
            is_shortage = alert.alert_type == MaterialAlert.TYPE_PURCHASE_SHORTAGE
            is_min = alert.alert_type == MaterialAlert.TYPE_MIN_STOCK
            status_lbl = "Purchase Shortage" if is_shortage else ("Low Stock" if is_min else "Material to Issue")
            qty_txt = f"{_fmt_num(alert.quantity_needed)} {alert.unit.code}"
            exceptions.append({
                "id": f"alt-{alert.id}",
                "category": "MATERIAL_SHORTAGE",
                "category_label": "Stock & Material",
                "title": f"{alert.item.code} — {alert.item.name} ({qty_txt})",
                "reference": alert.sales_order.order_number if alert.sales_order else "Stores Minimum Level",
                "severity": "alert" if is_shortage else "warning",
                "timing_badge": status_lbl,
                "status_labels": [status_lbl],
                "due_date": None,
                "due_label": "",
                "blocker_text": f"Shortage blocking {alert.work_order.wo_number}" if (is_shortage and alert.work_order) else "",
                "priority_rank": 4 if is_shortage else 7,
                "owner": alert.owner_role,
                "last_update": f"For {alert.work_order.wo_number}" if alert.work_order else "Below minimum stock",
                "next_action": alert.next_action,
                "link_path": "/purchasing" if alert.owner_role == ROLE_PURCHASE else (f"/orders/{alert.sales_order_id}?tab=materials" if alert.sales_order_id else "/stores"),
            })

        # 5. Production Holds
        for wo in WorkOrder.objects.select_related("sales_order", "project").filter(status=WorkOrder.STATUS_ON_HOLD):
            exceptions.append(_apply_due_urgency({
                "id": f"wo-{wo.id}",
                "category": "PRODUCTION_HOLD",
                "category_label": "Production Paused",
                "title": f"{wo.wo_number} — {wo.sales_order.title}",
                "reference": wo.sales_order.order_number,
                "severity": "alert",
                "timing_badge": "On Hold",
                "status_labels": ["On Hold"],
                "due_date": wo.sales_order.committed_delivery_date.isoformat() if wo.sales_order.committed_delivery_date else None,
                "due_label": "",
                "blocker_text": wo.hold_reason or "Paused on shop floor",
                "priority_rank": 1,
                "owner": ROLE_PRODUCTION,
                "last_update": "Shop floor hold",
                "next_action": "Clear hold and resume work order",
                "link_path": f"/orders/{wo.sales_order_id}?tab=production",
            }, wo.sales_order.committed_delivery_date, today))

        # 6. Due Dispatches (QC-cleared units ready to ship)
        for so in SalesOrder.objects.select_related("project", "customer", "unit").exclude(
            status__in=[SalesOrder.STATUS_DISPATCHED, SalesOrder.STATUS_COMPLETED, SalesOrder.STATUS_CANCELLED]
        ):
            qc_acc = QCInspection.objects.filter(sales_order=so).aggregate(s=Sum("accepted_qty"))["s"] or Decimal("0.000")
            shipped = Shipment.objects.filter(sales_order=so).aggregate(s=Sum("shipped_qty"))["s"] or Decimal("0.000")
            ready = max(Decimal("0.000"), qc_acc - shipped)
            if ready > 0:
                exceptions.append(_apply_due_urgency({
                    "id": f"dsp-{so.id}",
                    "category": "DUE_DISPATCH",
                    "category_label": "Ready to Ship",
                    "title": f"{so.order_number}: {_fmt_num(ready)} {so.unit.code} Ready to Ship",
                    "reference": so.customer.name,
                    "severity": "warning",
                    "timing_badge": "Ready to Ship",
                    "status_labels": ["Ready to Ship"],
                    "due_date": so.committed_delivery_date.isoformat() if so.committed_delivery_date else None,
                    "due_label": "",
                    "blocker_text": "",
                    "priority_rank": 9,
                    "owner": ROLE_DISPATCH,
                    "last_update": f"Shipped {_fmt_num(shipped)} of {_fmt_num(so.quantity)} {so.unit.code}",
                    "next_action": f"Dispatch {_fmt_num(ready)} {so.unit.code} to customer",
                    "link_path": f"/orders/{so.id}?tab=dispatch",
                }, so.committed_delivery_date, today))

        # 7. Outstanding Invoices
        for inv in Invoice.objects.select_related("sales_order", "sales_order__customer").exclude(status=Invoice.STATUS_PAID):
            if inv.open_balance_inr > 0:
                exceptions.append(_apply_due_urgency({
                    "id": f"inv-{inv.id}",
                    "category": "OUTSTANDING_INVOICE",
                    "category_label": "Unpaid Bill",
                    "title": f"{inv.invoice_number} — {_fmt_inr(inv.open_balance_inr)} due",
                    "reference": inv.sales_order.customer.name,
                    "severity": "warning",
                    "timing_badge": inv.status,
                    "status_labels": [inv.status],
                    "due_date": inv.due_date.isoformat() if inv.due_date else None,
                    "due_label": "",
                    "blocker_text": "",
                    "priority_rank": 11,
                    "owner": ROLE_FINANCE,
                    "last_update": f"Total {_fmt_inr(inv.total_amount_inr)} · Paid {_fmt_inr(inv.paid_amount_inr)}",
                    "next_action": "Follow up and record payment",
                    "link_path": f"/orders/{inv.sales_order_id}?tab=finance",
                }, inv.due_date, today))

        # Sort so blocked, overdue, and due-today items always lead the queue
        exceptions.sort(key=lambda e: (e.get("priority_rank", 99), e.get("due_date") or "9999-12-31", e["id"]))

        # Counts before filtering
        counts_by_category = {}
        for row in exceptions:
            counts_by_category[row["category"]] = counts_by_category.get(row["category"], 0) + 1

        filtered = exceptions
        if category_filter:
            filtered = [e for e in filtered if e["category"] == category_filter]
        if search_q:
            filtered = [
                e for e in filtered
                if search_q in e["title"].lower()
                or search_q in e["reference"].lower()
                or search_q in e["owner"].lower()
                or search_q in e["next_action"].lower()
                or search_q in (e.get("blocker_text") or "").lower()
                or search_q in (e.get("last_update") or "").lower()
                or search_q in (e.get("category_label") or "").lower()
                or search_q in (e.get("timing_badge") or "").lower()
            ]

        # KPI metrics
        active_projects_count = Project.objects.exclude(status__in=[Project.STATUS_COMPLETED, Project.STATUS_CANCELLED]).count()
        open_shortage_count = MaterialAlert.objects.filter(status=MaterialAlert.STATUS_OPEN, alert_type=MaterialAlert.TYPE_PURCHASE_SHORTAGE).count()
        stores_issue_count = MaterialAlert.objects.filter(status=MaterialAlert.STATUS_OPEN, alert_type=MaterialAlert.TYPE_STORES_ISSUE).count()
        open_receivables = sum(
            (i.open_balance_inr for i in Invoice.objects.exclude(status=Invoice.STATUS_PAID)),
            Decimal("0.00"),
        )
        pending_qc_total = Decimal("0.000")
        for wo in WorkOrder.objects.exclude(status=WorkOrder.STATUS_CANCELLED):
            insp = QCInspection.objects.filter(work_order=wo, is_reinspection=False).aggregate(s=Sum("inspected_qty"))["s"] or Decimal("0.000")
            pending_qc_total += max(Decimal("0.000"), wo.completed_qty - insp)
        pending_rework_total = sum(
            (rw.pending_reinspection_qty for rw in ReworkItem.objects.exclude(status=ReworkItem.STATUS_CLOSED)),
            Decimal("0.000"),
        )

        return Response({
            "effective_today": today.isoformat(),
            "kpis": {
                "active_projects": active_projects_count,
                "material_to_issue_alerts": stores_issue_count,
                "purchase_shortages": open_shortage_count,
                "pending_qc_qty": str(pending_qc_total),
                "pending_rework_qty": str(pending_rework_total),
                "open_exceptions": len(exceptions),
                "open_receivables_inr": str(open_receivables),
            },
            "counts_by_category": counts_by_category,
            "exceptions": filtered,
        })
