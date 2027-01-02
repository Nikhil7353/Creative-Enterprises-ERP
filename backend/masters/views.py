from django.db import IntegrityError, transaction
from django.db.models import Q
from django.db.models.deletion import ProtectedError
from rest_framework import viewsets
from rest_framework.decorators import action
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response

from core.models import ROLE_OWNER, ROLE_PURCHASE, ROLE_SALES, ROLE_STORES, get_effective_today
from core.permissions import RoleRequiredPermission, user_has_any_role
from core.services import log_audit, notify_role
from .company_identity import describe_match, find_matches, next_company_code, person_name
from .models import Customer, Item, Product, ProductCategory, ProductImage, ProductPriceChange, StoreLocation, Unit, Vendor
from .serializers import (
    CustomerLookupSerializer,
    CustomerSerializer,
    ItemSerializer,
    ProductCategorySerializer,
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
    queryset = Customer.objects.select_related("assigned_to", "created_by").all()
    serializer_class = CustomerSerializer
    permission_classes = [RoleRequiredPermission]
    allowed_roles = [ROLE_OWNER, ROLE_SALES]
    action_roles = {"destroy": [ROLE_OWNER]}
    filterset_fields = ["company_type", "is_active", "city"]
    search_fields = ["code", "name", "city", "contact_person", "industry_segment", "gstin"]

    def _check_credit_limit(self, serializer):
        """How much credit a company gets is the Owner's decision."""
        limit = serializer.validated_data.get("credit_limit_inr")
        current = serializer.instance.credit_limit_inr if serializer.instance else 0
        if limit is not None and limit != current and not user_has_any_role(self.request.user, [ROLE_OWNER]):
            raise ValidationError({"credit_limit_inr": "Only the Owner can set a credit limit."})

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

    def _matches(self, data):
        fields = ("name", "phone", "gstin", "email", "city", "company_type")
        return find_matches(**{f: str(data.get(f) or "") for f in fields}, exclude_id=data.get("exclude") or None)

    @action(detail=False, methods=["post"])
    def check(self, request):
        """Companies already in the system that look like the one being typed."""
        return Response({
            "matches": [describe_match(m, request.user) for m in self._matches(request.data)],
            "can_override": user_has_any_role(request.user, [ROLE_OWNER]),
        })

    def create(self, request, *args, **kwargs):
        serializer = self.get_serializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        matches = self._matches(serializer.validated_data)
        owner = user_has_any_role(request.user, [ROLE_OWNER])
        blocked = any(strong for _, strong, _ in matches) and not owner
        if matches and (blocked or request.data.get("confirm_duplicate") is not True):
            first = describe_match(matches[0], request.user)
            by = "you" if first["created_by_me"] else first["created_by_name"]
            return Response({
                "detail": f"{first['name']} ({first['code']}) is already in the system{f', added by {by}' if by else ''}.",
                "duplicates": [describe_match(m, request.user) for m in matches],
                "can_confirm": not blocked,
            }, status=409)
        self.perform_create(serializer)
        if matches and not owner:
            notify_role(
                role_name=ROLE_OWNER, title=f"Possible double entry: {serializer.instance.name}",
                message=f"{person_name(request.user)} added {serializer.instance.name}. {matches[0][0].name} ({matches[0][0].code}) was already there.",
                link_path="/sales/companies", entity_type="Customer", entity_id=serializer.instance.id, is_demo=False,
            )
        return Response(serializer.data, status=201)

    def perform_create(self, serializer):
        self._check_credit_limit(serializer)
        extra = {"is_demo": False, "created_by": self.request.user}
        if not serializer.validated_data.get("assigned_to"):
            extra["assigned_to"] = self.request.user
        if serializer.validated_data.get("code"):
            obj = serializer.save(**extra)
        else:
            obj = self._save_with_serial(serializer, extra)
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

    @staticmethod
    def _save_with_serial(serializer, extra):
        kind = serializer.validated_data.get("company_type") or Customer.COMPANY_TYPE_INDUSTRIAL
        for attempt in range(5):
            try:
                with transaction.atomic():
                    return serializer.save(**extra, code=next_company_code(kind, get_effective_today()))
            except IntegrityError:  # two people saved at the same moment: take the next number
                if attempt == 4:
                    raise

    def perform_update(self, serializer):
        self._check_credit_limit(serializer)
        # A company keeps its serial number for life.
        keep = {} if serializer.validated_data.get("code") else {"code": serializer.instance.code}
        obj = serializer.save(**keep)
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


MAX_PRODUCT_IMAGES = 5


def product_usage() -> dict:
    """Per product id: open leads that include it, quotations made for it, and the last quotation date."""
    from sales.models import Lead, LeadProduct, Quotation

    closed = [Lead.STAGE_WON, Lead.STAGE_LOST]
    open_leads: dict[int, set] = {}
    for product_id, lead_id in LeadProduct.objects.filter(product__isnull=False).exclude(lead__stage__in=closed).values_list("product_id", "lead_id"):
        open_leads.setdefault(product_id, set()).add(lead_id)
    for product_id, lead_id in Lead.objects.filter(product__isnull=False).exclude(stage__in=closed).values_list("product_id", "id"):
        open_leads.setdefault(product_id, set()).add(lead_id)

    quotes: dict[int, set] = {}
    last_quoted: dict[int, str] = {}
    for product_id, number, created in Quotation.objects.filter(product__isnull=False).values_list("product_id", "quote_number", "created_at"):
        quotes.setdefault(product_id, set()).add(number)
        day = created.date().isoformat()
        if day > last_quoted.get(product_id, ""):
            last_quoted[product_id] = day

    return {
        pid: {
            "open_leads": len(open_leads.get(pid, ())),
            "quotations": len(quotes.get(pid, ())),
            "last_quoted_on": last_quoted.get(pid),
        }
        for pid in set(open_leads) | set(quotes)
    }


class ProductCategoryViewSet(viewsets.ModelViewSet):
    """Product categories. Sales and the Owner add them from the product form; only the Owner renames or retires one."""

    queryset = ProductCategory.objects.all()
    serializer_class = ProductCategorySerializer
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

    def get_serializer_context(self):
        from django.db.models import Count

        context = super().get_serializer_context()
        context["category_counts"] = dict(Product.objects.values("category").annotate(n=Count("id")).values_list("category", "n"))
        return context

    def perform_create(self, serializer):
        category = serializer.save(created_by=self.request.user)
        log_audit(
            actor=self.request.user,
            module="masters",
            entity_type="ProductCategory",
            entity_id=category.id,
            entity_label=category.name,
            action="CREATE_PRODUCT_CATEGORY",
            new_state="Active",
            is_demo=False,
        )

    def perform_update(self, serializer):
        old_name = serializer.instance.name
        was_active = serializer.instance.is_active
        category = serializer.save()
        moved = 0
        if category.name != old_name:
            # Products store the category by name, so a rename carries over to every product in it.
            moved = Product.objects.filter(category=old_name).update(category=category.name)
        log_audit(
            actor=self.request.user,
            module="masters",
            entity_type="ProductCategory",
            entity_id=category.id,
            entity_label=category.name,
            action="UPDATE_PRODUCT_CATEGORY",
            previous_state=f"{old_name} ({'Active' if was_active else 'Retired'})",
            new_state=f"{category.name} ({'Active' if category.is_active else 'Retired'})",
            details={"products_renamed": moved} if moved else None,
            is_demo=False,
        )


class ProductViewSet(_AuditedMasterMixin, viewsets.ModelViewSet):
    queryset = Product.objects.select_related("unit").prefetch_related("images", "price_changes__changed_by").all()
    serializer_class = ProductSerializer
    permission_classes = [RoleRequiredPermission]
    allowed_roles = [ROLE_OWNER, ROLE_SALES]
    filterset_fields = ["category", "is_active"]
    search_fields = ["code", "name", "category", "description"]

    def get_serializer_context(self):
        context = super().get_serializer_context()
        if self.action in ("list", "retrieve", "update", "partial_update", "create"):
            context["product_usage"] = product_usage()
        return context

    def _uploaded_images(self):
        return self.request.FILES.getlist("images") or self.request.FILES.getlist("image")

    def _removed_image_ids(self):
        raw = self.request.data.getlist("remove_image_ids") if hasattr(self.request.data, "getlist") else self.request.data.get("remove_image_ids", [])
        if isinstance(raw, str):
            raw = [raw]
        ids = []
        for value in raw or []:
            for part in str(value).split(","):
                if part.strip().isdigit():
                    ids.append(int(part.strip()))
        return ids

    def _validate_uploaded_images(self, files, product=None):
        kept = 0
        if product is not None:
            kept = product.images.exclude(id__in=self._removed_image_ids()).count()
        if kept + len(files) > MAX_PRODUCT_IMAGES:
            room = max(0, MAX_PRODUCT_IMAGES - kept)
            raise ValidationError({"images": f"A product can have up to {MAX_PRODUCT_IMAGES} photos. It has {kept}, so you can add {room} more."})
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
        self._validate_uploaded_images(self._uploaded_images(), product=self.get_object())
        return super().update(request, *args, **kwargs)

    def _save_uploaded_images(self, product, replace=False):
        """New photos are added to the gallery. remove_image_ids deletes chosen ones; replace=True clears it first."""
        removed = self._removed_image_ids()
        if replace:
            product.images.all().delete()
        elif removed:
            for image in product.images.filter(id__in=removed):
                image.image.delete(save=False)
                image.delete()
        for file in self._uploaded_images():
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
        old_price = serializer.instance.base_selling_price_inr
        was_active = serializer.instance.is_active
        obj = serializer.save()
        self._save_uploaded_images(obj)
        details = None
        if obj.base_selling_price_inr != old_price:
            ProductPriceChange.objects.create(
                product=obj,
                old_price_inr=old_price,
                new_price_inr=obj.base_selling_price_inr,
                changed_by=self.request.user,
            )
            details = {"old_price_inr": str(old_price), "new_price_inr": str(obj.base_selling_price_inr)}
            if not user_has_any_role(self.request.user, [ROLE_OWNER]):
                who = self.request.user.get_full_name() or self.request.user.username
                notify_role(
                    role_name=ROLE_OWNER,
                    title=f"Price changed: {obj.code}",
                    message=f"{who} changed {obj.name} from ₹{old_price:,.2f} to ₹{obj.base_selling_price_inr:,.2f}.",
                    link_path="/sales/products",
                    entity_type="Product",
                    entity_id=obj.id,
                    is_demo=False,
                )
        log_audit(
            actor=self.request.user,
            module="masters",
            entity_type="Product",
            entity_id=obj.id,
            entity_label=f"{obj.code} — {obj.name}",
            action="UPDATE_PRODUCT",
            previous_state="Active" if was_active else "Inactive",
            new_state="Active" if obj.is_active else "Inactive",
            details=details,
            is_demo=False,
        )


class ItemViewSet(_AuditedMasterMixin, viewsets.ModelViewSet):
    queryset = Item.objects.select_related("unit", "default_location", "preferred_vendor").all()
    serializer_class = ItemSerializer
    permission_classes = [RoleRequiredPermission]
    allowed_roles = [ROLE_OWNER, ROLE_STORES, ROLE_PURCHASE]
    search_fields = ["code", "name", "category"]
