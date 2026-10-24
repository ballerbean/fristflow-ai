from __future__ import annotations

from collections import defaultdict

from django.db.models import Count, Q
from django.http import HttpRequest, HttpResponse
from ninja import NinjaAPI
from ninja.errors import HttpError
from ninja.security import django_auth

from content.models import Article

from .models import COURSE_TOTALS, CourseBook, CourseLesson, EnglishLog, VocabSnapshot

english_api = NinjaAPI(
    title="Fristflow English API",
    version="1.0",
    urls_namespace="english_api",
)

SPEAKING_RECENT_LIMIT = 10
COURSE_RECENT_LIMIT = 3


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
    return _build_stats()


# ── 公开只读接口：供公开板块 /english 的学习看板使用（无敏感字段） ──
english_api_public = NinjaAPI(
    title="Fristflow English Public API",
    version="1.0",
    urls_namespace="english_api_public",
)


@english_api_public.get("/stats")
def english_stats_public(request: HttpRequest, response: HttpResponse) -> dict:
    """公开学习看板数据：仅打卡日期、词汇量序列、口语时长/材料/评分，不含备注与音频。"""
    response["Cache-Control"] = "public, max-age=60"
    return _build_stats()


@english_api_public.get("/courses")
def public_courses(request: HttpRequest, response: HttpResponse) -> dict:
    """教材进度索引：只给聚合计数与最近完成的少量条目，不含课时明细、课文与音频。"""
    response["Cache-Control"] = "no-store"
    return {"books": _build_course_books()}


def _build_course_books() -> list[dict]:
    """5 本教材全部返回（含 0 进度）；total 取自 COURSE_TOTALS，不随录入进度变化。"""
    counts = {
        row["book"]: row
        for row in CourseLesson.objects.values("book").annotate(
            done=Count("id", filter=Q(status=CourseLesson.Status.DONE)),
            learning=Count("id", filter=Q(status=CourseLesson.Status.LEARNING)),
        )
    }
    finished = list(
        CourseLesson.objects.filter(
            status=CourseLesson.Status.DONE, finished_at__isnull=False
        ).order_by("book", "-finished_at", "-lesson_no")
    )
    # 关联笔记只在文章已发布时给出 slug，公开接口不得因课时索引泄露草稿；
    # 用 values_list 取 slug 而非 select_related，避免把正文 content_md 读进内存。
    public_slugs = dict(
        Article.published.filter(
            pk__in={item.article_id for item in finished if item.article_id}
        ).values_list("id", "slug")
    )
    recent: dict[str, list[dict]] = defaultdict(list)
    for item in finished:
        if len(recent[item.book]) >= COURSE_RECENT_LIMIT:
            continue
        recent[item.book].append(
            {
                "lesson_no": item.lesson_no,
                "title": item.title,
                "finished_at": item.finished_at.isoformat(),
                "article_slug": public_slugs.get(item.article_id),
            }
        )
    return [
        {
            "book": book,
            "label": label,
            "total": COURSE_TOTALS[book],
            "done": counts.get(book, {}).get("done", 0),
            "learning": counts.get(book, {}).get("learning", 0),
            "recent": recent.get(book, []),
        }
        for book, label in CourseBook.choices
    ]


def _build_stats() -> dict:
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
