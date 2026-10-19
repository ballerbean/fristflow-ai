/**
 * Workers 侧发布（M1a）——ready → published：写 D1 articles + article_tags + 审计行。
 *
 * 与 Node 版 publish.ts 的差别是**落点**：Node 版写 `src/content/` + `public/img/`
 * （git 可见、不可撤回）；Workers 版按 §5.2 写 **D1**（`publish=1` + 审计行，队列操作
 * 直接改 D1 行，无中间态文件）。响应契约不变：`{ published, failed }`，逐项失败不连坐，
 * policy/scan/conflict **整批中止**（与 Node 同：预检任不过即整批零写入）。
 *
 * 防线仍走 defense-bridge（M1a 占位放行；M1b Pyodide 后恢复「私有目录默认拦截、
 * 敏感命中整批中止」）。图片 M1a 存 payload.base64，本卡**不写 R2**（cover_key 留空，
 * M1b 迁 R2）；正文按「被引用才带」由 payload 层保证（上传即逐文件入队，图片本就是独立项）。
 *
 * deny-by-default 不变：manifest 缺 slug → 拒（不兜底猜测）；source 缺失 → 交 policy
 * （M1a 占位放行，M1b 起 source 空 = 未知来源被拦）。
 */

import {
	COLLECTION_BY_TYPE,
	type ApiError,
	type ContentType,
} from '../../tools/admin/shared/types.ts';
import { apiError } from './errors.ts';
import type { UploadQueue } from './queue.ts';
import type { AuditLog } from './audit.ts';
import type { DefenseBridge } from './defense-bridge.ts';
import type { D1Database } from './env.ts';

/** 单次发布上限（有界，避免一次请求遍历整队；与 Node 版 MAX_PUBLISH_BATCH 一致）。 */
export const MAX_PUBLISH_BATCH = 20;

export interface PublishDeps {
	readonly db: D1Database;
	readonly queue: UploadQueue;
	readonly audit: AuditLog;
	readonly bridge: DefenseBridge;
}

/** 一个发布失败项。 */
export interface PublishFailure {
	readonly id: string;
	readonly error: ApiError;
}

/** 剥掉正文头部的 frontmatter 块（只用于把「完整 md」拆成 articles.body；字段另取 manifest）。 */
export function stripFrontmatter(text: string): string {
	const normalized = text.replace(/\r\n/g, '\n');
	const lines = normalized.split('\n');
	if (lines[0]?.trim() !== '---') {
		return normalized.replace(/^\s+/, '');
	}
	for (let i = 1; i < lines.length; i += 1) {
		const line = lines[i]?.trim();
		if (line === '---' || line === '...') {
			return lines
				.slice(i + 1)
				.join('\n')
				.replace(/^\s+/, '');
		}
	}
	// 没有闭合：保守视为无 frontmatter，整体作正文（不猜）。
	return normalized.replace(/^\s+/, '');
}

