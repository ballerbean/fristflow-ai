from __future__ import annotations

import os
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlparse

from django.urls import reverse_lazy

BASE_DIR = Path(__file__).resolve().parent.parent

DEBUG = os.getenv("DJANGO_DEBUG", "false").lower() in {"1", "true", "yes"}
_default_secret = "dev-only-change-before-production"
SECRET_KEY = os.getenv("DJANGO_SECRET_KEY", _default_secret)
if not DEBUG and (SECRET_KEY == _default_secret or len(SECRET_KEY) < 50):
    raise RuntimeError("生产环境必须设置长度至少 50 的随机 DJANGO_SECRET_KEY")
ALLOWED_HOSTS = [
    host.strip()
    for host in os.getenv("DJANGO_ALLOWED_HOSTS", "localhost,127.0.0.1").split(",")
    if host.strip()
]
CSRF_TRUSTED_ORIGINS = [
    origin.strip()
    for origin in os.getenv("DJANGO_CSRF_TRUSTED_ORIGINS", "").split(",")
    if origin.strip()
]


def database_config() -> dict[str, object]:
    database_url = os.getenv("DATABASE_URL", "")
    if not database_url and DEBUG:
        database_url = "postgresql://portal:portal@localhost:5432/portal"
    if not database_url:
        raise RuntimeError("DATABASE_URL 必须配置为 PostgreSQL 连接串")
    parsed = urlparse(database_url)
    if parsed.scheme not in {"postgres", "postgresql"}:
        raise ValueError("DATABASE_URL 必须是 PostgreSQL 连接串")
    query = parse_qs(parsed.query)
    return {
        "ENGINE": "django.db.backends.postgresql",
        "NAME": unquote(parsed.path.lstrip("/")),
        "USER": unquote(parsed.username or ""),
        "PASSWORD": unquote(parsed.password or ""),
        "HOST": parsed.hostname or "localhost",
        "PORT": str(parsed.port or 5432),
        "OPTIONS": {"sslmode": query.get("sslmode", ["prefer"])[0]},
    }


INSTALLED_APPS = [
    "simpleui",
    "django.contrib.admin",
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "django.contrib.messages",
    "django.contrib.staticfiles",
    "axes",
    "content",
    "english",
    "resume",
]

MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "whitenoise.middleware.WhiteNoiseMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "django.contrib.messages.middleware.MessageMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
    "axes.middleware.AxesMiddleware",
]

ROOT_URLCONF = "config.urls"
WSGI_APPLICATION = "config.wsgi.application"
ASGI_APPLICATION = "config.asgi.application"

TEMPLATES = [
    {
        "BACKEND": "django.template.backends.django.DjangoTemplates",
        "DIRS": [BASE_DIR / "templates"],
        "APP_DIRS": True,
        "OPTIONS": {
            "context_processors": [
                "django.template.context_processors.request",
                "django.contrib.auth.context_processors.auth",
                "django.contrib.messages.context_processors.messages",
            ],
        },
    }
]

DATABASES = {"default": database_config()}
AUTH_PASSWORD_VALIDATORS = [
    {"NAME": "django.contrib.auth.password_validation.UserAttributeSimilarityValidator"},
    {
        "NAME": "django.contrib.auth.password_validation.MinimumLengthValidator",
        "OPTIONS": {"min_length": 12},
    },
    {"NAME": "django.contrib.auth.password_validation.CommonPasswordValidator"},
    {"NAME": "django.contrib.auth.password_validation.NumericPasswordValidator"},
]

AUTHENTICATION_BACKENDS = [
    "axes.backends.AxesStandaloneBackend",
    "django.contrib.auth.backends.ModelBackend",
]

LANGUAGE_CODE = "zh-hans"
TIME_ZONE = "Asia/Shanghai"
USE_I18N = True
USE_TZ = True

STATIC_URL = "/static/"
STATIC_ROOT = BASE_DIR / "staticfiles"
STORAGES = {
    "default": {"BACKEND": "django.core.files.storage.FileSystemStorage"},
    "staticfiles": {"BACKEND": "whitenoise.storage.CompressedManifestStaticFilesStorage"},
}
MEDIA_URL = "/media/"
MEDIA_ROOT = BASE_DIR / "media"

# 图片库位置（挂载目录，可多个）；生产用上传池 media/_library，无需配置
IMAGE_LIBRARY_DIRS = [
    p for p in [os.getenv("IMAGE_LIBRARY_DIR", "").strip()] if p
]

DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"
DATA_UPLOAD_MAX_MEMORY_SIZE = 25 * 1024 * 1024
FILE_UPLOAD_MAX_MEMORY_SIZE = 25 * 1024 * 1024

