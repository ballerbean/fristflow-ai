/**
 * admin 前端的本地静态服务（A17 补缺）。
 *
 * 背景：`server/index.ts` 自交付起只处理 API 路由，根路径与静态资源一律落到
 * 「未知路径」404。前端 `web/index.html` 只被 4 个 e2e 脚本各自的临时服务器
 * 服务过——也就是说 `npm run admin` 起来后浏览器打开只有一个 JSON 404，
 * **没有可点的界面**。本模块把 e2e 已验证的静态服务范式提炼成生产实现。
 *
 * 与 e2e 脚本的关系：**复用思路，不复用代码**。e2e 脚本各自内联一份是为了
 * 让验收脚本自包含（不依赖被测系统的生产代码，否则「服务挂了自己却验不出」
 * 会变成假绿）；生产侧单独一份，两端独立才能互相验证。
 *
 * 为什么服务端要转译 .ts：前端是零构建的 TS 模块（`<script type="module"
 * src="./src/main.ts">`），浏览器不认 TS。这里用 TypeScript 的
 * `transpileModule` 做**单文件、无类型检查**的转译——类型正确性由
 * `npm run check`（astro check）负责，运行时只做语法剥离。
 *
 * 安全约束：
 *   - 只服务 `web/` 与 `shared/` 两个目录，路径穿越（`..`）一律 404；
 *   - 仅环回可达（由 index.ts 的环回闸保证，本模块不再重复判定）；
 *   - 不引入任何新的 npm 依赖（typescript 已是 devDependency）。
 */

import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, extname, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { IncomingMessage, ServerResponse } from 'node:http';
import ts from 'typescript';

/** admin 前端根目录（本文件位于 server/ 下，web/ 是其兄弟目录）。 */
const WEB_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'web');

/** shared/ 目录：前端与后端共用的类型、协议、frontmatter 序列化。 */
const SHARED_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'shared');

/** 扩展名 → MIME。.ts 按 JavaScript 送达（转译后）。 */
const MIME: Readonly<Record<string, string>> = {
	'.html': 'text/html; charset=utf-8',
	'.css': 'text/css; charset=utf-8',
	'.ts': 'text/javascript; charset=utf-8',
	'.mjs': 'text/javascript; charset=utf-8',
	'.js': 'text/javascript; charset=utf-8',
	'.svg': 'image/svg+xml',
	'.png': 'image/png',
	'.ico': 'image/x-icon',
};

/** 单文件转译 TS → ESM JavaScript（不做类型检查，仅语法剥离）。 */
function transpileTs(filePath: string): string {
	const output = ts.transpileModule(readFileSync(filePath, 'utf8'), {
		fileName: filePath,
		compilerOptions: {
			target: ts.ScriptTarget.ESNext,
			module: ts.ModuleKind.ESNext,
			verbatimModuleSyntax: false,
			isolatedModules: true,
		},
	});
	return output.outputText;
}

/**
 * 把 URL 路径解析为允许根目录内的绝对文件路径；越界或不存在返回 null。
 *
 * `/shared/...` 映射到 `shared/`，其余映射到 `web/`。解析后用
 * `startsWith(root + sep)` 做**前缀校验**（不是 `includes`），
 * 确保 `..` 穿越后落点仍在允许根内。
 */
function resolveStaticPath(pathname: string): { path: string; ext: string } | null {
	const isShared = pathname === '/shared' || pathname.startsWith('/shared/');
	const root = isShared ? SHARED_ROOT : WEB_ROOT;
	const rel = isShared ? pathname.slice('/shared'.length) : pathname;

	const decoded = decodeURIComponent(rel);
	if (decoded.includes('\0')) return null;

	const candidate = resolve(root, `.${normalize(decoded)}`);
	if (candidate !== root && !candidate.startsWith(root + sep)) return null;

	// 无扩展名时尝试补 .ts：前端 import 写成 './src/main' 也能命中。
	const withExt = existsSync(candidate) ? candidate : `${candidate}.ts`;
	if (!existsSync(withExt) || !statSync(withExt).isFile()) return null;

	return { path: withExt, ext: extname(withExt) };
}

/** 是否应由本模块处理的静态请求（非 /api/ 路径）。 */
export function isStaticRequest(pathname: string): boolean {
	return !pathname.startsWith('/api/');
}

/**
 * 服务一个静态请求。返回 true 表示已处理（调用方不应再走 API 路由）。
 *
 * 任何解析失败都以 404 收尾，且**不回显文件系统绝对路径**——那会把目录
 * 结构泄进响应体（本地工具虽只环回可达，仍是多余的信息暴露）。
 */
export function serveStatic(req: IncomingMessage, res: ServerResponse): boolean {
	const pathname = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;
	const target = resolveStaticPath(pathname === '/' ? '/index.html' : pathname);
	if (target === null) {
		res.writeHead(404, { 'content-type': 'application/json; charset=utf-8' });
		res.end(
			JSON.stringify({
				error: { code: 'E_STATE', category: 'state', message: '未找到该资源。' },
			}),
		);
		return true;
	}

	const mime = MIME[target.ext] ?? 'application/octet-stream';
	if (target.ext === '.ts') {
		res.writeHead(200, { 'content-type': mime });
		res.end(transpileTs(target.path));
		return true;
	}

	res.writeHead(200, { 'content-type': mime });
	res.end(readFileSync(target.path));
	return true;
}

/** 前端根目录（供测试与诊断使用）。 */
export const STATIC_ROOTS = { web: WEB_ROOT, shared: SHARED_ROOT } as const;
