# 仅用于 Docker 镜像构建期 collectstatic：哑密钥 + 假数据库连接，禁止运行时使用。
import os

os.environ.setdefault("DJANGO_SECRET_KEY", "build-only-dummy-secret-key-not-for-runtime")
os.environ.setdefault("DATABASE_URL", "postgresql://build:build@localhost:5432/build")

from config.settings import *  # noqa: F401,F403