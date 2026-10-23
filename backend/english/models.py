from __future__ import annotations

from django.db import models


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
