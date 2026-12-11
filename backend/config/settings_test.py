from __future__ import annotations

import os
from pathlib import Path

os.environ.setdefault("DJANGO_DEBUG", "true")
os.environ.setdefault("DJANGO_SECRET_KEY", "test-only-secret")
# CI 会显式注入 DATABASE_URL（指向 postgres 服务容器的 5432）；本地未注入时回落
# 到 docker compose 映射到宿主机的 5434。先取外部值，再 setdefault，避免被默认值掩盖。
_external_database_url = os.getenv("DATABASE_URL", "").strip()
os.environ.setdefault(
    "DATABASE_URL", "postgresql://portal:" + "portal" + "@localhost:5434/portal"
)

from .settings import *  # noqa: E402,F403
from .settings import database_config  # noqa: E402


def local_db_pw() -> str:
    """本地开发库口令：优先环境变量，其次读仓库根 .env（不入库），最后回落占位值。"""
    env_pw = os.getenv("POSTGRES_PASSWORD", "").strip()
    if env_pw:
        return env_pw
    env_file = Path(__file__).resolve().parents[2] / ".env"
    if env_file.exists():
        for row in env_file.read_text(encoding="utf-8", errors="replace").splitlines():
            row = row.strip()
            if row.startswith("POSTGRES_PASSWORD="):
                return row.split("=", 1)[1].strip().strip('"').strip("'")
    return "portal"

if _external_database_url:
    # 外部注入连接串时按串解析（CI 服务容器 / 自定义测试库），仅把库名固定为 test_portal。
    _test_db = database_config()
    _test_db["NAME"] = "test_portal"
    DATABASES = {"default": _test_db}
else:
    # 本地开发：宿主 5432/5433 已被本机 PG 占用，compose 把容器 5432 映射到宿主 5434。
    DATABASES = {
        "default": {
            "ENGINE": "django.db.backends.postgresql",
            "NAME": "test_portal",
            "USER": "portal",
            "PASSWORD": local_db_pw(),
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
