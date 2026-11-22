from __future__ import annotations

from django.db import models

# 各教材总课数：课数只用于进度分母。课文原文与译文存 LessonScript，默认仅登录可见。
COURSE_TOTALS: dict[str, int] = {
    "nce1": 72,
    "nce2": 96,
    "nce3": 60,
    "nce4": 48,
    "family-album-usa": 78,
}


class CourseBook(models.TextChoices):
    NCE1 = "nce1", "新概念英语第一册"
    NCE2 = "nce2", "新概念英语第二册"
    NCE3 = "nce3", "新概念英语第三册"
    NCE4 = "nce4", "新概念英语第四册"
    FAMILY_ALBUM_USA = "family-album-usa", "走遍美国"


class EnglishLog(models.Model):
    class LogType(models.TextChoices):
        VOCAB = "vocab", "单词"
        LISTENING = "listening", "听力"
        SPEAKING = "speaking", "口语"
        READING = "reading", "阅读"
        WRITING = "writing", "写作"

    date = models.DateField("日期")
    type = models.CharField("类型", max_length=20, choices=LogType.choices)
    duration_min = models.PositiveIntegerField("时长（分钟）", default=0)
    material = models.CharField("材料", max_length=255, blank=True, default="")
    note = models.TextField("备注", blank=True, default="")
    score = models.FloatField("得分", null=True, blank=True)
    audio_url = models.URLField("音频链接", max_length=500, blank=True, default="")

    class Meta:
        db_table = "english_logs"
        verbose_name = "英语学习记录"
        verbose_name_plural = "英语学习记录"
        ordering = ("-date", "-id")
        indexes = [models.Index(fields=("date",), name="idx_english_logs_date")]

    def __str__(self) -> str:
        return f"{self.date} {self.get_type_display()}"


class VocabSnapshot(models.Model):
    date = models.DateField("日期", unique=True)
    known_words = models.PositiveIntegerField("已掌握词数", default=0)
    source = models.CharField("来源", max_length=100, blank=True, default="")

    class Meta:
        db_table = "vocab_snapshots"
        verbose_name = "词汇量快照"
        verbose_name_plural = "词汇量快照"
        ordering = ("-date",)

    def __str__(self) -> str:
        return f"{self.date} {self.known_words}"


class CourseLesson(models.Model):
    """教材课时索引：存课号、我的标题、我的进度与笔记链接；课文与音频默认外链。"""

    class Status(models.TextChoices):
        NOT_STARTED = "not_started", "未开始"
        LEARNING = "learning", "学习中"
        DONE = "done", "已完成"

    book = models.CharField("教材", max_length=32, choices=CourseBook.choices)
    lesson_no = models.PositiveIntegerField("课号")
    title = models.CharField("我的标题/主题", max_length=200, blank=True, default="")
    status = models.CharField(
        max_length=20, choices=Status.choices, default=Status.NOT_STARTED
    )
    finished_at = models.DateField("完成日期", null=True, blank=True)
    article = models.ForeignKey(
        "content.Article",
        null=True,
        blank=True,
        on_delete=models.SET_NULL,
        related_name="course_lessons",
        verbose_name="关联笔记",
    )
    source_url = models.URLField("教材外链", max_length=500, blank=True, default="")
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "course_lessons"
        verbose_name = "教材课时"
        verbose_name_plural = "教材课时"
        ordering = ("book", "lesson_no")
        constraints = [
            models.UniqueConstraint(fields=("book", "lesson_no"), name="uniq_course_lesson")
        ]

    def __str__(self) -> str:
        return f"{self.get_book_display()} 第 {self.lesson_no} 课"


class LessonScript(models.Model):
    """课文原文与中文译文。

    版权约束：教材课文属外研社引进版版权内容，默认 is_public=False，
    只经私有接口给登录管理员看（自己对照学习）；公开接口在 is_public 打开前
    一律 404，避免公网站点转载课文。
    """

    article = models.OneToOneField(
        "content.Article",
        on_delete=models.CASCADE,
        related_name="lesson_script",
        verbose_name="关联笔记",
    )
    text_en = models.TextField("课文原文", blank=True, default="")
    text_zh = models.TextField("中文译文", blank=True, default="")
    is_public = models.BooleanField(
        "对公众可见",
        default=False,
        help_text="课文属版权内容；打开后公开接口才会返回原文与译文。",
    )
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        db_table = "lesson_scripts"
        verbose_name = "课文原文与译文"
        verbose_name_plural = "课文原文与译文"
        ordering = ("-updated_at",)

    def __str__(self) -> str:
        return f"课文：{self.article.title}" if self.article_id else "课文（未关联）"

    @property
    def is_filled(self) -> bool:
        return bool(self.text_en.strip() or self.text_zh.strip())
