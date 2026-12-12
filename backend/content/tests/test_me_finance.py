"""F02 财务只读代理端点测试：成功 / 账本不可用 / 非法参数 / 未授权 四类。"""

from __future__ import annotations

import io
import json
from urllib.error import URLError

import pytest
from django.test import Client

from content import api as api_module

pytestmark = pytest.mark.django_db

SUMMARY = "/api/v1/me/finance/summary?month=2026-10"
RANKING = "/api/v1/me/finance/category-ranking?month=2026-10"
TREND = "/api/v1/me/finance/trend?months=6"


class _FakeResp(io.BytesIO):
    """urlopen 上下文管理器替身：可指定 status 与响应体。"""

    def __init__(self, payload, status: int = 200, *, raw: bytes | None = None):
        body = raw if raw is not None else json.dumps(payload).encode()
        super().__init__(body)
        self.status = status

    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False


def login_staff(client: Client):
    from django.contrib.auth import get_user_model

    User = get_user_model()
    # 财务区仅 superuser
    user = User.objects.create_superuser("staffer", "staff@example.com", "pw-123456")
    client.force_login(user)
    return user


def make_urlopen(payload=None, *, fail=False, bad_status=False, bad_json=False):
    def _urlopen(url, timeout=None):
        assert timeout == api_module.LEDGER_TIMEOUT_SECONDS
        if fail:
            raise URLError("connection refused")
        if bad_status:
            return _FakeResp({"error": "boom"}, status=500)
        if bad_json:
            return _FakeResp(None, raw=b"this-is-not-json")
        return _FakeResp(payload if payload is not None else {"ok": True})

    return _urlopen


# ---------- 成功 ----------


def test_finance_summary_proxies_ledger(client, monkeypatch):
    login_staff(client)
    monkeypatch.setattr(api_module, "urlopen", make_urlopen({"income": 1, "expense": 2}))
    response = client.get(SUMMARY)
    assert response.status_code == 200
    assert json.loads(response.content) == {"income": 1, "expense": 2}
    assert response["Cache-Control"] == "no-store"


def test_finance_category_ranking_ok(client, monkeypatch):
    login_staff(client)
    monkeypatch.setattr(api_module, "urlopen", make_urlopen([{"category": "餐饮", "amount": 10}]))
    response = client.get(RANKING)
    assert response.status_code == 200


def test_finance_trend_ok(client, monkeypatch):
    login_staff(client)
    monkeypatch.setattr(api_module, "urlopen", make_urlopen({"months": [1, 2, 3]}))
    response = client.get(TREND)
    assert response.status_code == 200


# ---------- 账本不可用 → 503 ----------


@pytest.mark.parametrize(
    "kwargs",
    [{"fail": True}, {"bad_status": True}, {"bad_json": True}],
    ids=["conn_error", "non_200", "bad_json"],
)
def test_ledger_unavailable_returns_503(client, monkeypatch, kwargs):
    login_staff(client)
    monkeypatch.setattr(api_module, "urlopen", make_urlopen(**kwargs))
    response = client.get(SUMMARY)
    assert response.status_code == 503
    assert json.loads(response.content)["code"] == "ledger_unavailable"


# ---------- 非法参数 → 422 ----------


@pytest.mark.parametrize(
    "month",
    ["2026-13", "202610", "26-10", "abc"],
    ids=["bad_month", "no_dash", "short_year", "text"],
)
def test_invalid_month_returns_422(client, monkeypatch, month):
    login_staff(client)
    monkeypatch.setattr(api_module, "urlopen", make_urlopen())
    response = client.get(f"/api/v1/me/finance/summary?month={month}")
    assert response.status_code == 422


@pytest.mark.parametrize("months", [0, 25], ids=["zero", "over_24"])
def test_invalid_months_range_returns_422(client, monkeypatch, months):
    login_staff(client)
    monkeypatch.setattr(api_module, "urlopen", make_urlopen())
    response = client.get(f"/api/v1/me/finance/trend?months={months}")
    assert response.status_code == 422


# ---------- 未授权 ----------


def test_anonymous_cannot_access_finance(client):
    for url in (SUMMARY, RANKING, TREND):
        response = client.get(url)
        assert response.status_code in (302, 401, 403), url


def test_non_staff_user_cannot_access_finance(client, monkeypatch):
    from django.contrib.auth import get_user_model

    User = get_user_model()
    user = User.objects.create_user("regular", "regular@example.com", "pw-123456")
    client.force_login(user)
    monkeypatch.setattr(api_module, "urlopen", make_urlopen())
    response = client.get(SUMMARY)
    assert response.status_code == 403
