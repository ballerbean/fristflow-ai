// @ts-check
import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// 站点 URL（canonical 域名）用环境级配置：docs/设计文档.md 7.2 节「配置隔离」要求
// 站点 URL、环境标识走环境级配置，禁止把测试域名/预览 URL 固化为生产 canonical URL。
// - 未设置时回落 http://localhost:4321（仅本地开发）
// - 生产由 CI 注入 SITE_URL（见 docs/配置说明.md）
const site = process.env.SITE_URL ?? 'http://localhost:4321';

// sitemap：公开页面清单（需求文档 FR-C-05）。
// 私有/草稿条目不生成页面（getPublicEntries 已过滤），故其 URL 不会出现在产物中；
// 这里再显式排除非内容页，保持 sitemap 只含可收录的公开页面。
// /archives 是公开页，不在排除列表内，按预期进入 sitemap。
const EXCLUDED_PATHS = ['/404', '/search'];

// sitemap lastmod（E10 评估结论：降级不做）。
// @astrojs/sitemap 的 serialize 在 `astro:build:done` 内执行，而该钩子属于本文件作用域——
// Astro 用不加载 content 插件的最小 Vite SSR 环境解析 astro.config，`astro:content` 在此
// 不可解析（实测 ERR_MODULE_NOT_FOUND），拿不到条目 date；绕开需读 Astro 内部数据文件或
// 另建构建期清单，属脆弱耦合且要新增依赖，故按任务卡降级：不写 lastmod，避免产物 diff 噪音。

// ============================================================================
// admin 本地管理端：dev-only 挂载（docs/admin融入主程序与数据填充方案.md 方案 A2/A4）
// ============================================================================
//
// 目标形态：`npm run dev` 一个进程同时提供
//   http://localhost:4321/         站点（Astro，不变）
//   http://localhost:4321/admin/   admin 管理端（同一进程、同一 origin）
// `npm run admin` 独立模式（:4322）保持原样，本段代码不参与它。
//
// 三条硬约束（违反即失败）：
//   1. **build 绝不挂载**：插件 `apply: 'serve'`，configureServer 只在 dev 被调用，
//      因此 `npm run build` 的产物里 grep 不到任何 admin 痕迹
//      （验收：`ls dist | grep -i admin` 零命中）。
//   2. **不削弱环回模型**：admin handler 的第一道闸仍是「socket 远程地址必须是
//      环回」（handleRequest 里一行未动）。astro dev 默认只绑 localhost；
//      **不要用 `astro dev --host`**——那会把 admin 暴露到环回之外，
//      直接违反 docs/admin-架构设计.md §2.1。
//   3. **不复制任何判定逻辑**：这里只做「前缀翻译」，鉴权 / 同源 / CSRF / 限流 /
//      路由 / 静态服务全部仍是 tools/admin/server 那一份代码。

/** dev 场景注入的期望来源（同源白名单）：页面 origin 是 :4321 而非 :4322。 */
const ADMIN_DEV_ORIGINS = ['http://localhost:4321', 'http://127.0.0.1:4321'];

/** SPA 挂载前缀（无尾斜杠形态会 301 到带斜杠，见 createAdminMiddleware）。 */
const ADMIN_PREFIX = '/admin';

/**
 * dev 场景归 admin 管、但**不剥前缀**的两个前缀：
 *   - `/api`：SPA 的 fetch 用相对路径（auth-client 的 API_BASE 是空串），
 *     在 `/admin/` 页面下解析到站点根，故请求落到 `/api/*`；
 *   - `/shared`：web/src 用 `../../shared/xxx.ts` 引契约层，同样解析到站点根。
 * 两个前缀在 :4322 独立模式下本来就是根路径，故路径行为零变化。
 */
const ADMIN_DEV_PASSTHROUGH_PREFIXES = ['/api', '/shared'];

/** dev server 默认端口；只在取不到真实监听端口时兜底显示。 */
const DEFAULT_DEV_PORT = 4321;

/** admin 请求处理器：与 http.Server / Vite dev middleware 的签名一致。 */
/** @typedef {import('node:http').IncomingMessage} IncomingMessage */
/** @typedef {import('node:http').ServerResponse} ServerResponse */
/** @typedef {(err?: unknown) => void} NextFunction */
/** @typedef {(req: IncomingMessage, res: ServerResponse) => void} AdminRequestHandler */
/** @typedef {(req: IncomingMessage, res: ServerResponse, next: NextFunction) => void} AdminMiddleware */

/**
 * 运行期动态加载 admin server 模块（Node TS，类型由 Node 的类型擦除直接跑）。
 *
 * 为什么不是文件顶部的静态 import：astro.config.mjs 会被 rolldown 打包成临时
 * 文件再加载（Vite 的 bundleConfigFile），静态 import 会把整个 admin server
 * 打进那个临时包——而 `server/static.ts` 用 `import.meta.url` 定位 `web/`
 * 目录，基准一丢，`/admin/` 下的静态资源会全部 404。用「变量 specifier + 绝对
 * file URL」让打包器无法静态分析它，模块便在运行期从仓库里的真实路径加载，
 * `import.meta.url` 才是对的。
 *
 * cwd 即仓库根（`npm run dev` 由 npm 从 package.json 所在目录启动），与 admin
 * 自身对 repoRoot / .staging / data/audit 的相对路径假设一致。
 */
async function loadAdminServerModule() {
	const entry = pathToFileURL(resolve(process.cwd(), 'tools/admin/server/index.ts')).href;
	return import(entry);
}

