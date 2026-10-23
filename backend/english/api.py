from __future__ import annotations

from django.http import HttpRequest, HttpResponse
from ninja import NinjaAPI
from ninja.errors import HttpError
from ninja.security import django_auth

from .models import EnglishLog, VocabSnapshot

english_api = NinjaAPI(
    title="Fristflow English API",
    version="1.0",
    urls_namespace="english_api",
)

SPEAKING_RECENT_LIMIT = 10


def require_staff(request: HttpRequest) -> None:
    if not request.user.is_authenticated:
        raise HttpError(401, "请先登录。")
    if not request.user.is_staff:
        raise HttpError(403, "仅管理员可用。")


@english_api.get("/stats", auth=django_auth)
def english_stats(request: HttpRequest, response: HttpResponse) -> dict:
    """英语学习只读统计；私有数据，响应禁止中间层缓存。"""
    require_staff(request)
    response["Cache-Control"] = "no-store"

    checkins = EnglishLog.objects.order_by("date").values_list("date", flat=True).distinct()
    speaking = EnglishLog.objects.filter(type=EnglishLog.LogType.SPEAKING).order_by(
        "-date", "-id"
    )[:SPEAKING_RECENT_LIMIT]
    return {
        "checkins": [day.isoformat() for day in checkins],
        "vocab_series": [
            {"date": item.date.isoformat(), "known_words": item.known_words}
            for item in VocabSnapshot.objects.order_by("date")
        ],
        "speaking_recent": [
            {
                "date": item.date.isoformat(),
                "duration_min": item.duration_min,
                "material": item.material,
                "score": item.score,
            }
            for item in speaking
        ],
    }
