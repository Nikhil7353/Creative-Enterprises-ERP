from rest_framework import viewsets

from core.models import ROLE_OWNER, ROLE_PURCHASE, ROLE_SALES, ROLE_STORES
from core.permissions import RoleRequiredPermission
from core.services import log_audit
from .models import Customer, Item, Product, StoreLocation, Unit, Vendor
from .serializers import (
    CustomerSerializer,
    ItemSerializer,
    ProductSerializer,
    StoreLocationSerializer,
    UnitSerializer,
    VendorSerializer,
)


class _AuditedMasterMixin:
    entity_label_field = "code"

    def perform_create(self, serializer):
        obj = serializer.save()
        log_audit(
            actor=self.request.user,
            module="masters",
            entity_type=obj.__class__.__name__,
            entity_id=obj.id,
            entity_label=f"{getattr(obj, 'code', '')} — {getattr(obj, 'name', '')}".strip(" —"),
            action=f"CREATE_{obj.__class__.__name__.upper()}",
            new_state="Active",
            is_demo=getattr(obj, "is_demo", False),
        )

    def perform_update(self, serializer):
        obj = serializer.save()
        log_audit(
            actor=self.request.user,
            module="masters",
            entity_type=obj.__class__.__name__,
            entity_id=obj.id,
            entity_label=f"{getattr(obj, 'code', '')} — {getattr(obj, 'name', '')}".strip(" —"),
            action=f"UPDATE_{obj.__class__.__name__.upper()}",
            new_state="Updated",
            is_demo=getattr(obj, "is_demo", False),
        )


class UnitViewSet(_AuditedMasterMixin, viewsets.ModelViewSet):
    queryset = Unit.objects.all()
    serializer_class = UnitSerializer
    permission_classes = [RoleRequiredPermission]
    allowed_roles = [ROLE_OWNER, ROLE_STORES]
    search_fields = ["code", "name"]


class StoreLocationViewSet(_AuditedMasterMixin, viewsets.ModelViewSet):
    queryset = StoreLocation.objects.all()
    serializer_class = StoreLocationSerializer
    permission_classes = [RoleRequiredPermission]
    allowed_roles = [ROLE_OWNER, ROLE_STORES]
    search_fields = ["code", "name"]


class CustomerViewSet(_AuditedMasterMixin, viewsets.ModelViewSet):
    queryset = Customer.objects.all()
    serializer_class = CustomerSerializer
    permission_classes = [RoleRequiredPermission]
    allowed_roles = [ROLE_OWNER, ROLE_SALES]
    search_fields = ["code", "name", "city", "contact_person"]


class VendorViewSet(_AuditedMasterMixin, viewsets.ModelViewSet):
    queryset = Vendor.objects.all()
    serializer_class = VendorSerializer
    permission_classes = [RoleRequiredPermission]
    allowed_roles = [ROLE_OWNER, ROLE_PURCHASE]
    search_fields = ["code", "name", "city"]


class ProductViewSet(_AuditedMasterMixin, viewsets.ModelViewSet):
    queryset = Product.objects.select_related("unit").all()
    serializer_class = ProductSerializer
    permission_classes = [RoleRequiredPermission]
    allowed_roles = [ROLE_OWNER, ROLE_SALES]
    search_fields = ["code", "name", "category"]


class ItemViewSet(_AuditedMasterMixin, viewsets.ModelViewSet):
    queryset = Item.objects.select_related("unit", "default_location", "preferred_vendor").all()
    serializer_class = ItemSerializer
    permission_classes = [RoleRequiredPermission]
    allowed_roles = [ROLE_OWNER, ROLE_STORES, ROLE_PURCHASE]
    search_fields = ["code", "name", "category"]
