from django.urls import include, path
from rest_framework.routers import DefaultRouter

from .crm_views import (
    FollowUpViewSet,
    LeadSourceViewSet,
    LeadViewSet,
    SalesActivityNoteView,
    SalesContactViewSet,
    SalesDashboardView,
    SalesPaymentCollectionViewSet,
    SalesTaskViewSet,
)
from .dashboard_trend import SalesDashboardTrendView
from .quotation_document import QuotationSettingsView
from .team_target import TeamTargetView
from .views import BOMViewSet, QuotationViewSet, SalesOrderViewSet

router = DefaultRouter()
router.register("quotations", QuotationViewSet, basename="quotation")
router.register("orders", SalesOrderViewSet, basename="sales-order")
router.register("boms", BOMViewSet, basename="bom")
router.register("crm/leads", LeadViewSet, basename="crm-lead")
router.register("crm/contacts", SalesContactViewSet, basename="crm-contact")
router.register("crm/followups", FollowUpViewSet, basename="crm-followup")
router.register("crm/payments", SalesPaymentCollectionViewSet, basename="crm-payment")
router.register("crm/tasks", SalesTaskViewSet, basename="crm-task")
router.register("crm/lead-sources", LeadSourceViewSet, basename="crm-lead-source")

urlpatterns = [
    path("crm/dashboard/", SalesDashboardView.as_view(), name="sales-crm-dashboard"),
    path("crm/dashboard/trend/", SalesDashboardTrendView.as_view(), name="sales-crm-dashboard-trend"),
    path("crm/team-target/", TeamTargetView.as_view(), name="sales-crm-team-target"),
    path("crm/activity-note/", SalesActivityNoteView.as_view(), name="sales-crm-activity-note"),
    path("quotation-settings/", QuotationSettingsView.as_view(), name="quotation-settings"),
    path("", include(router.urls)),
]
