from django.conf import settings
from django.conf.urls.static import static
from django.contrib import admin
from django.urls import include, path

urlpatterns = [
    path("admin/", admin.site.urls),
    path("api/", include("core.urls")),
    path("api/masters/", include("masters.urls")),
    path("api/projects/", include("projects.urls")),
    path("api/sales/", include("sales.urls")),
    path("api/inventory/", include("inventory.urls")),
    path("api/purchasing/", include("purchasing.urls")),
    path("api/production/", include("production.urls")),
    path("api/quality/", include("quality.urls")),
    path("api/logistics/", include("logistics.urls")),
    path("api/finance/", include("finance.urls")),
]

if settings.DEBUG:
    urlpatterns += static(settings.MEDIA_URL, document_root=settings.MEDIA_ROOT)
