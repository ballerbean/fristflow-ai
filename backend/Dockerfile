# Django 后端镜像（Python 3.13 slim）
FROM python:3.13-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1

WORKDIR /app

COPY requirements.txt .
# 缓存挂载：依赖变更时只下载新增包，失败重试也能续传（本机到 PyPI 链路偶发很慢）。
RUN --mount=type=cache,target=/root/.cache/pip \
    pip install -r requirements.txt

COPY . .

RUN python manage.py collectstatic --noinput --settings=config.settings_build || true

EXPOSE 8000

CMD ["sh", "-c", "python manage.py migrate --noinput && gunicorn config.wsgi:application --bind 0.0.0.0:8000 --workers 2"]