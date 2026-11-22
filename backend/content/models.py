from __future__ import annotations

import uuid

from django.core.exceptions import ValidationError
from django.db import models
from django.utils import timezone
from django.utils.text import slugify

from .sensitive_rules import scan_sensitive


class PublishedArticleManager(models.Manager):
    """公开内容的唯一查询入口。"""

    def get_queryset(self):
        return super().get_queryset().filter(
            status=Article.Status.PUBLISHED,
            reviewed=True,
            sensitive_scan_passed=True,
            deleted=False,
        )


class Article(models.Model):
    """站点内容条目，kind 决定前台的消费形态。

    meta 契约（不强制校验，由发布流程按 kind 自行约定）：
    - kind=feature：entry_url 为功能入口，站内用相对路径（如 /ledger），外链用 https；
      status 取 online | building | archived；tech 为技术栈短标签数组（可选）。
    - kind=artifact：gallery / tool_url / demo_url / tech，见 ArticleAdminForm。
    """

    class Category(models.TextChoices):
        RESUME = "resume", "简历"
        WORK = "work", "工作"
        NOTES = "notes", "笔记"
        PROJECT = "project", "项目"
        AI = "ai", "AI探索"
        ENGLISH = "english", "英语"
        PORTFOLIO = "portfolio", "作品集"

    class Kind(models.TextChoices):
        ARTICLE = "article", "文章"
        ARTIFACT = "artifact", "作品"
        FEATURE = "feature", "功能"
        LOG = "log", "日志"
        # 课程笔记：教材课次的结构化学习笔记（英语板块），与普通文章分开索引。
        LESSON = "lesson", "课程笔记"

    class Status(models.TextChoices):
        DRAFT = "draft", "草稿"
        PUBLISHED = "published", "已发布"
        ARCHIVED = "archived", "已归档"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    title = models.CharField("标题", max_length=255)
    slug = models.SlugField("Slug", max_length=255, unique=True, allow_unicode=True, blank=True)
    category = models.CharField("板块", max_length=20, choices=Category.choices)
    kind = models.CharField(
        "内容类型", max_length=20, choices=Kind.choices, default=Kind.ARTICLE
    )
    meta = models.JSONField(
        "扩展元数据",
        default=dict,
        blank=True,
        help_text=(
            "kind=feature 时：entry_url 写功能入口（站内用 / 开头的相对路径，外链用 https）；"
            "status 取 online / building / archived；tech 为技术栈短标签数组（可选）。"
            "以上为约定，不强制校验。"
        ),
    )
    summary = models.TextField("摘要", blank=True, default="")
    content_md = models.TextField("Markdown 正文")
    cover_image = models.CharField("封面图", max_length=500, blank=True, default="")
    status = models.CharField(
        "状态", max_length=20, choices=Status.choices, default=Status.DRAFT
    )
    reviewed = models.BooleanField("已人工复核", default=False)
    sensitive_scan_passed = models.BooleanField("敏感扫描通过", default=False)
    deleted = models.BooleanField("软删除", default=False)
    published_at = models.DateTimeField("发布时间", null=True, blank=True)
    created_at = models.DateTimeField("创建时间", auto_now_add=True)
    updated_at = models.DateTimeField("更新时间", auto_now=True)
    deleted_at = models.DateTimeField("删除时间", null=True, blank=True)
    is_featured = models.BooleanField("首页精选", default=False)
    tags = models.ManyToManyField("Tag", through="ArticleTag", related_name="articles")

    objects = models.Manager()
    published = PublishedArticleManager()

    class Meta:
        db_table = "articles"
        verbose_name = "文章"
        verbose_name_plural = "文章"
        ordering = ("-published_at", "-created_at")
        indexes = [
            models.Index(
                fields=("status", "reviewed", "sensitive_scan_passed", "deleted"),
                name="idx_articles_public",
            ),
            models.Index(fields=("category",), name="idx_articles_category"),
            models.Index(fields=("-published_at",), name="idx_articles_published_at"),
        ]

    def __str__(self) -> str:
        return self.title

    def save(self, *args, **kwargs):
        if not self.slug:
            base = slugify(self.title, allow_unicode=True)[:255] or uuid.uuid4().hex[:12]
            candidate = base
            index = 2
            while type(self).objects.filter(slug=candidate).exclude(pk=self.pk).exists():
                suffix = f"-{index}"
                candidate = f"{base[: 255 - len(suffix)]}{suffix}"
                index += 1
            self.slug = candidate
        if self.deleted:
            self.status = self.Status.DRAFT
            if self.deleted_at is None:
                self.deleted_at = timezone.now()
        else:
            self.deleted_at = None
        if self.status == self.Status.PUBLISHED and self.published_at is None:
            self.published_at = timezone.now()

        update_fields = kwargs.get("update_fields")
        if update_fields is not None:
            implicit_fields = (
                "slug",
                "status",
                "deleted",
                "reviewed",
                "sensitive_scan_passed",
                "published_at",
                "deleted_at",
                "updated_at",
            )
            kwargs["update_fields"] = tuple(dict.fromkeys((*update_fields, *implicit_fields)))
        # slug 生成后再执行完整校验，避免新建空 slug 被 full_clean 提前拒绝。
        self.full_clean()
        super().save(*args, **kwargs)

    def clean(self) -> None:
        super().clean()
        if self.deleted and self.status != self.Status.DRAFT:
            raise ValidationError({"status": "已删除文章必须处于草稿状态。"})
        if self.status == self.Status.PUBLISHED:
            if self.deleted:
                raise ValidationError({"status": "已删除文章不能处于发布状态。"})
            if not self.reviewed:
                raise ValidationError({"reviewed": "发布前必须完成人工复核。"})
            if not self.sensitive_scan_passed:
                raise ValidationError({"sensitive_scan_passed": "发布前必须通过敏感扫描。"})
            hits = scan_sensitive(self.title, self.summary, self.content_md)
            if hits:
                labels = "、".join(sorted({hit.label for hit in hits}))
                raise ValidationError({"content_md": f"敏感信息扫描未通过（{labels}）。"})

    @property
    def reading_minutes(self) -> int:
        return max(1, (len(self.content_md) + 499) // 500)


class Tag(models.Model):
    id = models.BigAutoField(primary_key=True)
    name = models.CharField("名称", max_length=50, unique=True)
    slug = models.SlugField("Slug", max_length=100, unique=True, allow_unicode=True, blank=True)

    class Meta:
        db_table = "tags"
        verbose_name = "标签"
        verbose_name_plural = "标签"
        ordering = ("name",)

    def __str__(self) -> str:
        return self.name

    def save(self, *args, **kwargs):
        if not self.slug:
            base = slugify(self.name, allow_unicode=True)[:100] or uuid.uuid4().hex[:12]
            candidate = base
            index = 2
            while type(self).objects.filter(slug=candidate).exclude(pk=self.pk).exists():
                suffix = f"-{index}"
                candidate = f"{base[: 100 - len(suffix)]}{suffix}"
                index += 1
            self.slug = candidate
            update_fields = kwargs.get("update_fields")
            if update_fields is not None:
                kwargs["update_fields"] = tuple(dict.fromkeys((*update_fields, "slug")))
        self.full_clean()
        super().save(*args, **kwargs)


class ArticleTag(models.Model):
    article = models.ForeignKey(Article, on_delete=models.CASCADE)
    tag = models.ForeignKey(Tag, on_delete=models.CASCADE)

    class Meta:
        db_table = "article_tags"
        verbose_name = "文章标签关联"
        verbose_name_plural = "文章标签关联"
        constraints = [
            models.UniqueConstraint(fields=("article", "tag"), name="uniq_article_tag")
        ]

    def __str__(self) -> str:
        return f"{self.article.slug}:{self.tag.name}"


class ArticleImage(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    article = models.ForeignKey(Article, on_delete=models.CASCADE, related_name="images")
    file_path = models.CharField("文件路径", max_length=500, unique=True)
    content_type = models.CharField("媒体类型", max_length=100)
    created_at = models.DateTimeField("上传时间", auto_now_add=True)

    class Meta:
        db_table = "article_images"
        verbose_name = "文章图片"
        verbose_name_plural = "文章图片"
        ordering = ("-created_at",)

    def __str__(self) -> str:
        return self.file_path


class Revision(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    article = models.ForeignKey(Article, on_delete=models.CASCADE, related_name="revisions")
    content_md = models.TextField("修改前正文")
    saved_at = models.DateTimeField("保存时间", auto_now_add=True)

    class Meta:
        db_table = "revisions"
        verbose_name = "版本记录"
        verbose_name_plural = "版本记录"
        ordering = ("-saved_at",)

    def __str__(self) -> str:
        return f"{self.article.slug}@{self.saved_at:%Y%m%d%H%M%S}"


class AuditLog(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    actor = models.CharField("操作人", max_length=100, blank=True, default="system")
    action = models.CharField("操作", max_length=50)
    article = models.ForeignKey(
        Article, on_delete=models.SET_NULL, null=True, blank=True, related_name="audit_logs"
    )
    detail = models.JSONField("详情", default=dict, blank=True)
    created_at = models.DateTimeField("创建时间", auto_now_add=True)

    class Meta:
        db_table = "audit_log"
        verbose_name = "审计日志"
        verbose_name_plural = "审计日志"
        ordering = ("-created_at",)
        indexes = [models.Index(fields=("-created_at",), name="idx_audit_log_created_at")]

    def __str__(self) -> str:
        return f"{self.actor} - {self.action}"


class SiteSetting(models.Model):
    key = models.CharField("键", max_length=100, primary_key=True)
    value = models.JSONField("值", default=dict, blank=True)
    updated_at = models.DateTimeField("更新时间", auto_now=True)

    class Meta:
        db_table = "settings"
        verbose_name = "站点设置"
        verbose_name_plural = "站点设置"

    def __str__(self) -> str:
        return self.key
