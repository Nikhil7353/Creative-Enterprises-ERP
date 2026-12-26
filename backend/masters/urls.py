from django.urls import include, path
from rest_framework.routers import DefaultRouter

from .views import (
    CustomerViewSet,
    ItemViewSet,
    ProductCategoryViewSet,
    ProductViewSet,
    StoreLocationViewSet,
    UnitViewSet,
    VendorViewSet,
)

router = DefaultRouter()
router.register("units", UnitViewSet, basename="unit")
router.register("locations", StoreLocationViewSet, basename="location")
router.register("customers", CustomerViewSet, basename="customer")
router.register("vendors", VendorViewSet, basename="vendor")
router.register("product-categories", ProductCategoryViewSet, basename="product-category")
router.register("products", ProductViewSet, basename="product")
router.register("items", ItemViewSet, basename="item")

urlpatterns = [
    path("", include(router.urls)),
]