/** 执行一次发布（整批）。返回响应体 { published, failed }。 */
export async function publish(
	deps: PublishDeps,
	ids: readonly string[],
): Promise<{ published: string[]; failed: PublishFailure[] }> {
	const published: string[] = [];
	const failed: PublishFailure[] = [];

	// —— ① 逐项前置检查，收集可发布项 ——
	interface Candidate {
		id: string;
		slug: string;
		collection: string;
		body: string;
		source: string | null;
		title: string;
		date: string;
		type: ContentType;
		summary: string;
		tags: readonly string[];
		publishFlag: boolean;
		draftFlag: boolean;
	}
	const candidates: Candidate[] = [];
	for (const id of ids) {
		const task = await deps.queue.get(id);
		if (task === undefined) {
			failed.push({ id, error: apiError('E_STATE', '队列项不存在。') });
			continue;
		}
		if (task.stage !== 'ready') {
			failed.push({ id, error: apiError('E_STATE', '仅 ready 的项可发布。') });
			continue;
		}
		const manifest = task.manifest;
		if (manifest === null || manifest.slug.length === 0) {
			failed.push({ id, error: apiError('E_STATE', '缺少 manifest（slug），无法确定落盘路径。') });
			continue;
		}
		const payload = await deps.queue.getPayload(id);
		const bodyText = payload?.body ?? '';
		candidates.push({
			id,
			slug: manifest.slug,
			collection: COLLECTION_BY_TYPE[manifest.type],
			body: stripFrontmatter(bodyText),
			source: manifest.source !== undefined && manifest.source.length > 0 ? manifest.source : null,
			title: manifest.title,
			date: manifest.date,
			type: manifest.type,
			summary: manifest.summary,
			tags: manifest.tags,
			publishFlag: manifest.publish,
			draftFlag: manifest.draft,
		});
	}

	if (candidates.length === 0) {
		return { published, failed };
	}

	// —— ② 预检：放行判定 + 敏感扫描（整批中止的落点；M1a 占位放行）——
	for (const candidate of candidates) {
		try {
			const policy = await deps.bridge.policy(candidate.source ?? candidate.slug, {
				title: candidate.title,
				date: candidate.date,
				type: candidate.type,
				summary: candidate.summary,
				publish: candidate.publishFlag,
				draft: candidate.draftFlag,
			});
			if (!policy.allowed) {
				return abortBatch(
					deps,
					candidates,
					apiError('E_POLICY', '放行判定拒绝：来源不在公开候选目录内或未显式放行，整批中止。'),
					failed,
				);
			}
			const scan = await deps.bridge.scan(candidate.body);
			if (scan.count > 0) {
				return abortBatch(
					deps,
					candidates,
					apiError('E_SCAN', `敏感扫描命中 ${scan.count} 处，整批中止（未写任何行）。`),
					failed,
				);
			}
		} catch {
			return abortBatch(
				deps,
				candidates,
				apiError('E_CONVERT', '防线执行失败，详情见服务端审计日志（已脱敏）。'),
				failed,
			);
		}
	}

	// —— ③ 冲突预检：本批 slug 撞车 + 目标已存在且内容不同（写任何行之前）——
	const seen = new Set<string>();
	for (const candidate of candidates) {
		if (seen.has(candidate.slug)) {
			return abortBatch(
				deps,
				candidates,
				apiError('E_CONFLICT', `本批存在重复目标：${candidate.slug}（两条条目 slug 撞车）。`),
				failed,
			);
		}
		seen.add(candidate.slug);
		const existing = await deps.db
			.prepare('SELECT body FROM articles WHERE id = ?')
			.bind(candidate.slug)
			.first<{ body: string }>();
		if (existing !== null && existing.body !== candidate.body) {
			return abortBatch(
				deps,
				candidates,
				apiError('E_CONFLICT', `目标已存在且内容不同：${candidate.slug}（拒绝覆盖，需显式确认）。`),
				failed,
			);
		}
	}

	// —— ④ 写 D1 + 状态迁移 ready → published + 审计（逐项）——
	const stamp = new Date().toISOString();
	for (const candidate of candidates) {
		try {
			await deps.db
				.prepare(
					`INSERT INTO articles (id, collection, title, date, type, summary, body, publish, draft, cover_key, source, created_at, updated_at)
					 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
					 ON CONFLICT(id) DO UPDATE SET title = excluded.title, date = excluded.date, summary = excluded.summary, body = excluded.body, publish = excluded.publish, draft = excluded.draft, source = excluded.source, updated_at = excluded.updated_at`,
				)
				.bind(
					candidate.slug,
					candidate.collection,
					candidate.title,
					candidate.date,
					candidate.type,
					candidate.summary,
					candidate.body,
					candidate.publishFlag ? 1 : 0,
					candidate.draftFlag ? 1 : 0,
					null,
					candidate.source,
					stamp,
					stamp,
				)
				.run();
			// 标签：先删后插（与 M0 迁移脚本同向，删掉已从 md 去掉的标签）。
			await deps.db
				.prepare('DELETE FROM article_tags WHERE article_id = ?')
				.bind(candidate.slug)
				.run();
			for (const tag of candidate.tags) {
				await deps.db
					.prepare('INSERT OR REPLACE INTO article_tags (article_id, tag) VALUES (?, ?)')
					.bind(candidate.slug, tag)
					.run();
			}
			// 状态迁移由 queue.transition 独占（含 LEGAL_TRANSITIONS 校验）。
			await deps.queue.transition(candidate.id, 'ready', 'published');
			published.push(candidate.id);
			await deps.audit.record({
				operation: 'publish',
				outcome: 'success',
				route: `/${candidate.collection}/${candidate.slug}/`,
				errorCode: null,
				count: 1,
			});
		} catch {
			const error = apiError('E_STATE', '落库失败，详情见服务端审计日志（已脱敏）。');
			failed.push({ id: candidate.id, error });
			await deps.audit.record({
				operation: 'publish',
				outcome: 'failure',
				route: null,
				errorCode: error.code,
				count: 1,
			});
		}
	}

	return { published, failed };
}

/** 整批中止：把该批全部候选按同一错误码记 failed + 审计，零写入。 */
async function abortBatch(
	deps: PublishDeps,
	candidates: readonly { id: string }[],
	error: ApiError,
	failed: PublishFailure[],
): Promise<{ published: string[]; failed: PublishFailure[] }> {
	const denied = error.code === 'E_POLICY' || error.code === 'E_SCAN';
	for (const candidate of candidates) {
		failed.push({ id: candidate.id, error });
		await deps.audit.record({
			operation: 'publish',
			outcome: denied ? 'denied' : 'failure',
			route: null,
			errorCode: error.code,
			count: 1,
		});
	}
	return { published: [], failed };
}
