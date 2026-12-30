"""Owner-only admin APIs: the approvals inbox and staff accounts with their roles."""

from django.contrib.auth.models import Group, User
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError as DjangoValidationError
from django.db import transaction
from django.utils import timezone
from rest_framework import serializers, status, viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView

from .models import ALL_ROLES, ROLE_OWNER
from .permissions import get_primary_role, get_user_roles, require_roles
from .services import log_audit

OwnerOnly = require_roles(ROLE_OWNER)

ROLE_DESCRIPTIONS = {
    "Owner": "Full access, all approvals, user management",
    "Sales": "Leads, contacts, companies, follow-ups, quotations",
    "Design": "Design jobs, drawings, bills of material",
    "Stores": "Stock receipts, issues, reservations, physical counts",
    "Purchase": "Shortages, purchase requests and orders, goods receipt",
    "Production": "BOMs, work orders, shop-floor progress",
    "QC": "Inspections, defects, rework",
    "Dispatch": "Shipments up to QC-cleared quantity",
    "Finance": "Invoices, payments, cost variance",
}


# ---------------------------------------------------------------- approvals


def _name(user) -> str:
    return (user.get_full_name() or user.username) if user else ""


class ApprovalsView(APIView):
    """Everything waiting for the Owner, oldest first, plus recent decisions.

    Quotations are in `pending`; drawings and BOMs from the Design department are in `design`.
    """

    permission_classes = [OwnerOnly]

    def get(self, request):
        from design.services import waiting_for_owner
        from sales.models import Quotation
        from sales.serializers import QuotationSerializer

        design = waiting_for_owner()
        now = timezone.now()
        pending_qs = (
            Quotation.objects.filter(status=Quotation.STATUS_SUBMITTED)
            .select_related("customer", "project", "lead", "product", "unit", "created_by", "rejected_by", "approved_by")
            .order_by("submitted_at", "created_at")
        )
        pending = []
        for q in pending_qs:
            since = q.submitted_at or q.created_at
            pending.append({
                "kind": "quotation",
                "id": q.id,
                "reference": f"{q.quote_number} v{q.version}",
                "title": q.title,
                "counterparty": q.customer.name,
                "amount_inr": str(q.selling_price_inr),
                "requested_by": _name(q.created_by),
                "requested_at": since.isoformat(),
                "waiting_hours": round((now - since).total_seconds() / 3600, 1),
                "quotation": QuotationSerializer(q).data,
            })

        recent_qs = (
            Quotation.objects.filter(approved_at__isnull=False)
            .select_related("customer", "approved_by")
            .order_by("-approved_at")[:8]
        )
        rejected_qs = (
            Quotation.objects.filter(rejected_at__isnull=False)
            .select_related("customer", "rejected_by")
            .order_by("-rejected_at")[:8]
        )
        recent = [
            {
                "kind": "quotation",
                "id": q.id,
                "reference": f"{q.quote_number} v{q.version}",
                "title": q.title,
                "counterparty": q.customer.name,
                "amount_inr": str(q.selling_price_inr),
                "decision": "Approved",
                "decided_by": _name(q.approved_by),
                "decided_at": q.approved_at.isoformat(),
                "note": "",
            }
            for q in recent_qs
        ] + [
            {
                "kind": "quotation",
                "id": q.id,
                "reference": f"{q.quote_number} v{q.version}",
                "title": q.title,
                "counterparty": q.customer.name,
                "amount_inr": str(q.selling_price_inr),
                "decision": "Sent back",
                "decided_by": _name(q.rejected_by),
                "decided_at": q.rejected_at.isoformat(),
                "note": q.rejection_reason,
            }
            for q in rejected_qs
        ]
        recent.sort(key=lambda r: r["decided_at"], reverse=True)

        return Response({
            "counts": {"quotations": len(pending), "design": len(design), "total": len(pending) + len(design)},
            "pending": pending,
            "design": design,
            "recent": recent[:10],
        })


class ApprovalCountView(APIView):
    """Small endpoint for the sidebar badge."""

    permission_classes = [OwnerOnly]

    def get(self, request):
        from datetime import timedelta

        from sales.indiamart import refresh_contacted
        from sales.models import IndiaMartEnquiry, IndiaMartSettings, Lead, Quotation

        n = Quotation.objects.filter(status=Quotation.STATUS_SUBMITTED).count()
        refresh_contacted()
        hours = IndiaMartSettings.load().alert_after_hours
        overdue = (
            IndiaMartEnquiry.objects.filter(
                first_contacted_at__isnull=True,
                lead__isnull=False,
                received_at__lte=timezone.now() - timedelta(hours=hours),
            )
            .exclude(lead__stage__in=[Lead.STAGE_WON, Lead.STAGE_LOST])
            .count()
        )
        from sales.models import SalesPaymentCollection

        payments_pending = SalesPaymentCollection.objects.exclude(status=SalesPaymentCollection.STATUS_VERIFIED).count()
        from design.services import waiting_count

        design = waiting_count()
        return Response({"total": n + design, "quotations": n, "design": design, "indiamart_overdue": overdue, "payments_pending": payments_pending})


# ---------------------------------------------------------------- users & roles


