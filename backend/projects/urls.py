from django.urls import include, path
from rest_framework.routers import DefaultRouter

from .views import MilestoneViewSet, ProjectViewSet, RequirementViewSet, TaskViewSet

router = DefaultRouter()
router.register("list", ProjectViewSet, basename="project")
router.register("requirements", RequirementViewSet, basename="requirement")
router.register("milestones", MilestoneViewSet, basename="milestone")
router.register("tasks", TaskViewSet, basename="task")

urlpatterns = [
    path("", include(router.urls)),
]
