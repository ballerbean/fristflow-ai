// 自定义 content loader：读 data/content-snapshot.json，返回与 glob loader 兼容的形状。
//
// 设计依据
//   docs/后端重构-D1架构-v2.md §5.3（D1 → Pages）：`src/content.config.ts` 的 glob
//   loader（base `./src/content/<name>`）换成读快照 JSON 的 loader，**页面层零改动**
//   ——`getCollection` 的返回形状由本 loader 保证兼容。
//
// 契约（页面层依赖的四件事，缺一不可）
//   1. `id`       —— 条目标识，同时是路由末段（entryHref 拼 `/notes/<id>/`）
//   2. `data`     —— 过 zod schema 的 frontmatter（构建期 ④ 校验层仍然生效）
//   3. `body`     —— 原始 Markdown 正文（阅读时长等仍取它）
//   4. `rendered` —— render(entry) 要用的 HTML（glob 路径由 markdown entry type 产出）
// 快照里额外带一份 `markdown`（完整文档）就是为了 4：renderMarkdown 需要能解析出
// frontmatter 的完整文本，只给 body 会在正文以 `---` 开头时被误判成 frontmatter。
//
// 四集合怎么分流
//   快照是**全站一份**，条目自带 `collection` 字段；每个集合的 loader 实例按
//   `collection` 取自己那一份。因此四集合共用同一个 loader 工厂，不写四遍。
//
// 隐私
//   本 loader **不做**公开性判定——那是 content_sync.py 的隐私闸（SQL WHERE +
//   取回后断言）的职责。这里只忠实渲染快照里的行。两层分开的理由：判定放在离
//   数据最近的地方（SQL），渲染放在离页面最近的地方，任一层都看得见对方的存在。
//   若快照里出现非公开行，dist canary 扫描（scripts/build/dist_canary.py）会红。
//
// 回滚开关
//   `CONTENT_SOURCE=glob` 时 src/content.config.ts 会切回 glob loader。注意 M2 已从
//   git 删除 src/content/ 下的文章，故切回前必须先 `git checkout <M2 之前> --
//   src/content/` 恢复文件（见 docs/配置说明.md「回滚」）。

import { existsSync, promises as fs } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Loader, LoaderContext } from 'astro/loaders';

/** 快照相对仓库根的位置。data/ 已被 .gitignore 忽略——它是派生物，不是真相源。 */
const SNAPSHOT_PATH = 'data/content-snapshot.json';

/** 只认这一版快照形状；不认识的版本必须响响亮亮地失败，而不是猜着解析。 */
const SNAPSHOT_SCHEMA = 'content-snapshot/v1';

/**
 * 快照里一条内容的 frontmatter（**未校验**，交给 parseData 过 zod）。
 * 字段与 src/content.config.ts 的 contentSchema 一一对应；`image` 可选，
 * 缺省时整个键不出现（z.string().optional() 不收 null）。
 *
 * 用 type 而不是 interface：parseData 的泛型约束是 `Record<string, unknown>`，
 * 而 interface 没有隐式索引签名，传进去会被约束拒掉。
 */
type SnapshotEntryData = {
	title: string;
	date: string;
	type: string;
	summary: string;
	tags: string[];
	publish: boolean;
	draft: boolean;
	image?: string;
};

type SnapshotEntry = {
	collection: string;
	id: string;
	data: SnapshotEntryData;
	body: string;
	markdown: string;
};

type SnapshotMeta = {
	schema: string;
	generator?: string;
	exported_at?: string;
	source?: string;
	count?: number;
	skipped_private_or_draft?: number;
	latest_updated_at?: string | null;
	collections?: Record<string, number>;
};

type Snapshot = {
	meta: SnapshotMeta;
	entries: SnapshotEntry[];
};

/** loader 上下文里的 logger（AstroIntegrationLogger 未导出公开类型，从这里取）。 */
type LoaderLogger = LoaderContext['logger'];

/** 快照缺失时给站长的提示——这是 M2 最常见的一次性磕绊，话说明白能省一轮排查。 */
const MISSING_SNAPSHOT_HINT = [
	`找不到内容快照 ${SNAPSHOT_PATH}。`,
	'D1 是已发布内容的唯一真相源，构建/开发前需先拉取快照：',
	'  npm run content:sync        # 无 D1 凭据时自动用合成 fixture',
	'  npm run content:sync:remote # 配了只读 token 后拉远程 D1',
	'（或临时切回 glob loader：CONTENT_SOURCE=glob，需先恢复 src/content/ 下的文章）',
].join('\n');

/**
 * 读并粗校验快照。
 *
 * 只做「形状对不对」的检查（schema 版本、entries 是数组、每条有 id/collection/
 * data/markdown），**不做**字段级校验——那是 parseData 里 zod 的活。两层不要互相
 * 代劳：这里多校验一分，就多一处会与 contentSchema 漂移的规则。
 */
