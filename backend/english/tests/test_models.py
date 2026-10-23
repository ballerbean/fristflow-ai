"""C05 英语学习模型约束测试。"""

from __future__ import annotations

import datetime as dt

import pytest
from django.db import IntegrityError, transaction

from english.models import EnglishLog, VocabSnapshot

pytestmark = pytest.mark.django_db


def test_vocab_snapshot_date_is_unique():
    VocabSnapshot.objects.create(date=dt.date(2026, 10, 1), known_words=1000, source="测试")
    with pytest.raises(IntegrityError), transaction.atomic():
        VocabSnapshot.objects.create(date=dt.date(2026, 10, 1), known_words=1200, source="测试")


def test_english_log_type_choices_and_optional_fields():
    assert set(EnglishLog.LogType.values) == {
        "vocab",
        "listening",
        "speaking",
        "reading",
        "writing",
    }
    log = EnglishLog.objects.create(
        date=dt.date(2026, 10, 1),
        type=EnglishLog.LogType.SPEAKING,
        duration_min=15,
    )
    assert log.score is None
    assert log.audio_url == ""
    assert EnglishLog._meta.verbose_name == "英语学习记录"
    assert VocabSnapshot._meta.verbose_name == "词汇量快照"
