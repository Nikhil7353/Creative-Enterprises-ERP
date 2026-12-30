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
    path("api/design/", include("design.urls")),
    path("api/inventory/", include("inventory.urls")),
    path("api/purchasing/", include("purchasing.urls")),
    path("api/production/", include("production.urls")),
    path("api/quality/", include("quality.urls")),
    path("api/logistics/", include("logistics.urls")),
    path("api/finance/", include("finance.urls")),
]

if not settings.HOSTED:
    urlpatterns += static(settings.MEDIA_URL, document_root=settings.MEDIA_ROOT)
else:
    from .live import after_api, before_api

    # Django Admin is left out: its /admin/ address belongs to the Owner's pages in the React app.
    urlpatterns = before_api + [p for p in urlpatterns if str(p.pattern) != "admin/"] + after_api
