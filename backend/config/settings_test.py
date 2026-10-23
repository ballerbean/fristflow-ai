from __future__ import annotations

import os

os.environ.setdefault("DJANGO_DEBUG", "true")
os.environ.setdefault("DJANGO_SECRET_KEY", "test-only-secret")
os.environ.setdefault("DATABASE_URL", "postgresql://portal:local-dev-pg-password@localhost:5434/portal")

from .settings import *  # noqa: E402,F403

DATABASES = {
    "default": {
        "ENGINE": "django.db.backends.postgresql",
        "NAME": "test_portal",
        "USER": "portal",
        "PASSWORD": "local-dev-pg-password",
        "HOST": "localhost",
        "PORT": "5434",
    }
}
PASSWORD_HASHERS = ["django.contrib.auth.hashers.MD5PasswordHasher"]
EMAIL_BACKEND = "django.core.mail.backends.locmem.EmailBackend"
AXES_ENABLED = False
MEDIA_ROOT = BASE_DIR / "test-media"  # noqa: F405
# 测试环境不依赖 collectstatic：清单存储（CompressedManifestStaticFilesStorage）要求先跑
# collectstatic 生成 manifest，否则任何渲染 admin 模板的用例都会因缺少条目报 500。
# 单测只需要静态 URL 可用，用最朴素的存储即可。
STORAGES = {
    "default": {"BACKEND": "django.core.files.storage.FileSystemStorage"},
    "staticfiles": {"BACKEND": "django.contrib.staticfiles.storage.StaticFilesStorage"},
}
