// 上传队列视图（A10 交付物 1）：拖拽区 + 队列列表 + 进度反馈 + 取消/重试。
//
// 布局：单列。拖拽区在上，队列摘要一行，队列列表在下（每项一张卡）。
// 360px 下全部控件全宽，不横向滚动。
//
// 分层（本文件只做「外壳」，判定逻辑全在纯函数层）：
//   - queue-view-model.ts：UploadTask → 展示行（含失败脱敏文案、按钮置灰）
//   - progress-view.ts   ：阶段 + 百分比 → 分段进度（含百分比文字）
//   - queue-client.ts    ：HTTP 通信（快照轮询、上传、取消、重试）
// 本文件只负责把这三者接到 DOM 上，因此它自身没有可单测的业务判定——
// 那些都在 node:test 里覆盖。这里的正确性由 E2E（真实浏览器）验证。
//
// 硬约束落点：
//   1. **前端只做投影**：本视图不持有队列副本。唯一的渲染数据来源是
//      `renderRows(state)` 收到的服务端快照；用户操作只发请求，然后等下一次
//      快照刷新。没有任何 optimistic update——本地先改再等服务端确认，
//      一旦请求失败，用户看到的就与真实队列不符。
//   2. **失败项只显示脱敏原因**：文案来自 queue-view-model 的白名单映射表
//      （只读 code/category），**绝不渲染服务端的 ApiError.message**。
//   3. **按钮按状态机置灰**：置灰判定同样来自 queue-view-model（转发
//      shared 的 canCancel/canRetry），本文件不自己判状态。
//   4. **360px / 键盘可达 / focus 可见 / prefers-reduced-motion**：
//      控件全宽、label 与 input 绑定、错误区 role=alert、进度条动画由
//      admin.css 的 reduce 分支归零（进度百分比另有文字，不只靠条宽）。
//   5. **拖拽区的可达替代**：drop zone 里有一个真实 <input type=file>，
//      用 label 绑定它——鼠标拖拽与键盘/读屏用户都能选文件（后者 Tab 到
//      输入框回车即弹出选择框）。
//
// 生命周期：视图被渲染时开始轮询，被卸载时停止。判定「卸载」的方式是
// 路由下一次 render 会 replaceChildren 掉整棵视图树，因此用 `root`
// 是否仍在文档里来判断——比监听 hashchange 更可靠（同路由内重复导航
// 不触发 hashchange，而 DOM 断开一定会发生）。

import { el } from './dom.ts';
import { isError, type ApiError } from './api-error.ts';
import { logout } from './auth-client.ts';
import { navigate, LOGIN_ROUTE } from './router.ts';
import type { RouteContext } from './view.ts';
import { createQueueClient, QUEUE_POLL_INTERVAL_MS, type QueueClient } from './queue-client.ts';
import {
	toQueueRow,
	toQueueSummary,
	type QueueRow,
	type QueueStateLike,
} from './queue-view-model.ts';
import { toProgressViewFromTask, type ProgressSegment } from './progress-view.ts';
import { UPLOAD_MAX_FILES } from '../../shared/protocol.ts';

/** 拖拽区 input 的 id（label 的 for 指向它）。 */
const FILE_INPUT_ID = 'queue-file-input';

/** 单次上传文件数上限（协议常量，前端预校验避免整包被拒）。 */
const MAX_FILES = UPLOAD_MAX_FILES;

/** 失败段的补充说明（脱敏原因的展示口径）。 */
const FAILED_HINT = '失败原因只显示错误码与分类；可点「重试」重新入队。';

/** 空队列的提示文案。 */
const EMPTY_TEXT = '队列为空。把文件拖到上方区域，或点击选择文件。';

/** 尚未成功同步过快照时的提示（区别于「真的空」——读不到不是空）。 */
const UNSYNCED_TEXT = '尚未连接到管理服务，队列状态未知。';

/** 未知异常的兜底文案：脱敏，不带异常细节。 */
const UNKNOWN_ERROR_TEXT = '操作失败，请重试。';

