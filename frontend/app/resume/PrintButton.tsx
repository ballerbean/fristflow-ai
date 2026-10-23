"use client";

interface PrintButtonProps {
  name: string;
}

/** 文件名禁止出现路径分隔符等非法字符，空名兜底为「个人简历」。 */
function safeFileName(name: string): string {
  return name.replace(/[\\/:*?"<>|]/g, "-").trim() || "个人简历";
}

/** 浏览器用 document.title 作为「另存为 PDF」的默认文件名，日期取本地时区。 */
function buildPrintTitle(name: string): string {
  const now = new Date();
  const pad = (value: number): string => String(value).padStart(2, "0");
  const date = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  return `${safeFileName(name)}-简历-${date}`;
}

export default function PrintButton({ name }: PrintButtonProps) {
  const handleClick = (): void => {
    const previousTitle = document.title;
    document.title = buildPrintTitle(name);
    try {
      // 走浏览器原生打印（另存为 PDF），文本可选中，不引入截图类依赖。
      window.print();
    } finally {
      document.title = previousTitle;
    }
  };

  return (
    <button
      className="button button--secondary resume-print-button"
      onClick={handleClick}
      type="button"
    >
      下载 PDF
    </button>
  );
}
