"""C05 /api/v1/me/english/stats：结构、空数据与 staff 鉴权测试。"""

from __future__ import annotations

import datetime as dt
import json

import pytest
from django.contrib.auth import get_user_model
from django.test import Client

from english.models import EnglishLog, VocabSnapshot

pytestmark = pytest.mark.django_db

URL = "/api/v1/me/english/stats"


def login_staff(client: Client):
    user = get_user_model().objects.create_user(
        "staffer", "staff@example.com", "pw-123456", is_staff=True, is_superuser=True
    )
    client.force_login(user)
    return user


def test_empty_data_returns_empty_arrays(client):
    login_staff(client)
    response = client.get(URL)
    assert response.status_code == 200
    assert json.loads(response.content) == {
        "checkins": [],
        "vocab_series": [],
        "speaking_recent": [],
    }


def test_stats_structure(client):
    login_staff(client)
    EnglishLog.objects.create(date=dt.date(2026, 10, 1), type="reading", duration_min=20)
    EnglishLog.objects.create(
        date=dt.date(2026, 10, 2),
        type="speaking",
        duration_min=10,
        material="合成材料",
        score=8.5,
    )
    VocabSnapshot.objects.create(date=dt.date(2026, 10, 1), known_words=1234, source="测试")

    payload = json.loads(client.get(URL).content)

    assert payload["checkins"] == ["2026-10-01", "2026-10-02"]
    assert payload["vocab_series"] == [{"date": "2026-10-01", "known_words": 1234}]
    assert payload["speaking_recent"] == [
        {"date": "2026-10-02", "duration_min": 10, "material": "合成材料", "score": 8.5}
    ]


def test_checkins_deduplicate_dates(client):
    login_staff(client)
    EnglishLog.objects.create(date=dt.date(2026, 10, 1), type="vocab", duration_min=5)
    EnglishLog.objects.create(date=dt.date(2026, 10, 1), type="listening", duration_min=5)
    payload = json.loads(client.get(URL).content)
    assert payload["checkins"] == ["2026-10-01"]


def test_anonymous_rejected(client):
    response = client.get(URL)
    assert response.status_code == 401


def test_non_staff_rejected(client):
    user = get_user_model().objects.create_user("regular", "regular@example.com", "pw-123456")
    client.force_login(user)
    response = client.get(URL)
    assert response.status_code == 403
