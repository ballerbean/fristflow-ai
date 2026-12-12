#!/usr/bin/env bash
# Fristflow 每日备份：PostgreSQL 全量（custom 格式）+ media 卷打包，保留 14 天。
# 在仓库根目录执行；建议 cron：  17 3 * * *  cd /opt/fristflow-ai && ./scripts/backup.sh >> backups/backup.log 2>&1
# 备份含全部内容（含未发布草稿与私有区数据），backups/ 已进 .gitignore，切勿提交或公开分享。
set -euo pipefail
umask 077

cd "$(dirname "$0")/.."
mkdir -p backups
stamp="$(date +%Y%m%d-%H%M%S)"
compose=(docker compose -f docker-compose.yml -f docker-compose.prod.yml)

"${compose[@]}" exec -T db pg_dump -U portal -d portal -Fc > "backups/db-${stamp}.dump"
"${compose[@]}" exec -T backend tar -czf - -C /app media > "backups/media-${stamp}.tar.gz"

# 只删本脚本生成的、超过 14 天的备份
find backups -maxdepth 1 -name 'db-*.dump' -mtime +14 -delete
find backups -maxdepth 1 -name 'media-*.tar.gz' -mtime +14 -delete

echo "backup ok: db-${stamp}.dump media-${stamp}.tar.gz"