export function renderQueue(root: HTMLElement, _context: RouteContext): void {
	void _context;

	// ---- 客户端与轮询 ----
	const client: QueueClient = createQueueClient({
		pollIntervalMs: QUEUE_POLL_INTERVAL_MS,
		onReauth: () => {
			// 令牌失效/CSRF 缺失：登出并回登录页。重新走一次登录握手才会
			// 下发新 CSRF token（见 auth-client 的登录流程）。
			logout();
			navigate(LOGIN_ROUTE);
		},
	});

	// ---- 视图结构 ----
	const errorText = el('p', { class: 'queue-error__text' });
	const errorBox = el('div', { class: 'queue-error', attrs: { role: 'alert', hidden: '' } }, [
		errorText,
	]);

	const summaryText = el('p', { class: 'queue-summary__text', text: '读取中…' });
	const summaryBox = el('div', { class: 'queue-summary' }, [summaryText]);

	const fileInput = el('input', {
		class: 'queue-drop__input',
		attrs: {
			id: FILE_INPUT_ID,
			type: 'file',
			multiple: '',
			accept: '.png,.jpg,.jpeg,.webp,.pdf,.md',
			// 视觉上隐藏但保留可聚焦：键盘用户 Tab 到它、回车即弹出选择框。
			hidden: '',
		},
	});

	const dropZone = el('div', { class: 'queue-drop' }, [
		el('label', {
			class: 'queue-drop__label',
			attrs: { for: FILE_INPUT_ID },
			text: '把文件拖到这里，或点击选择文件',
		}),
		el('p', {
			class: 'queue-drop__hint',
			// 「单次最多 5 个文件。」用不换行空格粘住：360px 下这句话会被拆成
			// 「单次最多 / 5 个文件。」两行，读起来像两句话。数字与量词本来
			// 就是一个单位，拆行比换行位置难看得多。
			text: '支持 png / jpg / webp / pdf / md；单次最多\u00a05\u00a0个文件。',
		}),
		fileInput,
	]);

	const rowsBox = el('ul', { class: 'queue-list', attrs: { 'aria-label': '上传队列' } });
	const emptyText = el('span', { class: 'queue-empty__text', text: EMPTY_TEXT });
	const emptyBox = el('p', { class: 'queue-empty' }, [emptyText]);

	const logoutButton = el('button', {
		class: 'admin-button',
		attrs: { type: 'button' },
		text: '退出登录',
	});
	logoutButton.addEventListener('click', () => {
		stopPolling();
		logout();
		navigate(LOGIN_ROUTE);
	});

	root.replaceChildren(
		el('div', { class: 'queue' }, [
			el('header', { class: 'queue-header' }, [
				el('h1', { class: 'queue-header__title', text: '上传队列' }),
				el('p', {
					class: 'queue-header__lede',
					text: '文件先进入本地临时区，经校验、敏感扫描与转换后才可发布。服务端是队列的唯一真相源，本页只展示快照。',
				}),
			]),
			dropZone,
			errorBox,
			summaryBox,
			emptyBox,
			rowsBox,
			logoutButton,
		]),
	);

	// ---- 轮询生命周期 ----
	let stopPolling: () => void = () => undefined;
	let disposed = false;
	/** 是否至少成功同步过一次快照（区分「真的空」与「读不到」）。 */
	let hasSynced = false;

	stopPolling = client.startPolling(
		(state) => {
			if (disposed) return;
			// 拿到快照即进入「已同步」状态：之前的连接错误与「读取中」都该让位。
			hasSynced = true;
			renderRows(state);
		},
		(error) => {
			if (disposed) return;
			showError(error.message);
			// 还没成功同步过：列表与摘要不能显示成「队列为空」——那是把
			// 「读不到」伪装成「真的空」，用户会以为上传成功了。
			if (!hasSynced) {
				summaryText.textContent = UNSYNCED_TEXT;
				emptyBox.hidden = false;
				emptyText.textContent = UNSYNCED_TEXT;
				rowsBox.replaceChildren();
			}
		},
	);

	// 视图被卸载（路由切走）时停轮询：否则定时器会继续打服务端。
	const stopWatcher = startUnmountWatcher(root, () => {
		disposed = true;
		stopPolling();
		stopWatcher();
	});

	// ========================================================================
	// 渲染
	// ========================================================================

	/** 用一份服务端快照重绘列表与摘要（本视图唯一的渲染数据来源）。 */
	function renderRows(state: QueueStateLike): void {
		hideError();
		const rows = state.items.map(toQueueRow);
		summaryText.textContent = toQueueSummary(state).text;

		if (rows.length === 0) {
			// 真的空（已同步过）才说「队列为空」
			emptyText.textContent = EMPTY_TEXT;
			emptyBox.hidden = false;
			rowsBox.replaceChildren();
			return;
		}
		emptyBox.hidden = true;
		rowsBox.replaceChildren(...rows.map((row) => renderRow(row)));
	}

	/** 一行队列项（分段进度 + 脱敏失败原因 + 取消/重试按钮）。 */
	function renderRow(row: QueueRow): HTMLElement {
		const progress = toProgressViewFromTask(row);

		const stageText = el('span', {
			class: 'queue-item__stage',
			attrs: { 'data-stage': row.stage },
			text: row.stageLabel,
		});
		const percentText = el('span', {
			class: 'queue-item__percent',
			// 百分比以文字给出：不只靠条宽传达（色盲/读屏用户依赖它）。
			text: progress.percentText,
		});

		const metaText = el('p', {
			class: 'queue-item__meta',
			text: `${row.originalName} · ${row.extension} · ${row.sizeText}`,
		});

		const segmentsBox = el('div', {
			class: 'queue-item__segments',
			// 进度条对读屏是纯装饰：状态已由 stageText/percentText 文字给出，
			// 标 aria-hidden 避免把六段结构念一遍（只在有信息增量时才加 ARIA）。
			attrs: { 'aria-hidden': 'true' },
		});
		for (const segment of progress.segments) {
			segmentsBox.append(renderSegment(segment));
		}

		// ---- 失败原因：只显示脱敏文案（code + category），绝不显示 message ----
		const failureBox = el('div', { class: 'queue-item__failure', attrs: { hidden: '' } });
		if (row.failure !== null) {
			failureBox.hidden = false;
			failureBox.append(
				el('p', {
					class: 'queue-item__failure-code',
					text: `${row.failure.code} · ${row.failure.category}`,
				}),
				el('p', { class: 'queue-item__failure-text', text: row.failure.text }),
				el('p', { class: 'queue-item__failure-hint', text: FAILED_HINT }),
			);
		}

		const cancelButton = el('button', {
			class: 'queue-item__action',
			attrs: { type: 'button', 'data-action': 'cancel' },
			text: '取消',
		});
		cancelButton.disabled = !row.actions.cancel;
		cancelButton.addEventListener('click', () => {
			void onCancel(row.id, cancelButton);
		});

		const retryButton = el('button', {
			class: 'queue-item__action',
			attrs: { type: 'button', 'data-action': 'retry' },
			text: '重试',
		});
		retryButton.disabled = !row.actions.retry;
		retryButton.addEventListener('click', () => {
			void onRetry(row.id, retryButton);
		});

		const attemptsText =
			row.attempts > 0
				? el('p', { class: 'queue-item__attempts', text: `已重试 ${row.attempts} 次` })
				: null;

		return el(
			'li',
			{ class: 'queue-item', attrs: { 'data-id': row.id, 'data-stage': row.stage } },
			[
				el('div', { class: 'queue-item__head' }, [stageText, percentText]),
				metaText,
				segmentsBox,
				...(failureBox.hidden ? [] : [failureBox]),
				...(attemptsText !== null ? [attemptsText] : []),
				el('div', { class: 'queue-item__actions' }, [cancelButton, retryButton]),
			],
		);
	}

	/** 一个进度段。填充比例由 progress-view.ts 从总体百分比推导。 */
	function renderSegment(segment: ProgressSegment): HTMLElement {
		const fill = el('div', { class: 'queue-segment__fill' });
		// width 用百分比字符串：与 percentText 同源，不会出现文字与条不一致。
		fill.style.width = `${Math.round(segment.fill * 100)}%`;
		const bar = el('div', { class: 'queue-segment__bar' }, [fill]);
		return el('div', { class: 'queue-segment', attrs: { 'data-state': segment.state } }, [
			bar,
			el('span', { class: 'queue-segment__label', text: segment.label }),
		]);
	}

	// ========================================================================
	// 操作（只发请求；状态以下一次快照为准，不做乐观更新）
	// ========================================================================

	async function onCancel(id: string, button: HTMLButtonElement): Promise<void> {
		await runAction(button, '取消中…', async () => {
			await client.cancel(id);
			// 不本地改状态：等下一次轮询拿到没有这一项的快照。
		});
	}

	async function onRetry(id: string, button: HTMLButtonElement): Promise<void> {
		await runAction(button, '重试中…', async () => {
			await client.retry(id);
			// 同上：重试的结果（回 pending）由下一次快照体现。
		});
	}

	/**
	 * 跑一个写操作，期间禁用按钮防重复点击。
	 *
	 * 失败时显示脱敏原因（ApiError.message 由 toApiError 归一，本地/服务端
	 * 两类来源都是脱敏文案）。成功后**不手动刷新**——轮询马上会拉到新快照，
	 * 手动再拉一次只是多一次往返。
	 */
	async function runAction(
		button: HTMLButtonElement,
		pendingText: string,
		action: () => Promise<void>,
	): Promise<void> {
		const original = button.textContent ?? '';
		button.disabled = true;
		button.textContent = pendingText;
		try {
			await action();
			hideError();
		} catch (error: unknown) {
			const apiError: ApiError = isError(error)
				? { code: 'E_UNKNOWN', message: UNKNOWN_ERROR_TEXT }
				: (error as ApiError);
			showError(apiError.message);
		} finally {
			button.disabled = false;
			button.textContent = original;
		}
	}

	function showError(message: string): void {
		errorText.textContent = message;
		errorBox.hidden = false;
	}

	function hideError(): void {
		errorBox.hidden = true;
		errorText.textContent = '';
	}

	// ========================================================================
	// 拖拽与文件选择
	// ========================================================================

	// 整块 drop zone 接收拖入的文件。dragenter/leave 用计数而不是布尔标志：
	// 拖拽过程中指针在子元素间移动会反复触发 enter/leave，布尔标志会提前熄灭。
	let dragDepth = 0;

	// 阻止 root 上的默认拖拽行为：否则浏览器会直接打开被拖进来的文件。
	root.addEventListener('dragover', (event) => event.preventDefault());
	root.addEventListener('drop', (event) => event.preventDefault());

	dropZone.addEventListener('dragenter', () => {
		dragDepth += 1;
		dropZone.classList.add('is-dragging');
	});
	dropZone.addEventListener('dragover', (event) => {
		event.preventDefault();
	});
	dropZone.addEventListener('dragleave', () => {
		dragDepth = Math.max(0, dragDepth - 1);
		if (dragDepth === 0) {
			dropZone.classList.remove('is-dragging');
		}
	});
	dropZone.addEventListener('drop', (event) => {
		event.preventDefault();
		dragDepth = 0;
		dropZone.classList.remove('is-dragging');
		void upload([...(event.dataTransfer?.files ?? [])]);
	});

	fileInput.addEventListener('change', () => {
		void upload([...(fileInput.files ?? [])]);
		// 清空 value：否则连续两次选同一个文件不会触发 change。
		fileInput.value = '';
	});

	/**
	 * 上传一批文件。
	 *
	 * 前端预校验只做「单次 ≤5 个」这一条（协议级限制）：其它校验（扩展名、
	 * 大小、魔数）全在服务端四道闸，前端不复制一份——复制的两份必然漂移，
	 * 而漂移的那份会让用户以为某类文件能过。预校验只为了让用户少撞一次
	 * 整包拒绝，不是为了替代服务端。
	 */
	async function upload(files: readonly File[]): Promise<void> {
		if (files.length === 0) {
			return;
		}
		if (files.length > MAX_FILES) {
			showError(`单次最多上传 ${MAX_FILES} 个文件，请分批重试。`);
			return;
		}
		hideError();
		fileInput.disabled = true;
		dropZone.classList.add('is-uploading');
		try {
			const result = await client.uploadFiles(files);
			// 被拒文件逐条给出脱敏原因（UploadRejection.error 的 message 已是
			// 服务端固定文案；这里不展开 code/category 表，只原文呈现）。
			if (result.rejected.length > 0) {
				showError(result.rejected.map((r) => r.error.message).join('；'));
			}
			// 受理项不本地插入：等下一次快照（D3：不维护第二份队列状态）。
		} catch (error: unknown) {
			const apiError: ApiError = isError(error)
				? { code: 'E_UNKNOWN', message: UNKNOWN_ERROR_TEXT }
				: (error as ApiError);
			showError(apiError.message);
		} finally {
			fileInput.disabled = false;
			dropZone.classList.remove('is-uploading');
		}
	}
}

/**
 * 监视 root 是否被移出文档（视图卸载）。
 *
 * 为什么不用 hashchange：同路由内重复导航、或路由表变化都不触发它；
 * 而 `root.isConnected` 是 DOM 事实，只要路由 render() 调了
 * replaceChildren，旧视图树就整体断开。用 MutationObserver 不可行——
 * replaceChildren 只会通知父节点，不会通知被替换掉的子树。
 */
function startUnmountWatcher(root: HTMLElement, onUnmount: () => void): () => void {
	const timer = setInterval(() => {
		if (!root.isConnected) {
			clearInterval(timer);
			onUnmount();
		}
	}, 500);
	return () => clearInterval(timer);
}
