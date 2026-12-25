"use client";

// Astryx 试用页（trial-astryx 分支）：用 Astryx 组件复刻一个 fristflow 风格的
// 「精选专题」区块，验证组件渲染、主题 token 与深色模式切换。
import { useState } from "react";
import Link from "next/link";
import { Theme } from "@astryxdesign/core/theme";
import { LinkProvider } from "@astryxdesign/core/Link";
import { neutralTheme } from "@astryxdesign/theme-neutral/built";
import { Badge } from "@astryxdesign/core/Badge";
import { Button } from "@astryxdesign/core/Button";
import { Card } from "@astryxdesign/core/Card";
import { Heading } from "@astryxdesign/core/Heading";
import { HStack } from "@astryxdesign/core/HStack";
import { Switch } from "@astryxdesign/core/Switch";
import { Text } from "@astryxdesign/core/Text";
import { TextInput } from "@astryxdesign/core/TextInput";
import { VStack } from "@astryxdesign/core/VStack";

const TOPICS = [
  { tag: "SAP", title: "SAP 后勤知识图谱", desc: "MM / SD / QM / WM 四条线，一张图看懂单据流。", count: 55 },
  { tag: "AI", title: "AI 作品集", desc: "把每天的工作 AI 化，沉淀成可展示的作品。", count: 12 },
  { tag: "FDE", title: "接口与集成", desc: "SAP 与外部系统对接的字段、逻辑与踩坑记录。", count: 8 },
];

export default function AstryxDemoPage() {
  const [dark, setDark] = useState(false);
  const [query, setQuery] = useState("");
  const visible = TOPICS.filter(
    (t) => !query || t.title.includes(query) || t.tag.toLowerCase().includes(query.toLowerCase()),
  );

  return (
    <Theme theme={neutralTheme} mode={dark ? "dark" : "light"}>
      <LinkProvider component={Link}>
        <VStack gap={4}>
          <HStack gap={3} vAlign="center">
            <Heading level={1}>Astryx 试用 · 精选专题</Heading>
            <Badge label="Beta" variant="info" />
          </HStack>
          <Text type="body" color="secondary">
            这是 trial-astryx 分支的最小验证页：卡片、按钮、输入框、开关均来自 Astryx，
            深色模式由 Theme 的 mode 属性切换，现有站点样式未改动。
          </Text>
          <HStack gap={4} vAlign="center">
            <Switch label="深色模式" value={dark} onChange={setDark} />
            <TextInput
              label="筛选专题"
              value={query}
              onChange={setQuery}
              placeholder="输入 SAP / AI / FDE"
              hasClear
            />
          </HStack>
          <VStack gap={3}>
            {visible.map((t) => (
              <Card key={t.tag} padding={4}>
                <VStack gap={2}>
                  <HStack gap={2} vAlign="center">
                    <Badge label={t.tag} variant="neutral" />
                    <Heading level={2}>{t.title}</Heading>
                    <Badge label={`${t.count} 篇`} variant="success" />
                  </HStack>
                  <Text type="body" color="secondary">
                    {t.desc}
                  </Text>
                  <HStack gap={2}>
                    <Button label="进入专题" variant="primary" href="/" />
                    <Button label="查看全部" variant="ghost" href="/" />
                  </HStack>
                </VStack>
              </Card>
            ))}
            {visible.length === 0 && <Text type="body">没有匹配的专题，换个关键词试试。</Text>}
          </VStack>
        </VStack>
      </LinkProvider>
    </Theme>
  );
}
