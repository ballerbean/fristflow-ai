"""R01 GET /api/v1/resume：公开、空库结构、带数据字段完整性。"""

from __future__ import annotations

import json

import pytest

from resume.models import Education, Experience, ResumeProfile, Skill

pytestmark = pytest.mark.django_db

URL = "/api/v1/resume"


def test_empty_database_returns_null_profile_and_empty_lists(client):
    response = client.get(URL)

    assert response.status_code == 200
    assert json.loads(response.content) == {
        "profile": None,
        "experiences": [],
        "skills": [],
        "educations": [],
    }


def test_api_is_public(client):
    ResumeProfile.objects.create(name="合成姓名")

    response = client.get(URL)

    assert response.status_code == 200
    assert json.loads(response.content)["profile"]["name"] == "合成姓名"


def test_full_structure_and_fields(client):
    ResumeProfile.objects.create(
        name="合成姓名",
        headline="合成头衔",
        summary="合成简介",
        email="demo@example.com",
        github="https://github.com/example",
        location="合成城市",
        avatar="media/avatar.webp",
    )
    experience = Experience.objects.create(
        company="合成公司",
        role="合成职位",
        start="2023-01",
        end="",
        highlights=["合成亮点一", "合成亮点二"],
        tech=["Python", "Django"],
        order=1,
    )
    skill = Skill.objects.create(
        group="backend",
        name="Django",
        level=4,
        evidence_url="https://example.com/evidence",
    )
    education = Education.objects.create(
        school="合成大学",
        degree="本科",
        major="计算机科学",
        start="2016-09",
        end="2020-06",
    )

    payload = json.loads(client.get(URL).content)

    assert payload["profile"] == {
        "name": "合成姓名",
        "headline": "合成头衔",
        "summary": "合成简介",
        "email": "demo@example.com",
        "github": "https://github.com/example",
        "location": "合成城市",
        "avatar": "media/avatar.webp",
    }
    assert payload["experiences"] == [
        {
            "id": experience.id,
            "company": "合成公司",
            "role": "合成职位",
            "start": "2023-01",
            "end": "",
            "highlights": ["合成亮点一", "合成亮点二"],
            "tech": ["Python", "Django"],
            "order": 1,
        }
    ]
    assert payload["skills"] == [
        {
            "id": skill.id,
            "group": "backend",
            "name": "Django",
            "level": 4,
            "evidence_url": "https://example.com/evidence",
        }
    ]
    assert payload["educations"] == [
        {
            "id": education.id,
            "school": "合成大学",
            "degree": "本科",
            "major": "计算机科学",
            "start": "2016-09",
            "end": "2020-06",
        }
    ]
