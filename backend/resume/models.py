from __future__ import annotations

from django.core.validators import MaxValueValidator, MinValueValidator, RegexValidator
from django.db import models

# 经历起止只精确到月：用 YYYY-MM 字符串，避免用虚构的“日”充当 DateField。
MONTH_VALIDATOR = RegexValidator(
    regex=r"^\d{4}-(0[1-9]|1[0-2])$",
    message="日期必须为 YYYY-MM 格式。",
)


class ResumeProfile(models.Model):
    id = models.PositiveSmallIntegerField(primary_key=True, default=1, editable=False)
    name = models.CharField("姓名", max_length=100, blank=True, default="")
    headline = models.CharField("一句话头衔", max_length=200, blank=True, default="")
    summary = models.TextField("简介", blank=True, default="")
    email = models.EmailField("邮箱", blank=True, default="")
    github = models.CharField("GitHub", max_length=200, blank=True, default="")
    location = models.CharField("所在地", max_length=100, blank=True, default="")
    avatar = models.CharField("头像路径", max_length=500, blank=True, default="")

    class Meta:
        db_table = "resume_profile"
        verbose_name = "简历档案"
        verbose_name_plural = "简历档案"
        ordering = ("pk",)

    def __str__(self) -> str:
        return self.name or "简历档案"

    def save(self, *args, **kwargs):
        # 单例：主键固定为 1。已存在时把 create() 的 force_insert 转成更新，
        # 否则第二次写入会撞主键抛 IntegrityError，而不是覆盖同一行。
        self.pk = 1
        if kwargs.get("force_insert") and type(self).objects.filter(pk=1).exists():
            kwargs.pop("force_insert")
            kwargs["force_update"] = True
        super().save(*args, **kwargs)

    @classmethod
    def get_solo(cls) -> ResumeProfile | None:
        return cls.objects.filter(pk=1).first()


class Experience(models.Model):
    company = models.CharField("公司", max_length=200)
    role = models.CharField("职位", max_length=200)
    start = models.CharField("开始时间", max_length=7, validators=[MONTH_VALIDATOR])
    end = models.CharField(
        "结束时间",
        max_length=7,
        blank=True,
        default="",
        validators=[MONTH_VALIDATOR],
    )
    highlights = models.JSONField("亮点", default=list, blank=True)
    tech = models.JSONField("技术栈", default=list, blank=True)
    order = models.IntegerField("排序", default=0)

    class Meta:
        db_table = "resume_experiences"
        verbose_name = "工作经历"
        verbose_name_plural = "工作经历"
        ordering = ("order", "id")

    def __str__(self) -> str:
        return f"{self.company} - {self.role}"


class Skill(models.Model):
    group = models.CharField("分组", max_length=50)
    name = models.CharField("技能", max_length=100)
    level = models.PositiveSmallIntegerField(
        "熟练度",
        default=3,
        validators=[MinValueValidator(1), MaxValueValidator(5)],
    )
    evidence_url = models.URLField("佐证链接", max_length=500, blank=True, default="")

    class Meta:
        db_table = "resume_skills"
        verbose_name = "技能"
        verbose_name_plural = "技能"
        ordering = ("group", "-level", "name")

    def __str__(self) -> str:
        return f"{self.group}: {self.name}"


class Education(models.Model):
    school = models.CharField("学校", max_length=200)
    degree = models.CharField("学历", max_length=100)
    major = models.CharField("专业", max_length=100)
    start = models.CharField("开始时间", max_length=7, validators=[MONTH_VALIDATOR])
    end = models.CharField(
        "结束时间",
        max_length=7,
        blank=True,
        default="",
        validators=[MONTH_VALIDATOR],
    )

    class Meta:
        db_table = "resume_educations"
        verbose_name = "教育经历"
        verbose_name_plural = "教育经历"
        ordering = ("-start", "id")

    def __str__(self) -> str:
        return f"{self.school} - {self.major}"
