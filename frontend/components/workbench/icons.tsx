// 工作台 SVG 图标（stroke 1.5，无 emoji、无 sparkle）
const P: Record<string, string> = {
  home: "M3 10.5 12 3l9 7.5M5 9.5V21h14V9.5M9.5 21v-6h5v6",
  sap: "M4 20V9m5.5 11V4M15 20v-8m5 8V7M2.5 20h19",
  ai: "M7 7h10v10H7zM10 7V3.5M14 7V3.5M10 20.5V17M14 20.5V17M7 10H3.5M7 14H3.5M20.5 10H17M20.5 14H17",
  docs: "M6 2.5h8L19 7v14.5H6zM14 2.5V7h5M9 12h6M9 16h6",
  bench: "M4 5h16M4 12h16M4 19h10M17 16l3 3-3 3",
  search: "M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM16.5 16.5 21 21",
  resume: "M7 3h7l4 4v14H7zM14 3v4h4M10 12h5M10 16h5",
  arrow: "M4 12h15M13 6l6 6-6 6",
  book: "M5 3.5h13V21H5zM5 17.5h13M9 7.5h5",
  grid: "M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z",
  link: "M10 14a4 4 0 0 0 6 0l3-3a4 4 0 1 0-6-6l-1.5 1.5M14 10a4 4 0 0 0-6 0l-3 3a4 4 0 1 0 6 6l1.5-1.5",
  town: "M4 21V10l5-4v15M9 21V6l6-3v18M15 21v-9l5 3v6M2.5 21h19",
};
export function Icon({ name, size = 20 }: { name: string; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={P[name] ?? P.grid} />
    </svg>
  );
}
