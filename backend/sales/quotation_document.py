"""Printable quotation: letterhead settings and everything one printed quotation needs."""

from decimal import Decimal

from rest_framework import serializers
from rest_framework.response import Response
from rest_framework.views import APIView

from core.models import ROLE_OWNER, ROLE_SALES
from core.permissions import RoleRequiredPermission
from core.services import log_audit

from .models import QuotationSettings
from .quotation_defaults import state_code


class QuotationSettingsSerializer(serializers.ModelSerializer):
    class Meta:
        model = QuotationSettings
        fields = [
            "company_name", "address", "phone", "gstin",
            "bank_name", "bank_account_no", "bank_branch_ifsc",
            "gst_text", "terms", "updated_at",
        ]
        read_only_fields = ["updated_at"]


class QuotationSettingsView(APIView):
    """Sales reads the letterhead to print a quotation; only the Owner changes it."""

    permission_classes = [RoleRequiredPermission]
    read_roles = [ROLE_OWNER, ROLE_SALES]
    allowed_roles = [ROLE_OWNER]

    def get(self, request):
        return Response(QuotationSettingsSerializer(QuotationSettings.load()).data)

    def patch(self, request):
        obj = QuotationSettings.load()
        serializer = QuotationSettingsSerializer(obj, data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        changed = sorted(k for k, v in serializer.validated_data.items() if getattr(obj, k) != v)
        serializer.save()
        if changed:
            # Field names only: the bank account number stays out of the audit log.
            log_audit(
                actor=request.user, module="sales", entity_type="QuotationSettings", entity_id=obj.pk,
                entity_label="Quotation letterhead", action="UPDATE_QUOTATION_SETTINGS", new_state=", ".join(changed)[:60],
            )
        return Response(serializer.data)


def quotation_document(quote) -> dict:
    customer = quote.customer
    main_amount = quote.selling_price_inr - quote.extra_total_inr
    lines = [{
        "description": quote.title,
        "detail": quote.dimensions,
        "quantity": format(quote.quantity.normalize(), "f"),
        "unit": quote.unit.code,
        "rate": str((main_amount / quote.quantity).quantize(Decimal("0.01"))),
        "amount": str(main_amount),
    }]
    lines += [
        {"description": x["description"], "detail": "", "quantity": "", "unit": "", "rate": x["amount"], "amount": x["amount"]}
        for x in quote.extra_lines
    ]
    address = customer.billing_address or customer.address or ", ".join(p for p in [customer.city, customer.pincode] if p)
    return {
        "id": quote.id,
        "quote_number": quote.quote_number,
        "version": quote.version,
        "date": (quote.submitted_at or quote.created_at).isoformat(),
        "status": quote.status,
        "enquiry_ref": quote.enquiry_ref,
        "enquiry_date": quote.enquiry_date,
        "delivery_term": quote.delivery_term,
        "despatch_mode": quote.despatch_mode,
        "vendor_code": quote.vendor_code,
        "payment_mode": quote.payment_mode,
        "payment_term": quote.payment_term,
        "quote_validity": quote.quote_validity,
        "destination": quote.destination,
        "customer": {
            "name": customer.name,
            "address": address,
            "state": customer.state,
            "state_code": state_code(customer.state, customer.gstin),
        },
        "ship_to": quote.ship_to,
        "lines": lines,
        "total": str(quote.selling_price_inr),
        "letterhead": QuotationSettingsSerializer(QuotationSettings.load()).data,
    }
