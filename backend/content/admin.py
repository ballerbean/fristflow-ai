from __future__ import annotations

from django import forms
from django.contrib import admin, messages
from django.core.exceptions import PermissionDenied
from django.http import HttpRequest, HttpResponseRedirect
from django.shortcuts import render
from django.urls import path

from .api import MAX_BULK_FILES, ApiError, _import_markdown_file
from .models import Article, ArticleImage, ArticleTag, AuditLog, Revision, SiteSetting, Tag
from .services import (
    ContentStateError,
    create_article,
    publish_article,
    review_article,
    update_article,
)


@admin.register(Article)
class ArticleAdmin(admin.ModelAdmin):
    list_display = (
        "title",
        "category",
        "kind",
        "status",
        "reviewed",
        "sensitive_scan_passed",
        "deleted",
    )
    list_filter = ("category", "kind", "status", "reviewed", "sensitive_scan_passed", "deleted")
    search_fields = ("title", "slug", "content_md")
    readonly_fields = ("slug", "published_at", "created_at", "updated_at", "deleted_at")
    filter_horizontal = ()
    actions = ("mark_reviewed", "unmark_reviewed", "publish_selected")

    def get_urls(self):
        custom_urls = [
            path(
                "bulk-import/",
                self.admin_site.admin_view(self.bulk_import_view),
                name="content_article_bulkimport",
            ),
        ]
        return custom_urls + super().get_urls()

    def bulk_import_view(self, request: HttpRequest):
        if not self.has_change_permission(request):
            raise PermissionDenied

        context = {
            **self.admin_site.each_context(request),
            "title": "批量导入 Markdown",
            "opts": self.model._meta,
            "max_files": MAX_BULK_FILES,
        }

        if request.method != "POST":
            return render(request, "admin/content/bulk_import.html", context)

        files = request.FILES.getlist("files")
        if not files:
            self.message_user(request, "请选择至少一个 Markdown 文件。", level=messages.ERROR)
            return render(request, "admin/content/bulk_import.html", context)
        if len(files) > MAX_BULK_FILES:
            self.message_user(
                request,
                f"单次最多导入 {MAX_BULK_FILES} 个文件。",
                level=messages.ERROR,
            )
            return render(request, "admin/content/bulk_import.html", context)

        imported: list[str] = []
        failures: list[str] = []
        for file in files:
            try:
                article = _import_markdown_file(request, file)
            except (ApiError, ContentStateError) as exc:
                reason = exc.message if isinstance(exc, ApiError) else str(exc)
                failures.append(f"{file.name or '未命名文件'}：{reason}")
            else:
                imported.append(article["title"])

        summary = f"导入 {len(imported)} 篇，失败 {len(failures)} 篇。"
        if failures:
            summary += "失败原因：" + "；".join(failures)
        if not failures:
            level = messages.SUCCESS
        elif imported:
            level = messages.WARNING
        else:
            level = messages.ERROR
        self.message_user(request, summary, level=level)
        return HttpResponseRedirect(request.path)

    def get_readonly_fields(self, request, obj=None):
        return ("status", "deleted", "sensitive_scan_passed", *self.readonly_fields)

    def save_model(self, request, obj, form, change):
        try:
            if change:
                # 只提交真正改动过的字段：全量回传会让 update_article 误判"内容变更"，
                # 从而把人工复核重置为 False（表现为勾了复核保存后仍是 ❌）。
                previous = Article.objects.get(pk=obj.pk)
                model_fields = {field.name for field in Article._meta.concrete_fields}
                changed = {
                    name: value
                    for name, value in form.cleaned_data.items()
                    if name in model_fields and getattr(previous, name) != value
                }
                update_article(obj, request.user, **changed)
                if {"title", "summary", "content_md"} & set(changed) and form.cleaned_data.get(
                    "reviewed"
                ):
                    self.message_user(
                        request,
                        "正文/标题已修改，人工复核已重置，请重新复核后再发布。",
                        level=messages.WARNING,
                    )
            else:
                create_article(obj, request.user)
        except ContentStateError as exc:
            self.message_user(request, str(exc), level=messages.ERROR)

    @admin.action(description="标记为已人工复核")
    def mark_reviewed(self, request, queryset):
        self._set_reviewed(request, queryset, True)

    @admin.action(description="取消人工复核")
    def unmark_reviewed(self, request, queryset):
        self._set_reviewed(request, queryset, False)

    def _set_reviewed(self, request, queryset, reviewed: bool):
        changed = 0
        failures: list[str] = []

        for article in queryset:
            if article.deleted:
                failures.append(f"{article.title}：已删除文章不能复核。")
                continue
            try:
                review_article(article, request.user, reviewed=reviewed)
                changed += 1
            except ContentStateError as exc:
                failures.append(f"{article.title}：{exc}")

        if changed:
            label = "已标记人工复核" if reviewed else "已取消人工复核"
            self.message_user(request, f"{label} {changed} 篇文章。", level=messages.SUCCESS)
        for failure in failures:
            self.message_user(request, failure, level=messages.ERROR)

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


