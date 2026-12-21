import os

from django.http import JsonResponse
from django.urls import path

EXPECTED_KEYS = [
    "DATABASE_URL",
    "DJANGO_SECRET_KEY",
    "DJANGO_DEBUG",
    "DJANGO_ALLOWED_HOSTS",
]


def health(request):
    return JsonResponse(
        {
            "status": "ok",
            "configured": {name: bool(os.environ.get(name)) for name in EXPECTED_KEYS},
        }
    )


urlpatterns = [
    path("health/", health),
]
