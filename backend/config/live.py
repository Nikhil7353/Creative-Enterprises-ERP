"""Views and URLs used only on the hosted site (DJANGO_DEBUG=False), where Django also serves the built React app."""

from django.conf import settings
from django.http import FileResponse, Http404, HttpResponse, JsonResponse
from django.urls import path, re_path
from django.views.static import serve
from rest_framework.throttling import AnonRateThrottle

from core.views import LoginView


class LoginThrottle(AnonRateThrottle):
    """Slows down password guessing now that the login page is on the internet."""

    scope = "login"
    rate = "10/min"


class LiveLoginView(LoginView):
    throttle_classes = [LoginThrottle]


def healthz(request):
    """Render's health check. It leaves the database alone so checks don't keep Neon awake."""
    return JsonResponse({"status": "ok"})


def api_not_found(request, *args, **kwargs):
    raise Http404


def react_app(request, *args, **kwargs):
    """Every page address (e.g. /sales/leads) loads the React app, so refresh and shared links work."""
    index = settings.FRONTEND_DIST / "index.html"
    if not index.exists():
        return HttpResponse("The frontend has not been built.", status=503, content_type="text/plain")
    response = FileResponse(index.open("rb"), content_type="text/html")
    response["Cache-Control"] = "no-cache"
    return response


# Must come before the normal API routes so the slower login wins.
before_api = [
    path("healthz", healthz),
    path("api/auth/login/", LiveLoginView.as_view()),
]

after_api = [
    # Product photos are public. Lead documents and drawings are not served here: they need a login check first.
    re_path(r"^media/(?P<path>products/.+)$", serve, {"document_root": settings.MEDIA_ROOT}),
    re_path(r"^(api|media|static)/", api_not_found),
    re_path(r"^", react_app),
]
