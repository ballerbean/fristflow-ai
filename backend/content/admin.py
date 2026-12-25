from __future__ import annotations

import os
from urllib.parse import urlparse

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

ARTIFACT_META_FIELD_NAMES = ("meta_gallery", "meta_tool_url", "meta_demo_url", "meta_tech")


def demo_allowed_hosts() -> set[str]:
    """demo iframe 的域名白名单；未配置时为空集合（默认全部拒绝）。"""
    raw = os.getenv("DEMO_EMBED_ALLOWED_HOSTS", "")
    return {host.strip().lower() for host in raw.split(",") if host.strip()}


class ArticleAdminForm(forms.ModelForm):
    """作品（kind=artifact）的 meta 用结构化字段编辑，其他类型仍编辑原始 JSON。"""

    meta_gallery = forms.JSONField(
        required=False,
        label="图片路径列表",
        help_text='JSON 数组，元素为图片路径，如 ["images/a.webp"]。',
    )
    meta_tool_url = forms.CharField(
        required=False,
        label="工具外链",
        help_text="仅允许 https 链接。",
    )
    meta_demo_url = forms.CharField(
        required=False,
        label="Demo 地址",
        help_text="仅允许 https，且域名必须在 DEMO_EMBED_ALLOWED_HOSTS 白名单内。",
    )
    meta_tech = forms.JSONField(
        required=False,
        label="技术栈标签",
        help_text='JSON 数组，元素为字符串，如 ["Python", "Next.js"]。',
    )

    class Meta:
        model = Article
        # 仅用于满足 ModelForm 的 fields 约束、让 admin 的表单工厂拿到全量字段；
        # 动态取可编辑字段，模型新增字段时后台不会漏项。
        fields = tuple(field.name for field in Article._meta.concrete_fields if field.editable)

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        # 新增页面 kind 尚未选择，两组字段都保留；保存时按提交的 kind 决定走哪条路。
        # 注意 Article 主键有 uuid 默认值，必须用 _state.adding 判断是否新增。
        if self.instance._state.adding:
            return
        if self.instance.kind == Article.Kind.ARTIFACT:
            # 作品：meta 由结构化字段组装，不再直接编辑原始 JSON。
            self.fields.pop("meta", None)
            meta = self.instance.meta if isinstance(self.instance.meta, dict) else {}
            self.fields["meta_gallery"].initial = meta.get("gallery", [])
            self.fields["meta_tool_url"].initial = meta.get("tool_url", "")
            self.fields["meta_demo_url"].initial = meta.get("demo_url", "")
            self.fields["meta_tech"].initial = meta.get("tech", [])
        else:
            # 非作品：隐藏作品专用字段，meta 仍按原始 JSON 编辑。
            for name in ARTIFACT_META_FIELD_NAMES:
                self.fields.pop(name, None)

    def clean(self):
        cleaned = super().clean()
        # meta 列是 NOT NULL：JSON 输入框留空时 cleaned_data["meta"] 会是 None，直接落库会
        # 抛 NotNullViolation（表现为后台编辑普通文章 500）。这里兜底成空 dict。
        # 仅在 meta 原始字段存在于表单时生效，作品（artifact）路径已 pop 掉该字段。
        if "meta" in self.fields and cleaned.get("meta") is None:
            cleaned["meta"] = {}
        kind = cleaned.get("kind") or self.instance.kind
        if kind != Article.Kind.ARTIFACT:
            return cleaned

        # 新增页保留原始 meta 输入框，作为基线与结构化字段合并，避免手填 JSON 被丢弃；
        # 编辑页该字段已移除，回退到实例已有 meta。
        base = cleaned.get("meta")
        if not isinstance(base, dict):
            base = self.instance.meta
        meta = dict(base) if isinstance(base, dict) else {}
        updates = {
            "gallery": self._clean_string_list("meta_gallery", "图片路径列表", cleaned),
            "tool_url": self._clean_https_url("meta_tool_url", "工具外链", cleaned),
            "demo_url": self._clean_https_url(
                "meta_demo_url",
                "Demo 地址",
                cleaned,
                allowed_hosts=demo_allowed_hosts(),
            ),
            "tech": self._clean_string_list("meta_tech", "技术栈标签", cleaned),
        }
        for key, value in updates.items():
            if value is None:
                continue  # 该字段已报错或 JSON 语法有误，保留原值
            if value:
                meta[key] = value
            else:
                meta.pop(key, None)
        cleaned["meta"] = meta
        return cleaned

    def _clean_string_list(self, name: str, label: str, cleaned: dict) -> list[str] | None:
        if name not in cleaned:
            return None  # JSON 语法错误已由字段自身报出
        value = cleaned[name]
        if value is None:
            return []
        if not isinstance(value, list) or not all(isinstance(item, str) for item in value):
            self.add_error(name, f"{label}必须是字符串数组。")
            return None
        return [item.strip() for item in value if item.strip()]

    def _clean_https_url(
        self,
        name: str,
        label: str,
        cleaned: dict,
        allowed_hosts: set[str] | None = None,
    ) -> str | None:
        if name not in cleaned:
            return None
        value = str(cleaned[name] or "").strip()
        if not value:
            return ""
        parsed = urlparse(value)
        if parsed.scheme != "https" or not parsed.hostname:
            self.add_error(name, f"{label}必须是有效的 https:// 链接。")
            return None
        if allowed_hosts is not None and parsed.hostname.lower() not in allowed_hosts:
            self.add_error(name, f"{label}的域名不在白名单内（DEMO_EMBED_ALLOWED_HOSTS）。")
            return None
        return value


