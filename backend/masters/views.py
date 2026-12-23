from django.db.models import Q
from django.db.models.deletion import ProtectedError
from rest_framework import viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response

from core.models import ROLE_OWNER, ROLE_PURCHASE, ROLE_SALES, ROLE_STORES
from core.permissions import RoleRequiredPermission
from core.services import log_audit
from .models import Customer, Item, Product, ProductImage, StoreLocation, Unit, Vendor
from .serializers import (
    CustomerLookupSerializer,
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
    queryset = Customer.objects.select_related("assigned_to").all()
    serializer_class = CustomerSerializer
    permission_classes = [RoleRequiredPermission]
    allowed_roles = [ROLE_OWNER, ROLE_SALES]
    filterset_fields = ["company_type", "is_active", "city"]
    search_fields = ["code", "name", "city", "contact_person", "industry_segment", "gstin"]

    @action(detail=False, methods=["get"], url_path="lookup")
    def lookup(self, request):
        q = (request.query_params.get("q") or "").strip()
        try:
            limit = min(100, max(1, int(request.query_params.get("limit", 40))))
        except ValueError:
            limit = 40
        qs = Customer.objects.filter(is_active=True)
        if q:
            qs = qs.filter(
                Q(name__icontains=q)
                | Q(code__icontains=q)
                | Q(city__icontains=q)
                | Q(company_type__icontains=q)
            )
        qs = qs.order_by("name")[:limit]
        return Response(CustomerLookupSerializer(qs, many=True).data)

    def perform_destroy(self, instance):
        try:
            instance.delete()
        except ProtectedError as exc:
            raise ValidationError({"detail": "This company is used by other records and cannot be deleted."}) from exc

    def perform_create(self, serializer):
        extra = {"is_demo": False}
        if not serializer.validated_data.get("assigned_to"):
            extra["assigned_to"] = self.request.user
        obj = serializer.save(**extra)
        log_audit(
            actor=self.request.user,
            module="masters",
            entity_type="Customer",
            entity_id=obj.id,
            entity_label=f"{obj.code} — {obj.name} ({obj.company_type})",
            action="CREATE_COMPANY",
            new_state=f"{obj.company_type} · Active",
            is_demo=False,
        )

    def perform_update(self, serializer):
        obj = serializer.save()
        log_audit(
            actor=self.request.user,
            module="masters",
            entity_type="Customer",
            entity_id=obj.id,
            entity_label=f"{obj.code} — {obj.name} ({obj.company_type})",
            action="UPDATE_COMPANY",
            new_state=f"{obj.company_type} · {'Active' if obj.is_active else 'Inactive'}",
            is_demo=False,
        )


class VendorViewSet(_AuditedMasterMixin, viewsets.ModelViewSet):
    queryset = Vendor.objects.all()
    serializer_class = VendorSerializer
    permission_classes = [RoleRequiredPermission]
    allowed_roles = [ROLE_OWNER, ROLE_PURCHASE]
    search_fields = ["code", "name", "city"]


class ProductViewSet(_AuditedMasterMixin, viewsets.ModelViewSet):
    queryset = Product.objects.select_related("unit").prefetch_related("images").all()
    serializer_class = ProductSerializer
    permission_classes = [RoleRequiredPermission]
    allowed_roles = [ROLE_OWNER, ROLE_SALES]
    filterset_fields = ["category", "is_active"]
    search_fields = ["code", "name", "category", "description"]

    def _uploaded_images(self):
        return self.request.FILES.getlist("images") or self.request.FILES.getlist("image")

    def _validate_uploaded_images(self, files):
        if len(files) > 5:
            raise ValidationError({"images": "Upload up to 5 product images."})
        allowed_types = {"image/jpeg", "image/png", "image/webp", "image/gif"}
        for file in files:
            content_type = getattr(file, "content_type", "")
            if content_type and content_type not in allowed_types:
                raise ValidationError({"images": "Upload JPG, PNG, WEBP, or GIF images only."})
            if file.size > 5 * 1024 * 1024:
                raise ValidationError({"images": "Each product image must be 5 MB or smaller."})

    def create(self, request, *args, **kwargs):
        self._validate_uploaded_images(self._uploaded_images())
        return super().create(request, *args, **kwargs)

    def update(self, request, *args, **kwargs):
        self._validate_uploaded_images(self._uploaded_images())
        return super().update(request, *args, **kwargs)

    def _save_uploaded_images(self, product, replace=False):
        files = self._uploaded_images()
        if not files:
            return
        if replace:
            product.images.all().delete()
        for file in files:
            ProductImage.objects.create(product=product, image=file)

    def perform_create(self, serializer):
        obj = serializer.save(is_demo=False)
        self._save_uploaded_images(obj)
        log_audit(
            actor=self.request.user,
            module="masters",
            entity_type="Product",
            entity_id=obj.id,
            entity_label=f"{obj.code} — {obj.name}",
            action="CREATE_PRODUCT",
            new_state="Active",
            is_demo=False,
        )

    def perform_update(self, serializer):
        obj = serializer.save()
        self._save_uploaded_images(obj, replace=True)
        log_audit(
            actor=self.request.user,
            module="masters",
            entity_type="Product",
            entity_id=obj.id,
            entity_label=f"{obj.code} — {obj.name}",
            action="UPDATE_PRODUCT",
            new_state="Active" if obj.is_active else "Inactive",
            is_demo=False,
        )


class ItemViewSet(_AuditedMasterMixin, viewsets.ModelViewSet):
    queryset = Item.objects.select_related("unit", "default_location", "preferred_vendor").all()
    serializer_class = ItemSerializer
    permission_classes = [RoleRequiredPermission]
    allowed_roles = [ROLE_OWNER, ROLE_STORES, ROLE_PURCHASE]
    search_fields = ["code", "name", "category"]
