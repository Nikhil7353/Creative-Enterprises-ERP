from django.urls import include, path
from rest_framework.routers import DefaultRouter

from .views import BOMViewSet, QuotationViewSet, SalesOrderViewSet

router = DefaultRouter()
router.register("quotations", QuotationViewSet, basename="quotation")
router.register("orders", SalesOrderViewSet, basename="sales-order")
router.register("boms", BOMViewSet, basename="bom")

urlpatterns = [
    path("", include(router.urls)),
]
