from __future__ import annotations

from django.contrib import admin

from .models import Education, Experience, ResumeProfile, Skill


@admin.register(ResumeProfile)
class ResumeProfileAdmin(admin.ModelAdmin):
    list_display = ("name", "headline", "email", "location")

    def has_add_permission(self, request):
        # 单例：已存在档案时不再显示“增加”按钮。
        return super().has_add_permission(request) and not ResumeProfile.objects.exists()


@admin.register(Experience)
class ExperienceAdmin(admin.ModelAdmin):
    list_display = ("company", "role", "start", "end", "order")
    list_editable = ("order",)
    ordering = ("order", "id")


@admin.register(Skill)
class SkillAdmin(admin.ModelAdmin):
    list_display = ("group", "name", "level", "evidence_url")
    list_filter = ("group",)
    ordering = ("group", "-level", "name")


@admin.register(Education)
class EducationAdmin(admin.ModelAdmin):
    list_display = ("school", "degree", "major", "start", "end")
    ordering = ("-start", "id")
