from django.conf import settings
from django.conf.urls.static import static
from django.contrib import admin
from django.urls import path

from content.api import api
from content.media import serve_published_media
from english.api import english_api, english_api_public
from resume.api import resume_api

# 后台站点标题（登录页 <title> 与 simpleui 顶栏共用）
admin.site.site_header = "Fristflow 内容后台"
admin.site.site_title = "Fristflow 后台"
admin.site.index_title = "内容管理"

urlpatterns = [
    path("admin/", admin.site.urls),
    path("api/v1/", api.urls),
    path("api/v1/me/english/", english_api.urls),
    path("api/v1/public/english/", english_api_public.urls),
    path("api/v1/resume", resume_api.urls),
    path("media/<path:path>", serve_published_media, name="published-media"),
]
if settings.DEBUG:
    urlpatterns += static(settings.STATIC_URL, document_root=settings.STATIC_ROOT)
