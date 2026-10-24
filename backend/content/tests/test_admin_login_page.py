"""管理后台登录页（自定义动画角色模板）渲染与错误提示测试。"""

from __future__ import annotations

import pytest
from django.test import Client

pytestmark = pytest.mark.django_db


def test_admin_login_page_renders_custom_ui(client: Client) -> None:
    resp = client.get("/admin/login/")
    assert resp.status_code == 200
    html = resp.content.decode("utf-8")
    # 覆盖模板生效（而非 simpleui / Django 默认登录页）
    assert 'id="char-purple"' in html
    assert 'id="login-form"' in html
    # 登录链路要素完整：CSRF / next / 用户名 / 密码 / 提交按钮
    assert 'name="csrfmiddlewaretoken"' in html
    assert 'name="next"' in html
    assert 'name="username"' in html
    assert 'name="password"' in html
    assert 'id="login-btn"' in html


def test_admin_login_bad_credentials_shows_error(client: Client) -> None:
    resp = client.post(
        "/admin/login/",
        {"username": "nobody", "password": "wrong-password", "next": "/admin/"},
    )
    assert resp.status_code == 200
    assert resp.context["form"].errors
    html = resp.content.decode("utf-8")
    # 错误以自定义告警条渲染，且用户名回填
    assert 'class="alert"' in html
    assert 'value="nobody"' in html
