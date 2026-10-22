from __future__ import annotations

from django.contrib import admin, messages

from .models import Article, ArticleImage, ArticleTag, AuditLog, Revision, SiteSetting, Tag
from .services import ContentStateError, create_article, publish_article, update_article


@admin.register(Article)
class ArticleAdmin(admin.ModelAdmin):
    list_display = ("title", "category", "status", "reviewed", "sensitive_scan_passed", "deleted")
    list_filter = ("category", "status", "reviewed", "sensitive_scan_passed", "deleted")
    search_fields = ("title", "slug", "content_md")
    readonly_fields = ("slug", "published_at", "created_at", "updated_at", "deleted_at")
    filter_horizontal = ()
    actions = ("publish_selected",)

    def get_readonly_fields(self, request, obj=None):
        return ("status", "deleted", "sensitive_scan_passed", *self.readonly_fields)

    def save_model(self, request, obj, form, change):
        try:
            if change:
                data = {field: getattr(obj, field) for field in form.cleaned_data}
                update_article(obj, request.user, **data)
            else:
                create_article(obj, request.user)
        except ContentStateError as exc:
            self.message_user(request, str(exc), level=messages.ERROR)

    @admin.action(description="发布所选文章")
    def publish_selected(self, request, queryset):
        published = 0
        failures: list[str] = []

        for article in queryset:
            if article.status == Article.Status.PUBLISHED:
                continue
            try:
                publish_article(article, request.user)
                published += 1
            except ContentStateError as exc:
                failures.append(f"{article.title}：{exc}")

        if published:
            self.message_user(request, f"已发布 {published} 篇文章。", level=messages.SUCCESS)
        for failure in failures:
            self.message_user(request, failure, level=messages.ERROR)


@admin.register(Tag)
class TagAdmin(admin.ModelAdmin):
    list_display = ("name", "slug")
    readonly_fields = ("slug",)


@admin.register(ArticleTag)
class ArticleTagAdmin(admin.ModelAdmin):
    list_display = ("article", "tag")


@admin.register(ArticleImage)
class ArticleImageAdmin(admin.ModelAdmin):
    list_display = ("article", "file_path", "content_type", "created_at")
    readonly_fields = ("file_path", "content_type")


@admin.register(Revision)
class RevisionAdmin(admin.ModelAdmin):
    list_display = ("article", "saved_at")
    readonly_fields = ("article", "content_md", "saved_at")


@admin.register(AuditLog)
class AuditLogAdmin(admin.ModelAdmin):
    list_display = ("actor", "action", "article", "created_at")
    readonly_fields = ("actor", "action", "article", "detail", "created_at")


@admin.register(SiteSetting)
class SiteSettingAdmin(admin.ModelAdmin):
    list_display = ("key",)