SESSION_COOKIE_HTTPONLY = True
SESSION_COOKIE_SAMESITE = "Lax"
# 非 DEBUG 默认开启 Secure Cookie；本地 http 联调显式设 DJANGO_SECURE_COOKIES=false
SESSION_COOKIE_SECURE = os.getenv(
    "DJANGO_SECURE_COOKIES", "false" if DEBUG else "true"
).lower() in {"1", "true", "yes"}
CSRF_COOKIE_SECURE = SESSION_COOKIE_SECURE
CSRF_COOKIE_HTTPONLY = False
SESSION_COOKIE_AGE = 60 * 60
SESSION_EXPIRE_AT_BROWSER_CLOSE = True
SECURE_CONTENT_TYPE_NOSNIFF = True
SECURE_REFERRER_POLICY = "strict-origin-when-cross-origin"
X_FRAME_OPTIONS = "DENY"
if not DEBUG:
    SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")
    # HSTS 只在确认全站 HTTPS（Secure Cookie 开启）时下发，避免本地 http 被浏览器锁死
    if SESSION_COOKIE_SECURE:
        SECURE_HSTS_SECONDS = 31536000
        SECURE_HSTS_INCLUDE_SUBDOMAINS = True
        SECURE_HSTS_PRELOAD = True

AXES_FAILURE_LIMIT = 5
AXES_COOLOFF_TIME = 1
AXES_LOCKOUT_PARAMETERS = [["username", "ip_address"]]

# django-simpleui 后台主题（Element UI 风格，中文原生，需置于 django.contrib.admin 之前）
SIMPLEUI_HOME_TITLE = "Fristflow 内容后台"
SIMPLEUI_HOME_INFO = False      # 首页不显示版本信息卡
SIMPLEUI_HOME_QUICK = False     # 不显示快捷操作
SIMPLEUI_HOME_ACTION = False    # 不显示最近操作
SIMPLEUI_ANALYSIS = False       # 关闭统计分析上报
SIMPLEUI_STATIC_OFFLINE = True  # 静态资源本地化，内网/离线也能正常加载图标

# 后台左上角小房子按钮跳转到公开前台（生产用 SITE_URL 环境变量覆盖）。
SITE_URL = os.getenv("SITE_URL", "http://localhost:3000")
SIMPLEUI_INDEX = SITE_URL

# 侧边栏自定义菜单。当前安装的 simpleui（2026.01.13）读取的是 SIMPLEUI_CONFIG，
# 不是网上旧文档里的 SIMPLEUI_MENU（simpletags.py 的 menus() 只认 SIMPLEUI_CONFIG）。
# 未设置 system_keep 时，这里会整体替换默认菜单，因此必须把现有入口全部列出，
# 否则文章/标签/图片/版本/站点设置/审计日志以及用户/组都会从侧边栏消失。
SIMPLEUI_CONFIG = {
    "menus": [
        {
            "name": "内容管理",
            "icon": "fas fa-folder",
            "models": [
                {
                    "name": "文章",
                    "url": reverse_lazy("admin:content_article_changelist"),
                    "icon": "fas fa-file-alt",
                },
                {
                    "name": "批量导入",
                    "url": reverse_lazy("admin:content_article_bulkimport"),
                    "icon": "fas fa-upload",
                },
                {
                    "name": "标签",
                    "url": reverse_lazy("admin:content_tag_changelist"),
                    "icon": "fas fa-tags",
                },
                {
                    "name": "文章标签关联",
                    "url": reverse_lazy("admin:content_articletag_changelist"),
                    "icon": "fas fa-link",
                },
                {
                    "name": "文章图片",
                    "url": reverse_lazy("admin:content_articleimage_changelist"),
                    "icon": "fas fa-image",
                },
                {
                    "name": "版本记录",
                    "url": reverse_lazy("admin:content_revision_changelist"),
                    "icon": "fas fa-history",
                },
                {
                    "name": "站点设置",
                    "url": reverse_lazy("admin:content_sitesetting_changelist"),
                    "icon": "fas fa-cog",
                },
                {
                    "name": "审计日志",
                    "url": reverse_lazy("admin:content_auditlog_changelist"),
                    "icon": "fas fa-clipboard-list",
                },
            ],
        },
        {
            "name": "用户与权限",
            "icon": "fas fa-user-shield",
            "models": [
                {
                    "name": "用户",
                    "url": reverse_lazy("admin:auth_user_changelist"),
                    "icon": "far fa-user",
                },
                {
                    "name": "组",
                    "url": reverse_lazy("admin:auth_group_changelist"),
                    "icon": "fas fa-users-cog",
                },
            ],
        },
    ],
}
