from django.urls import include, path
from rest_framework.routers import DefaultRouter

from .views import (
    MaterialAlertViewSet,
    StockAdjustmentRequestViewSet,
    StockBalanceViewSet,
    StockMovementViewSet,
    StockReservationViewSet,
)

router = DefaultRouter()
router.register("balances", StockBalanceViewSet, basename="stock-balance")
router.register("reservations", StockReservationViewSet, basename="stock-reservation")
router.register("movements", StockMovementViewSet, basename="stock-movement")
router.register("adjustments", StockAdjustmentRequestViewSet, basename="stock-adjustment")
router.register("alerts", MaterialAlertViewSet, basename="material-alert")

urlpatterns = [
    path("", include(router.urls)),
]
