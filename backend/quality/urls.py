from django.urls import include, path
from rest_framework.routers import DefaultRouter

from .views import QCInspectionViewSet, ReworkItemViewSet

router = DefaultRouter()
router.register("inspections", QCInspectionViewSet, basename="qc-inspection")
router.register("rework", ReworkItemViewSet, basename="rework-item")

urlpatterns = [
    path("", include(router.urls)),
]