class StaffSerializer(serializers.ModelSerializer):
    roles = serializers.ListField(child=serializers.ChoiceField(choices=ALL_ROLES), required=False)
    primary_role = serializers.SerializerMethodField()
    full_name = serializers.SerializerMethodField()
    password = serializers.CharField(write_only=True, required=False, allow_blank=False, trim_whitespace=False)

    class Meta:
        model = User
        fields = [
            "id",
            "username",
            "first_name",
            "last_name",
            "full_name",
            "email",
            "roles",
            "primary_role",
            "is_active",
            "last_login",
            "date_joined",
            "password",
        ]
        read_only_fields = ["last_login", "date_joined"]

    def to_representation(self, instance):
        data = super().to_representation(instance)
        data["roles"] = get_user_roles(instance)
        return data

    def get_primary_role(self, obj):
        return get_primary_role(obj)

    def get_full_name(self, obj):
        return obj.get_full_name() or obj.username

    def validate_username(self, value):
        value = value.strip()
        qs = User.objects.filter(username__iexact=value)
        if self.instance:
            qs = qs.exclude(pk=self.instance.pk)
        if qs.exists():
            raise serializers.ValidationError("This username is already taken.")
        return value

    def validate(self, attrs):
        if not self.instance:
            if not attrs.get("password"):
                raise serializers.ValidationError({"password": "Set a starting password."})
            if not attrs.get("roles"):
                raise serializers.ValidationError({"roles": "Give the user at least one role."})
        if "roles" in attrs and not attrs["roles"]:
            raise serializers.ValidationError({"roles": "Give the user at least one role."})
        password = attrs.get("password")
        if password:
            candidate = self.instance or User(
                username=attrs.get("username", ""),
                first_name=attrs.get("first_name", ""),
                last_name=attrs.get("last_name", ""),
                email=attrs.get("email", ""),
            )
            try:
                validate_password(password, candidate)
            except DjangoValidationError as exc:
                raise serializers.ValidationError({"password": list(exc.messages)}) from exc
        return attrs


def _set_roles(user: User, roles: list[str]):
    groups = [Group.objects.get_or_create(name=r)[0] for r in dict.fromkeys(roles)]
    user.groups.set(groups)


class StaffViewSet(viewsets.ModelViewSet):
    """Owner creates staff accounts, assigns roles, deactivates people and resets passwords.

    Accounts are never deleted, so their history in the audit log keeps its names.
    """

    permission_classes = [OwnerOnly]
    serializer_class = StaffSerializer
    queryset = User.objects.prefetch_related("groups").order_by("-is_active", "first_name", "username")
    http_method_names = ["get", "post", "patch", "head", "options"]
    search_fields = ["username", "first_name", "last_name", "email"]

    def perform_create(self, serializer):
        roles = serializer.validated_data.pop("roles")
        password = serializer.validated_data.pop("password")
        with transaction.atomic():
            user = serializer.save()
            user.set_password(password)
            user.save()
            _set_roles(user, roles)
            log_audit(
                actor=self.request.user, module="admin", entity_type="User", entity_id=user.id,
                entity_label=user.username, action="CREATE_USER", new_state=", ".join(roles), is_demo=False,
            )

    def perform_update(self, serializer):
        user = serializer.instance
        roles = serializer.validated_data.pop("roles", None)
        serializer.validated_data.pop("password", None)  # passwords change only through set_password
        is_self = user.pk == self.request.user.pk
        if is_self and serializer.validated_data.get("is_active") is False:
            raise ValidationError({"is_active": "You can't deactivate your own account."})
        if is_self and roles is not None and ROLE_OWNER not in roles and not user.is_superuser:
            raise ValidationError({"roles": "You can't remove the Owner role from yourself."})
        before_roles = get_user_roles(user)
        before_active = user.is_active
        with transaction.atomic():
            user = serializer.save()
            if roles is not None:
                _set_roles(user, roles)
            changes = []
            if roles is not None and set(roles) != set(before_roles):
                changes.append(f"roles: {', '.join(before_roles) or '-'} -> {', '.join(roles)}")
            if before_active != user.is_active:
                changes.append("activated" if user.is_active else "deactivated")
            log_audit(
                actor=self.request.user, module="admin", entity_type="User", entity_id=user.id,
                entity_label=user.username, action="UPDATE_USER", new_state="; ".join(changes) or "profile", is_demo=False,
            )

    @action(detail=True, methods=["post"])
    def set_password(self, request, pk=None):
        user = self.get_object()
        password = request.data.get("password") or ""
        if not password:
            raise ValidationError({"password": "Enter a new password."})
        try:
            validate_password(password, user)
        except DjangoValidationError as exc:
            raise ValidationError({"password": list(exc.messages)}) from exc
        user.set_password(password)
        user.save(update_fields=["password"])
        log_audit(
            actor=request.user, module="admin", entity_type="User", entity_id=user.id,
            entity_label=user.username, action="RESET_PASSWORD", is_demo=False,
        )
        return Response(status=status.HTTP_204_NO_CONTENT)


class RolesView(APIView):
    permission_classes = [OwnerOnly]

    def get(self, request):
        counts = {r: 0 for r in ALL_ROLES}
        for user in User.objects.filter(is_active=True).prefetch_related("groups"):
            for r in get_user_roles(user):
                if r in counts:
                    counts[r] += 1
        return Response([
            {"name": r, "description": ROLE_DESCRIPTIONS.get(r, ""), "active_users": counts[r]} for r in ALL_ROLES
        ])
