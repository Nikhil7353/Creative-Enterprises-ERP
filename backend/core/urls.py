from django.urls import include, path
from rest_framework.routers import DefaultRouter

from .views import (
    AuditLogViewSet,
    DemoConfigView,
    GlobalSearchView,
    LoginView,
    MeView,
    NotificationViewSet,
    OwnerDashboardView,
    RunRemindersView,
    UserListView,
)

router = DefaultRouter()
router.register("notifications", NotificationViewSet, basename="notification")
router.register("audit-logs", AuditLogViewSet, basename="audit-log")

urlpatterns = [
    path("auth/login/", LoginView.as_view(), name="auth-login"),
    path("auth/me/", MeView.as_view(), name="auth-me"),
    path("users/", UserListView.as_view(), name="user-list"),
    path("demo-config/", DemoConfigView.as_view(), name="demo-config"),
    path("reminders/", RunRemindersView.as_view(), name="reminders-list"),
    path("reminders/run/", RunRemindersView.as_view(), name="reminders-run"),
    path("search/", GlobalSearchView.as_view(), name="global-search"),
    path("dashboard/", OwnerDashboardView.as_view(), name="owner-dashboard"),
    path("", include(router.urls)),
]
