from __future__ import annotations

from django.contrib import admin

from .models import EnglishLog, VocabSnapshot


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
