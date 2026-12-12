import { ImageResponse } from "next/og";
import type { NextRequest } from "next/server";

export const runtime = "nodejs";

/**
 * 分享图生成：白底 + 墨字衬线标题 + 朱橙发丝线 + Bebas 小标，与站内 DESIGN.md 同语言。
 * 中文字体按标题文本向 Google Fonts 取子集 ttf（satori 不支持 woff2）；
 * 取字失败时降级为只渲染英文小标与站名，绝不返回破图。
 */
async function loadFontSubset(
  family: string,
  weight: number,
  text: string,
): Promise<ArrayBuffer | null> {
  try {
    const cssUrl = `https://fonts.googleapis.com/css2?family=${encodeURIComponent(family)}:wght@${weight}&text=${encodeURIComponent(text)}`;
    const cssRes = await fetch(cssUrl, {
      signal: AbortSignal.timeout(2500),
      headers: { "User-Agent": "Mozilla/5.0" },
    });
    if (!cssRes.ok) return null;
    const css = await cssRes.text();
    const match = css.match(/src: url\((https:[^)]+)\) format\('truetype'\)/);
    if (!match) return null;
    const fontRes = await fetch(match[1], { signal: AbortSignal.timeout(2500) });
    return fontRes.ok ? await fontRes.arrayBuffer() : null;
  } catch {
    return null;
  }
}

function clamp(value: string | null, fallback: string, max: number): string {
  const text = (value ?? "").replace(/\s+/g, " ").trim();
  return (text || fallback).slice(0, max);
}

export async function GET(req: NextRequest): Promise<Response> {
  const title = clamp(req.nextUrl.searchParams.get("title"), "Bean", 60);
  const kicker = clamp(req.nextUrl.searchParams.get("kicker"), "BEAN", 32).toUpperCase();
  const [serif, bebas] = await Promise.all([
    loadFontSubset("Noto Serif SC", 600, `${title}Bean个人门户`),
    loadFontSubset("Bebas Neue", 400, `${kicker}BEANPERSONALINDEX0123456789/·-`),
  ]);
  const fonts = [
    ...(serif
      ? [{ name: "Noto Serif SC", data: serif, weight: 600 as const, style: "normal" as const }]
      : []),
    ...(bebas
      ? [{ name: "Bebas Neue", data: bebas, weight: 400 as const, style: "normal" as const }]
      : []),
  ];
  const titleSize = title.length > 30 ? 48 : title.length > 20 ? 56 : title.length > 15 ? 62 : title.length > 11 ? 72 : 84;

  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          background: "#FFFFFF",
          color: "#171717",
          padding: "64px 72px",
          fontFamily: serif ? "Noto Serif SC" : "sans-serif",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
          <div style={{ width: 64, height: 2, background: "#EB5939" }} />
          <div
            style={{
              fontFamily: bebas ? "Bebas Neue" : "sans-serif",
              fontSize: 28,
              letterSpacing: 6,
              color: "#6E6F71",
            }}
          >
            {kicker}
          </div>
        </div>
        <div
          style={{
            display: "flex",
            fontSize: serif ? titleSize : 84,
            fontWeight: 600,
            lineHeight: 1.25,
            letterSpacing: -1,
          }}
        >
          {serif ? title : "Bean"}
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
          <div style={{ display: "flex", height: 1, background: "#D5D5D2" }}>
            <div style={{ width: 64, height: 1, background: "#EB5939" }} />
          </div>
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              fontFamily: bebas ? "Bebas Neue" : "sans-serif",
              fontSize: 26,
              letterSpacing: 5,
              color: "#6E6F71",
            }}
          >
            <div>BEAN</div>
            <div>PERSONAL INDEX</div>
          </div>
        </div>
      </div>
    ),
    {
      width: 1200,
      height: 630,
      fonts: fonts.length > 0 ? fonts : undefined,
      headers: {
        "Cache-Control": "public, max-age=86400, s-maxage=604800, immutable",
      },
    },
  );
}
