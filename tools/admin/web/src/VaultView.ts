// 知识库导入视图（B2）：候选列表 + 勾选 + 填 slug + 入队。
//
// 布局：单列。顶部一跳去上传队列的返回链接；候选表格（每行：勾选框、
// 标题/来源/日期、slug 输入框）；底部「入队」按钮；结果区（受理数 +
// 被拒清单——只显示脱敏错误码）。
//
// 硬约束落点：
//   1. **只做投影**：候选数据来自 createVaultClient().fetchCandidates()，
//      入队结果来自 importItems() 的响应。本视图不缓存候选副本、不做乐观
//      更新——勾选态是纯 UI 状态（提交前有效），提交后只信响应。
//   2. **失败只显示脱敏信息**：操作失败显示脱敏 ApiError（code + 服务端
//      脱敏文案，api-error 契约）；被拒清单只显示错误码（queue-view-model
//      同口径）——不放行判定原因里的路径细节。
//      放行判定原因（reason）是 policy 的结构化文案、且候选能出现在列表里
//      就已过判定，故标题旁展示 reason 是安全的元数据。
//   3. **未配置时明说**：501（ADMIN_VAULT_ROOT 未设置）显示固定文案，
//      不猜路径、不给空表格——空表格会被误读成「库里没有可发的内容」。
//   4. **360px / 键盘可达**：控件全宽，label 绑定 input，slug 输入框有
//      可见 label 与 placeholder 示例。
//
// 生命周期：本视图不轮询（候选列表不是高频变数据；入队后的进度去队列页看，
// 那里有 1s 轮询）。卸载由路由 replaceChildren 保证，无定时器需清理。

import { el } from './dom.ts';
import { isError, type ApiError } from './api-error.ts';
import { QUEUE_ROUTE } from './router.ts';
import type { RouteContext } from './view.ts';
import { createVaultClient, type VaultImportItem } from './vault-client.ts';
import { mountThemeToggle } from './theme.ts';
import type { VaultCandidate, VaultImportRejection } from '../../shared/types.ts';

/** 空候选列表的提示。 */
const EMPTY_TEXT = '知识库里没有可公开的候选（放行判定由 scripts/publish/policy.py 决定）。';

/** slug 输入框的占位示例（协议 SLUG_PATTERN：小写字母/数字/连字符）。 */
const SLUG_PLACEHOLDER = 'slug（小写字母/数字/连字符）';

/** 入队按钮的 pending 文案。 */
const IMPORTING_TEXT = '入队中…';

/** 兜底失败文案（脱敏）：只描述现象。 */
const UNKNOWN_ERROR_TEXT = '操作失败，请重试。';

/** 一行候选的勾选 + slug 编辑态（纯 UI 状态，提交前有效）。 */
interface RowState {
	readonly candidate: VaultCandidate;
	checked: boolean;
	slug: string;
}