@admin.register(Article)
class ArticleAdmin(admin.ModelAdmin):
    list_display = (
        "title",
        "category",
        "archive_category",
        "source",
        "kind",
        "status",
        "reviewed",
        "sensitive_scan_passed",
        "is_public",
        "desensitized",
        "deleted",
    )
    list_filter = (
        "archive_category",
        "source",
        "category",
        "kind",
        "status",
        "reviewed",
        "sensitive_scan_passed",
        "is_public",
        "desensitized",
        "deleted",
    )
    search_fields = ("title", "slug", "content_md")
    readonly_fields = ("slug", "published_at", "created_at", "updated_at", "deleted_at")
    filter_horizontal = ()
    actions = (
        "mark_reviewed",
        "unmark_reviewed",
        "mark_public",
        "unmark_public",
        "mark_desensitized",
        "publish_selected",
    )
    form = ArticleAdminForm

    def get_fields(self, request, obj=None):
        fields = list(super().get_fields(request, obj))
        # super() 基于未实例化的表单类，拿不到 __init__ 里按 kind 的裁剪，
        # 这里同步过滤，避免 fieldset 引用已被移除的表单字段。
        if obj is not None and obj.kind == Article.Kind.ARTIFACT:
            return [name for name in fields if name != "meta"]
        if obj is not None:
            return [name for name in fields if name not in ARTIFACT_META_FIELD_NAMES]
        return fields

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
        if not self.has_add_permission(request):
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
                        "正文/标题已修改，人工复核与脱敏确认已重置，"
                        "请重新复核并确认脱敏后再发布。",
                        level=messages.WARNING,
                    )
            else:
                create_article(obj, request.user)
        except ContentStateError as exc:
            self.message_user(request, str(exc), level=messages.ERROR)

    @admin.action(description="标记为已人工复核", permissions=["change"])
    def mark_reviewed(self, request, queryset):
        self._set_reviewed(request, queryset, True)

    @admin.action(description="取消人工复核", permissions=["change"])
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

    @admin.action(description="标记为显式公开", permissions=["change"])
    def mark_public(self, request, queryset):
        self._set_flags(request, queryset, is_public=True)

    @admin.action(description="取消显式公开（已发布将退回草稿）", permissions=["change"])
    def unmark_public(self, request, queryset):
        self._set_flags(request, queryset, is_public=False)

    @admin.action(description="标记为已脱敏确认", permissions=["change"])
    def mark_desensitized(self, request, queryset):
        self._set_flags(request, queryset, desensitized=True)

    def _set_flags(self, request, queryset, **flags):
        changed = 0
        failures: list[str] = []
        for article in queryset:
            if article.deleted:
                failures.append(f"{article.title}：已删除文章不能标记。")
                continue
            try:
                update_article(article, request.user, **flags)
                changed += 1
            except ContentStateError as exc:
                failures.append(f"{article.title}：{exc}")
        if changed:
            self.message_user(request, f"已更新标记 {changed} 篇文章。", level=messages.SUCCESS)
        for failure in failures:
            self.message_user(request, failure, level=messages.ERROR)

    @admin.action(description="发布所选文章", permissions=["change"])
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
    list_display = ("key", "updated_at")

    def save_model(self, request, obj, form, change):
        super().save_model(request, obj, form, change)
        # SiteSetting 编辑不走 services 状态机，在此补审计（操作人 + 键名）。
        AuditLog.objects.create(
            actor=request.user.get_username() or "admin",
            action="site_setting_update" if change else "site_setting_create",
            detail={"key": obj.key},
        )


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
