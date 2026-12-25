# P1 文档统一归档：Article 新增归档类目与来源，旧 category 板块保留。
# 回填映射（旧板块→归档类目）：ai→ai、english→english、notes→reading、
# work→sap、project→ai，其余（resume/portfolio）→other，人工可在后台改。
from django.db import migrations, models

MAPPING = {
    "ai": "ai",
    "english": "english",
    "notes": "reading",
    "work": "sap",
    "project": "ai",
}


def backfill(apps, schema_editor):
    Article = apps.get_model("content", "Article")
    for old, new in MAPPING.items():
        Article.objects.filter(category=old).update(archive_category=new)


class Migration(migrations.Migration):
    dependencies = [("content", "0011_article_is_public_default_true")]

    operations = [
        migrations.AddField(
            model_name="article",
            name="archive_category",
            field=models.CharField(
                choices=[
                    ("sap", "SAP"),
                    ("ai", "AI"),
                    ("english", "英语"),
                    ("reading", "阅读"),
                    ("life", "生活"),
                    ("other", "其他"),
                ],
                db_index=True,
                default="other",
                max_length=20,
                verbose_name="归档类目",
            ),
        ),
        migrations.AddField(
            model_name="article",
            name="source",
            field=models.CharField(
                choices=[
                    ("manual", "手动"),
                    ("obsidian", "Obsidian导入"),
                    ("briefing", "晨报"),
                    ("import", "批量导入"),
                ],
                default="manual",
                max_length=20,
                verbose_name="来源",
            ),
        ),
        migrations.RunPython(backfill, migrations.RunPython.noop),
    ]
