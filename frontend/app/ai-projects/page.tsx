import CategoryPage from "@/components/workbench/CategoryPage";
export default function AiProjectsPage() {
  return <CategoryPage accent="ai" title="AI 项目" intro="把工作 AI 化的作品：晨报、管理室、技能与工具。" entries={[
    { icon: "ai", tag: "作品", title: "AI 作品集", desc: "晨报系统、更新管理室、技能包等。", href: "/ai/works" },
    { icon: "grid", tag: "项目", title: "项目", desc: "独立项目与实验。", href: "/project" },
    { icon: "book", tag: "提示词", title: "提示词档案馆", desc: "可复用的提示词收藏。", href: "/prompt-atlas" },
    { icon: "search", tag: "精选", title: "X 精选", desc: "AI 玩法帖子精选与解读。", href: "/ai/x-picks" },
    { icon: "bench", tag: "工具", title: "工具箱", desc: "自用小工具。", href: "/tools" },
  ]} />;
}
