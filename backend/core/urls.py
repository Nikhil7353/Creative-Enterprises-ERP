from django.urls import include, path
from rest_framework.routers import DefaultRouter
from rest_framework_simplejwt.views import TokenRefreshView

from sales.receivables_api import ReceivablesView, VerifyPaymentView
from sales.indiamart_api import (
    IndiaMartClearTestView,
    IndiaMartEnquiriesView,
    IndiaMartReassignView,
    IndiaMartSettingsView,
    IndiaMartSyncView,
)

from .admin_api import ApprovalCountView, ApprovalsView, RolesView, StaffViewSet
from .views import (
    AuditLogViewSet,
    ChangePasswordView,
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
router.register("admin/users", StaffViewSet, basename="admin-user")

urlpatterns = [
    path("auth/login/", LoginView.as_view(), name="auth-login"),
    path("auth/refresh/", TokenRefreshView.as_view(), name="auth-refresh"),
    path("auth/me/", MeView.as_view(), name="auth-me"),
    path("auth/change-password/", ChangePasswordView.as_view(), name="auth-change-password"),
    path("users/", UserListView.as_view(), name="user-list"),
    path("demo-config/", DemoConfigView.as_view(), name="demo-config"),
    path("reminders/", RunRemindersView.as_view(), name="reminders-list"),
    path("reminders/run/", RunRemindersView.as_view(), name="reminders-run"),
    path("search/", GlobalSearchView.as_view(), name="global-search"),
    path("dashboard/", OwnerDashboardView.as_view(), name="owner-dashboard"),
    path("admin/approvals/", ApprovalsView.as_view(), name="admin-approvals"),
    path("admin/approvals/count/", ApprovalCountView.as_view(), name="admin-approvals-count"),
    path("admin/roles/", RolesView.as_view(), name="admin-roles"),
    path("admin/indiamart/settings/", IndiaMartSettingsView.as_view(), name="admin-indiamart-settings"),
    path("admin/indiamart/sync/", IndiaMartSyncView.as_view(), name="admin-indiamart-sync"),
    path("admin/indiamart/enquiries/", IndiaMartEnquiriesView.as_view(), name="admin-indiamart-enquiries"),
    path(
        "admin/indiamart/enquiries/<int:pk>/reassign/",
        IndiaMartReassignView.as_view(),
        name="admin-indiamart-reassign",
    ),
    path("admin/receivables/", ReceivablesView.as_view(), name="admin-receivables"),
    path("admin/receivables/payments/<int:pk>/verify/", VerifyPaymentView.as_view(), name="admin-verify-payment"),
    path("admin/indiamart/clear-test/", IndiaMartClearTestView.as_view(), name="admin-indiamart-clear-test"),
    path("", include(router.urls)),
]