class SiteSettingForm(forms.ModelForm):
    """home_hero 用独立字段编辑，保存时组装回 value JSON；其他 key 仍编辑原始 JSON。"""

    hero_eyebrow = forms.CharField(label="小标签（eyebrow）", required=False)
    hero_title = forms.CharField(label="主标题", required=False)
    hero_description = forms.CharField(
        label="简介", required=False, widget=forms.Textarea(attrs={"rows": 3})
    )
    hero_button1_label = forms.CharField(label="按钮 1 文案", required=False)
    hero_button1_href = forms.CharField(
        label="按钮 1 链接", required=False, help_text="站内路径，需以 / 开头。"
    )
    hero_button2_label = forms.CharField(label="按钮 2 文案", required=False)
    hero_button2_href = forms.CharField(
        label="按钮 2 链接", required=False, help_text="站内路径，需以 / 开头。"
    )

    class Meta:
        model = SiteSetting
        fields = ("key", "value")

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        if self.instance.pk != "home_hero" or not isinstance(self.instance.value, dict):
            return
        value = self.instance.value
        self.fields["hero_eyebrow"].initial = value.get("eyebrow", "")
        self.fields["hero_title"].initial = value.get("title", "")
        self.fields["hero_description"].initial = value.get("description", "")
        buttons = value.get("buttons")
        if not isinstance(buttons, list):
            buttons = []
        for index in (1, 2):
            item = buttons[index - 1] if index <= len(buttons) else {}
            if not isinstance(item, dict):
                item = {}
            self.fields[f"hero_button{index}_label"].initial = item.get("label", "")
            self.fields[f"hero_button{index}_href"].initial = item.get("href", "")
        # 编辑 home_hero 时 value 由下方字段组装，不给用户直接改 JSON。
        self.fields["value"].widget = forms.HiddenInput()

    def clean(self):
        cleaned = super().clean()
        key = self.instance.pk or cleaned.get("key")
        if key == "home_hero":
            cleaned["value"] = self._build_hero_value(cleaned)
        return cleaned

    def _build_hero_value(self, cleaned: dict) -> dict:
        def text(name: str) -> str:
            return str(cleaned.get(name) or "").strip()

        buttons = []
        for index in (1, 2):
            label = text(f"hero_button{index}_label")
            href = text(f"hero_button{index}_href")
            if not label and not href:
                continue
            if not label:
                self.add_error(f"hero_button{index}_label", "按钮有链接时必须填写文案。")
                continue
            if not (href.startswith("/") and not href.startswith("//")):
                self.add_error(f"hero_button{index}_href", "按钮链接必须是站内路径，以 / 开头。")
                continue
            buttons.append({"label": label, "href": href})
        return {
            "eyebrow": text("hero_eyebrow"),
            "title": text("hero_title"),
            "description": text("hero_description"),
            "buttons": buttons,
        }


@admin.register(SiteSetting)
class SiteSettingAdmin(admin.ModelAdmin):
    form = SiteSettingForm
    list_display = ("key",)

    def get_fieldsets(self, request, obj=None):
        fieldsets = [(None, {"fields": ("key", "value")})]
        if obj is None or obj.pk == "home_hero":
            fieldsets.append(
                (
                    "首页 Hero",
                    {
                        "description": (
                            "仅 key = home_hero 时生效；保存后覆盖上方 value JSON。"
                            "留空的字段由前台回退到内置文案。"
                        ),
                        "fields": (
                            "hero_eyebrow",
                            "hero_title",
                            "hero_description",
                            "hero_button1_label",
                            "hero_button1_href",
                            "hero_button2_label",
                            "hero_button2_href",
                        ),
                    },
                )
            )
        return fieldsets

    def get_readonly_fields(self, request, obj=None):
        return ("key",) if obj is not None else ()