/**
 * 生成 admin 的 dev 中间件（pathless，自己判前缀）。
 *
 * 为什么不用 `server.middlewares.use('/admin', handler)`：connect 会把挂载前缀
 * 从 `req.url` 里**剥掉**再交给 handler，于是 `/admin` 与 `/admin/` 都变成
 * `/`——两者无法区分，而「无尾斜杠」这一种必须 301（见下）。自己判前缀可以拿到
 * 完整原始路径，判据只有一处。
 *
 * @param {AdminRequestHandler} handler
 * @returns {AdminMiddleware}
 */
function createAdminMiddleware(handler) {
	return (req, res, next) => {
		const url = req.url ?? '/';
		const pathname = new URL(url, 'http://127.0.0.1').pathname;

		// ① `/admin`（无尾斜杠）→ 301 `/admin/`。
		// 选 301 而不是「直接按 /admin/ 渲染」：SPA 用相对路径引 ./src/main.ts
		// 与 ./admin.css，相对路径的基准是**文档 URL 的目录**——`/admin` 的基准
		// 是 `/`，资源会解析成 `/src/main.ts` 而 404；`/admin/` 的基准才是
		// `/admin/`。尾斜杠不是美观问题，是相对路径能否解析的问题。
		if (pathname === ADMIN_PREFIX) {
			res.writeHead(301, { Location: `${ADMIN_PREFIX}/` });
			res.end();
			return;
		}

		// ② `/admin/*` → 剥掉前缀后交给 handler。
		// handler 的路由表与静态解析都以「站点根」为基准（与 :4322 完全同一份
		// 代码），故这里只做前缀翻译，不在 admin 里引入第二套前缀认知。
		// `url` 不以字面前缀开头（百分号编码伪装的前缀）时不猜，放走给后续中间件。
		if (pathname.startsWith(`${ADMIN_PREFIX}/`) && url.startsWith(ADMIN_PREFIX)) {
			req.url = url.slice(ADMIN_PREFIX.length) || '/';
			handler(req, res);
			return;
		}

		// ③ `/api/*`、`/shared/*` → 原样转发（这两个前缀在两种模式下都是根路径）。
		if (ADMIN_DEV_PASSTHROUGH_PREFIXES.some((prefix) => pathname.startsWith(`${prefix}/`))) {
			handler(req, res);
			return;
		}

		next();
	};
}

/**
 * dev server 真正开始监听后打印 admin 访问令牌。
 *
 * 为什么挂 `listening` 事件而不是在 configureServer 里直接打印：Vite 的
 * configureServer（含其返回的 post 钩子）跑在 http server `listen()` **之前**，
 * 那时还不知道最终端口（端口被占用时会顺延）。监听事件触发时 `address()` 给的
 * 才是真实端口，横幅里的地址才不会说谎。
 *
 * 横幅复用 admin 侧的 `startupBanner()`，格式与 `npm run admin` 一字不差，
 * 只把入口换成 `/admin/`（第四个参数）。
 *
 * @param {import('vite').ViteDevServer} server
 * @param {string} token
 * @param {(token: string, host: string, port: number, entryPath?: string) => string[]} startupBanner
 */
function printAdminBannerOnListening(server, token, startupBanner) {
	const write = () => {
		for (const line of startupBanner(
			token,
			'localhost',
			devServerPort(server),
			`${ADMIN_PREFIX}/`,
		)) {
			process.stdout.write(`${line}\n`);
		}
	};
	const httpServer = server.httpServer;
	// middleware 模式没有自己的 http server；已在监听则 'listening' 不会再来。
	if (httpServer === null || httpServer.listening) {
		write();
		return;
	}
	httpServer.once('listening', write);
}

/** @param {import('vite').ViteDevServer} server */
function devServerPort(server) {
	const address = server.httpServer?.address();
	if (typeof address === 'object' && address !== null) {
		return address.port;
	}
	return server.config.server.port ?? DEFAULT_DEV_PORT;
}

/**
 * dev-only Vite 插件：把 admin 请求处理器挂进 Astro dev server。
 *
 * `enforce: 'pre'` 让本插件的 configureServer 先于 Astro/Vite 内部中间件注册，
 * 于是 `/admin`、`/api`、`/shared` 一定先到 admin，不会被 dev server 的
 * HTML fallback / 404 中间件接走。
 *
 * @returns {import('vite').Plugin}
 */
function adminDevPlugin() {
	/** @type {import('vite').Plugin} */
	return {
		name: 'my-site-admin-dev',
		apply: 'serve',
		enforce: 'pre',
		async configureServer(server) {
			const adminModule = await loadAdminServerModule();
			const handler = adminModule.createAdminHandler({ expectedOrigins: ADMIN_DEV_ORIGINS });
			server.middlewares.use(createAdminMiddleware(handler));
			printAdminBannerOnListening(server, handler.token, adminModule.startupBanner);
		},
	};
}

// https://astro.build/config
export default defineConfig({
	site,
	// 站内导航预取：hover 链接即后台拉取目标页，点击近乎瞬时打开。
	// Astro 内建能力，零额外依赖；hover 策略在移动端与 prefers-reduced-motion 下
	// 自动降级为 viewport 预取。Pagefind 资源仅在访问 /search 时按需加载，
	// 与预取无交集。
	prefetch: { prefetchAll: true, defaultStrategy: 'hover' },
	integrations: [
		sitemap({
			filter: (page) => !EXCLUDED_PATHS.some((path) => new URL(page).pathname.startsWith(path)),
		}),
	],
	// dev-only：admin 挂在 /admin 与 /api 下（apply: 'serve'，build 不挂载）。
	vite: {
		plugins: [adminDevPlugin()],
	},
});
