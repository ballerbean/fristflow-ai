from __future__ import annotations

from django.contrib import admin
from django.db.models import QuerySet
from django.utils import timezone

from .models import CourseLesson, EnglishLog, VocabSnapshot


@admin.register(EnglishLog)
class EnglishLogAdmin(admin.ModelAdmin):
    list_display = ("date", "type", "duration_min", "material", "score")
    list_editable = ("type", "duration_min", "material", "score")
    list_filter = ("date", "type")
    search_fields = ("material", "note")
    ordering = ("-date", "-id")


@admin.register(VocabSnapshot)
class VocabSnapshotAdmin(admin.ModelAdmin):
    list_display = ("date", "known_words", "source")
    list_editable = ("known_words", "source")
    list_filter = ("date",)
    ordering = ("-date",)


@admin.register(CourseLesson)
class CourseLessonAdmin(admin.ModelAdmin):
    list_display = ("book", "lesson_no", "title", "status", "finished_at")
    list_filter = ("book", "status")
    search_fields = ("title",)
    list_editable = ("status", "title")
    ordering = ("book", "lesson_no")
    actions = ("mark_done_today",)

    @admin.action(description="标记为已完成（今天）")
    def mark_done_today(self, request, queryset: QuerySet[CourseLesson]) -> None:
        """把所选课时置为已完成；完成日期为空时补今天，已有日期的保留原日期。"""
        today = timezone.localdate()
        queryset.filter(finished_at__isnull=True).update(finished_at=today)
        updated = queryset.update(status=CourseLesson.Status.DONE)
        self.message_user(request, f"已将 {updated} 个课时标记为已完成。")