export function renderVault(root: HTMLElement, _context: RouteContext): void {
	const client = createVaultClient();

	const backLink = el('a', {
		class: 'vault-back',
		attrs: { href: `#${QUEUE_ROUTE}` },
		text: '← 上传队列',
	});
	const heading = el('h2', { class: 'section-heading', text: '从知识库导入' });
	const hint = el('p', {
		class: 'vault-hint',
		text: '勾选要发布的笔记并填写 slug（同时决定文件名与路由）。入队后在上传队列查看进度，发布前仍会再跑一次放行判定与敏感扫描。',
	});
	const listBox = el('div', { class: 'vault-list' });
	const statusBox = el('p', {
		class: 'vault-status',
		attrs: { role: 'status' },
		text: '候选加载中…',
	});
	const resultBox = el('div', { class: 'vault-result' });
	const importButton = el('button', {
		class: 'admin-button',
		attrs: { type: 'button' },
		text: '入队所选',
	});
	importButton.disabled = true;

	const rows: RowState[] = [];

	/** 重新计算「入队」按钮的可用性：至少一行勾选且 slug 非空。 */
	function refreshButton(): void {
		const ready = rows.some((row) => row.checked && row.slug.trim().length > 0);
		importButton.disabled = !ready;
	}

	function renderRows(candidates: readonly VaultCandidate[]): void {
		listBox.replaceChildren();
		rows.length = 0;
		if (candidates.length === 0) {
			statusBox.textContent = EMPTY_TEXT;
			return;
		}
		statusBox.textContent = `共 ${candidates.length} 篇候选（只含放行判定的元数据）。`;
		for (const candidate of candidates) {
			const state: RowState = { candidate, checked: false, slug: suggestSlug(candidate) };
			rows.push(state);

			const checkbox = el('input', { attrs: { type: 'checkbox' } });
			checkbox.addEventListener('change', () => {
				state.checked = checkbox.checked;
				refreshButton();
			});

			const slugInput = el('input', {
				class: 'vault-slug-input',
				attrs: {
					type: 'text',
					placeholder: SLUG_PLACEHOLDER,
					'aria-label': `「${candidate.title}」的 slug`,
				},
			});
			slugInput.value = state.slug;
			slugInput.addEventListener('input', () => {
				state.slug = slugInput.value;
				refreshButton();
			});

			const titleCell = el('div', { class: 'vault-row-main' }, [
				el('span', { class: 'vault-row-title', text: candidate.title }),
				el('span', { class: 'vault-row-source', text: candidate.source }),
				candidate.date.length > 0
					? el('span', { class: 'vault-row-date', text: candidate.date })
					: el('span'),
			]);

			listBox.append(
				el('div', { class: 'vault-row' }, [
					el('label', { class: 'vault-row-check' }, [checkbox]),
					titleCell,
					slugInput,
				]),
			);
		}
		refreshButton();
	}

	/** 由标题建议一个初始 slug（用户可改；服务端会按协议校验）。 */
	function suggestSlug(candidate: VaultCandidate): string {
		// 中文标题无法直接进 [a-z0-9-] 白名单，故用来源文件名主干转写：
		// 取文件名 → 小写 → 非白名单字符折叠为连字符。用户几乎总要手改，
		// 这里只是给一个「提交按钮可用」的起点。
		const stem = candidate.source.split('/').pop() ?? candidate.source;
		const withoutExt = stem.replace(/\.[^./]+$/, '');
		const ascii = withoutExt
			.toLowerCase()
			.replace(/[^a-z0-9]+/g, '-')
			.replace(/^-+|-+$/g, '');
		return ascii.length > 0 ? ascii : 'note';
	}

	function showError(error: ApiError): void {
		// message 是服务端脱敏文案（api-error 契约：可直接上屏）；
		// 被拒清单那侧仍只显示错误码（与 queue-view-model 的行渲染同口径）。
		resultBox.replaceChildren(
			el('p', { class: 'vault-result-error', attrs: { role: 'alert' } }, [
				el('strong', { text: `${error.code} ` }),
				el('span', { text: error.message }),
			]),
		);
	}

	importButton.addEventListener('click', () => {
		const items: VaultImportItem[] = rows
			.filter((row) => row.checked && row.slug.trim().length > 0)
			.map((row) => ({ source: row.candidate.source, slug: row.slug.trim() }));
		if (items.length === 0) {
			return;
		}
		importButton.disabled = true;
		importButton.textContent = IMPORTING_TEXT;
		resultBox.replaceChildren();
		void (async () => {
			try {
				const result = await client.importItems(items);
				renderImportResult(result.acceptedCount, result.rejected);
			} catch (error: unknown) {
				// 与 QueueView 同口径：client 抛的是脱敏 ApiError（纯对象）；
				// 真 Error 实例（编程错误）才回落兜底文案。
				showError(
					isError(error) ? { code: 'E_UNKNOWN', message: UNKNOWN_ERROR_TEXT } : (error as ApiError),
				);
			} finally {
				importButton.textContent = '入队所选';
				refreshButton();
			}
		})();
	});

	function renderImportResult(
		acceptedCount: number,
		rejected: readonly VaultImportRejection[],
	): void {
		const children = [
			el('p', { class: 'vault-result-ok', attrs: { role: 'status' } }, [
				el('strong', { text: `已入队 ${acceptedCount} 篇。` }),
				el('span', { text: '进度与发布在上传队列查看：' }),
				el('a', { attrs: { href: `#${QUEUE_ROUTE}` }, text: '前往上传队列' }),
			]),
		];
		if (rejected.length > 0) {
			// 只显示脱敏错误码（不显示 message）；同一篇多个原因逐行列出。
			const list = rejected.map((item) =>
				el('li', { text: `${item.source}（${item.error.code}）` }),
			);
			children.push(
				el('div', { class: 'vault-result-rejected' }, [
					el('p', { text: `被拒 ${rejected.length} 篇（只显示错误码）：` }),
					el('ul', {}, list),
				]),
			);
		}
		resultBox.replaceChildren(...children);
	}

	const view = el('section', { class: 'vault-view' }, [
		backLink,
		heading,
		hint,
		statusBox,
		listBox,
		importButton,
		resultBox,
	]);

	// R1：主题切换入口（页面头部右侧）。本页没有 <header> 元素，「头部」就是
	// section 顶部那一块（返回链接 + 标题 + 说明），按钮插在最前即右上方。
	mountThemeToggle(view);

	root.replaceChildren(view);

	void (async () => {
		try {
			const candidates = await client.fetchCandidates();
			renderRows(candidates);
		} catch (error: unknown) {
			statusBox.textContent = '';
			showError(
				isError(error) ? { code: 'E_UNKNOWN', message: UNKNOWN_ERROR_TEXT } : (error as ApiError),
			);
		}
	})();
}
