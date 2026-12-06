from django.urls import include, path
from rest_framework.routers import DefaultRouter

from .views import WorkOrderOperationViewSet, WorkOrderViewSet

router = DefaultRouter()
router.register("work-orders", WorkOrderViewSet, basename="work-order")
router.register("operations", WorkOrderOperationViewSet, basename="work-order-operation")

urlpatterns = [
    path("", include(router.urls)),
]
