"""R01 简历模型：单例、排序、校验与中文 verbose_name。"""

from __future__ import annotations

import pytest
from django.core.exceptions import ValidationError

from resume.models import Education, Experience, ResumeProfile, Skill

pytestmark = pytest.mark.django_db


def test_profile_is_singleton():
    ResumeProfile.objects.create(name="甲")
    ResumeProfile.objects.create(name="乙")

    assert ResumeProfile.objects.count() == 1
    profile = ResumeProfile.get_solo()
    assert profile is not None
    assert profile.pk == 1
    assert profile.name == "乙"


def test_experience_ordering_by_order():
    later = Experience.objects.create(company="B", role="后端", start="2024-01", order=2)
    first = Experience.objects.create(company="A", role="后端", start="2022-01", order=1)

    assert list(Experience.objects.all()) == [first, later]


def test_skill_ordering_by_group_then_level():
    low = Skill.objects.create(group="framework", name="Django", level=3)
    high = Skill.objects.create(group="framework", name="Next.js", level=5)
    other = Skill.objects.create(group="language", name="Python", level=5)

    assert list(Skill.objects.all()) == [high, low, other]


def test_education_ordering_by_start_desc():
    old = Education.objects.create(
        school="合成大学 A", degree="本科", major="计算机", start="2016-09", end="2020-06"
    )
    new = Education.objects.create(
        school="合成大学 B", degree="硕士", major="软件工程", start="2020-09", end="2023-06"
    )

    assert list(Education.objects.all()) == [new, old]


def test_skill_level_validator_rejects_out_of_range():
    for level in (0, 6):
        skill = Skill(group="语言", name="Python", level=level)
        with pytest.raises(ValidationError):
            skill.full_clean()


def test_month_fields_reject_invalid_format():
    experience = Experience(company="A", role="后端", start="2024-13")
    with pytest.raises(ValidationError):
        experience.full_clean()


def test_verbose_names_in_chinese():
    assert ResumeProfile._meta.verbose_name == "简历档案"
    assert Experience._meta.verbose_name == "工作经历"
    assert Skill._meta.verbose_name == "技能"
    assert Education._meta.verbose_name == "教育经历"
