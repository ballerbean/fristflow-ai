# 2026-12-25 Gregory 拍板：新文档默认公开意图；发布状态机（reviewed+敏感扫描+desensitized）不变。
from django.db import migrations, models
class Migration(migrations.Migration):
    dependencies = [("content", "0010_article_public_desensitized_flags")]
    operations = [
        migrations.AlterField(
            model_name="article",
            name="is_public",
            field=models.BooleanField(default=True, help_text="作者显式决定对外公开；未打开时即使已发布也不进公开接口。", verbose_name="显式公开"),
        ),
    ]