async function readSnapshot(snapshotUrl: URL, logger: LoaderLogger): Promise<Snapshot> {
	if (!existsSync(snapshotUrl)) {
		throw new Error(MISSING_SNAPSHOT_HINT);
	}
	let payload: Snapshot;
	try {
		payload = JSON.parse(await fs.readFile(snapshotUrl, 'utf-8')) as Snapshot;
	} catch (error) {
		throw new Error(
			`内容快照 ${SNAPSHOT_PATH} 读不懂：${error instanceof Error ? error.message : String(error)}`,
			{ cause: error },
		);
	}
	const meta = payload?.meta;
	if (meta?.schema !== SNAPSHOT_SCHEMA) {
		throw new Error(
			`内容快照 ${SNAPSHOT_PATH} 的 schema 版本是 ${JSON.stringify(meta?.schema)}，` +
				`本 loader 只支持 ${SNAPSHOT_SCHEMA}。请重新运行 npm run content:sync。`,
		);
	}
	if (!Array.isArray(payload.entries)) {
		throw new Error(`内容快照 ${SNAPSHOT_PATH} 缺少 entries 数组。`);
	}
	for (const entry of payload.entries) {
		if (!entry?.id || !entry?.collection || !entry?.data || typeof entry.markdown !== 'string') {
			throw new Error(
				`内容快照 ${SNAPSHOT_PATH} 里有一条形状不完整的条目：` +
					`${JSON.stringify({ id: entry?.id, collection: entry?.collection })}`,
			);
		}
	}
	logger.info(
		`内容快照 ${SNAPSHOT_PATH}：${payload.entries.length} 篇` +
			`（来源 ${meta.source ?? '未知'}，导出于 ${meta.exported_at ?? '未知'}）`,
	);
	return payload;
}

/**
 * 把一个集合的条目写进 store。
 *
 * `store.clear()` 先清空：快照 loader 是全量刷新语义（没有增量游标），留着上次的
 * 条目会让「已从快照里删掉的文章」继续出现在站点上。scopedStore 的 clear 只清本集合。
 */
async function syncCollection(context: LoaderContext, snapshot: Snapshot): Promise<number> {
	const { collection, logger, store, parseData, renderMarkdown, generateDigest } = context;
	const mine = snapshot.entries.filter((entry) => entry.collection === collection);

	store.clear();
	for (const entry of mine) {
		// parseData 跑 collection schema：字段缺失/类型不对时构建失败（④ 校验层）。
		const data = await parseData({ id: entry.id, data: entry.data });
		// 完整 Markdown 文档进 renderMarkdown，与 glob 路径的渲染输入一致。
		const rendered = await renderMarkdown(entry.markdown);
		store.set({
			id: entry.id,
			data,
			body: entry.body,
			rendered,
			digest: generateDigest(entry.markdown),
		});
	}
	logger.info(`集合 ${collection}：载入 ${mine.length} 篇。`);
	return mine.length;
}

/** dev 下监听快照变化：`npm run content:sync` 后不必重启 dev server。 */
function watchSnapshot(context: LoaderContext, snapshotUrl: URL, initial: Snapshot): void {
	const { watcher, logger } = context;
	if (!watcher) {
		return;
	}
	const directory = fileURLToPath(new URL('.', snapshotUrl));
	if (!existsSync(directory)) {
		return;
	}
	// 监听目录而不是文件：content_sync.py 是「写临时文件再替换」的形态，
	// 盯单个文件会在替换瞬间丢掉监听（Windows 上尤其容易）。
	watcher.add(directory);
	// 用闭包变量持有「当前快照」，变化时整体替换——不是原地改数组，
	// 那样 syncCollection 可能读到改到一半的状态。
	let current = initial;
	const onChange = async (changedPath: string) => {
		if (fileURLToPath(snapshotUrl) !== changedPath) {
			return;
		}
		try {
			current = await readSnapshot(snapshotUrl, logger);
			await syncCollection(context, current);
			logger.info('内容快照已变化，重新载入。');
		} catch (error) {
			logger.error(
				`重新载入内容快照失败：${error instanceof Error ? error.message : String(error)}`,
			);
		}
	};
	watcher.on('change', onChange);
	watcher.on('add', onChange);
}

/**
 * 造一个读快照的 loader。四个集合同用这一个工厂（条目按 `collection` 字段分流）。
 * @returns {Loader}
 */
export function snapshotLoader(): Loader {
	return {
		name: 'd1-snapshot-loader',
		async load(context: LoaderContext) {
			const snapshotUrl = new URL(SNAPSHOT_PATH, context.config.root);
			const snapshot = await readSnapshot(snapshotUrl, context.logger);
			await syncCollection(context, snapshot);
			watchSnapshot(context, snapshotUrl, snapshot);
		},
	};
}
