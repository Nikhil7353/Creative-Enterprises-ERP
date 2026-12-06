from django.urls import include, path
from rest_framework.routers import DefaultRouter

from .views import GoodsReceiptViewSet, PurchaseOrderViewSet, PurchaseRequestViewSet

router = DefaultRouter()
router.register("requests", PurchaseRequestViewSet, basename="purchase-request")
router.register("orders", PurchaseOrderViewSet, basename="purchase-order")
router.register("receipts", GoodsReceiptViewSet, basename="goods-receipt")

urlpatterns = [
    path("", include(router.urls)),
]
