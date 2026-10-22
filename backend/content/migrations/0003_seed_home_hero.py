"""预置首页 Hero 站点设置行，让后台「站点设置」直接出现可编辑条目。

值内容与 backend/content/api.py 的 DEFAULT_HOME_HERO 一致；这里内联而不 import，
避免迁移依赖运行时代码（api.py 依赖 ninja 等）。
"""

from __future__ import annotations

from django.db import migrations

DEFAULT_HOME_HERO = {
    "eyebrow": "PERSONAL INDEX",
    "title": "你好，我是 Bean。",
    "description": "后端工程师，在这里记录工作、学习与生活，也把值得留下的经验整理成一扇对外的窗。",
    "buttons": [
        {"label": "查看简历", "href": "/resume"},
        {"label": "关于我", "href": "/about"},
    ],
}


def seed_home_hero(apps, schema_editor):
    SiteSetting = apps.get_model("content", "SiteSetting")
    SiteSetting.objects.get_or_create(key="home_hero", defaults={"value": DEFAULT_HOME_HERO})


def unseed_home_hero(apps, schema_editor):
    SiteSetting = apps.get_model("content", "SiteSetting")
    SiteSetting.objects.filter(key="home_hero").delete()


class Migration(migrations.Migration):
    dependencies = [
        ("content", "0002_alter_article_category"),
    ]

    operations = [
        migrations.RunPython(seed_home_hero, unseed_home_hero),
    ]
