from __future__ import annotations

from django.conf import settings as _dj_settings
from django.http import HttpRequest
from ninja import NinjaAPI

from .models import Education, Experience, ResumeProfile, Skill

# 独立实例：公开只读，不与 content 的 /api/v1 路由共用命名空间。
resume_api = NinjaAPI(
    title="Fristflow Resume API",
    version="1.0",
    urls_namespace="resume_api",
    docs_url="/docs" if _dj_settings.DEBUG else None,
    openapi_url="/openapi.json" if _dj_settings.DEBUG else None,
)


def profile_dict(profile: ResumeProfile) -> dict:
    return {
        "name": profile.name,
        "headline": profile.headline,
        "summary": profile.summary,
        "email": profile.email,
        "github": profile.github,
        "location": profile.location,
        "avatar": profile.avatar,
    }


def experience_dict(experience: Experience) -> dict:
    return {
        "id": experience.id,
        "company": experience.company,
        "role": experience.role,
        "start": experience.start,
        "end": experience.end,
        "highlights": experience.highlights,
        "tech": experience.tech,
        "order": experience.order,
    }


def skill_dict(skill: Skill) -> dict:
    return {
        "id": skill.id,
        "group": skill.group,
        "name": skill.name,
        "level": skill.level,
        "evidence_url": skill.evidence_url,
    }


def education_dict(education: Education) -> dict:
    return {
        "id": education.id,
        "school": education.school,
        "degree": education.degree,
        "major": education.major,
        "start": education.start,
        "end": education.end,
    }


@resume_api.get("")
def public_resume(request: HttpRequest) -> dict:
    """公开简历数据；空库时 profile 为 null、列表为空，不报错。"""
    profile = ResumeProfile.get_solo()
    return {
        "profile": profile_dict(profile) if profile else None,
        "experiences": [experience_dict(item) for item in Experience.objects.all()],
        "skills": [skill_dict(item) for item in Skill.objects.all()],
        "educations": [education_dict(item) for item in Education.objects.all()],
    }
