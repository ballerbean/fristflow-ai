// 登录视图（A04 交付物 2）：令牌输入 + 提交。
//
// 硬约束落点：
//   - 失败显示**脱敏**错误文案（服务端 message 已是脱敏文本），**不回显令牌**：
//     错误区只做 textContent 写入，输入框提交后立即清空，失败也不回填。
//   - 未登录访问受保护路由的跳转由路由守卫负责（router.ts），本视图不重复判定。
//   - 360px 可用：单列、全宽控件、输入框 font-size ≥ 16px 防 iOS 缩放。
//   - 键盘可达：label 与 input 用 for/id 绑定；错误区 role=alert 被读出；
//     提交中禁用按钮并改文案，避免重复提交。

import { el } from './dom';
import { login } from './auth-client';
import { isError, type ApiError } from './api-error';
import type { RouteContext } from './view';
import { navigate, QUEUE_ROUTE } from './router';

/** 令牌输入框 id（label 的 for 指向它）。 */
const TOKEN_INPUT_ID = 'admin-token-input';

/** 提交中按钮的禁用文案，也让屏幕阅读器知道在等。 */
const SUBMITTING_TEXT = '正在验证…';

/** 未知异常的兜底文案：脱敏，不带异常细节。 */
const UNKNOWN_ERROR_TEXT = '登录失败，请重试。';

export function renderLogin(root: HTMLElement, context: RouteContext): void {
	const next = context.next ?? QUEUE_ROUTE;

	// ---- 表单 ----
	const tokenInput = el(
		'input',
		{
			class: 'login-field__input',
			attrs: {
				id: TOKEN_INPUT_ID,
				type: 'password',
				name: 'token',
				autocomplete: 'off',
				spellcheck: 'false',
				autocapitalize: 'off',
				required: '',
				placeholder: '粘贴服务终端里打印的令牌',
			},
		},
		// input 是 void 元素，不能有子节点。
	);

	const errorText = el('p', { class: 'login-error__text' });
	const errorBox = el('div', { class: 'login-error', attrs: { role: 'alert', hidden: '' } }, [
		errorText,
	]);

	const submitButton = el('button', {
		class: 'login-submit',
		attrs: { type: 'submit' },
		text: '进入管理端',
	});

	const form = el('form', { class: 'login-form', attrs: { novalidate: '' } }, [
		el('div', { class: 'login-field' }, [
			el('label', {
				class: 'login-field__label',
				attrs: { for: TOKEN_INPUT_ID },
				text: '访问令牌',
			}),
			tokenInput,
		]),
		errorBox,
		submitButton,
	]);

	const card = el('section', { class: 'login-card' }, [
		el('h1', { class: 'login-card__title', text: 'admin 管理端' }),
		el('p', {
			class: 'login-card__lede',
			text: '输入本地服务启动时终端里打印的令牌。令牌只保存在当前标签页的会话存储中，关闭页面即失效。',
		}),
		form,
	]);

	root.replaceChildren(card);
	tokenInput.focus();

	function showError(message: string): void {
		errorText.textContent = message;
		errorBox.hidden = false;
	}

	function hideError(): void {
		errorBox.hidden = true;
		errorText.textContent = '';
	}

	function setSubmitting(submitting: boolean): void {
		submitButton.disabled = submitting;
		submitButton.textContent = submitting ? SUBMITTING_TEXT : '进入管理端';
		tokenInput.disabled = submitting;
	}

	async function onSubmit(event: SubmitEvent): Promise<void> {
		event.preventDefault();
		hideError();

		const token = tokenInput.value;
		// 提交即清空输入框：无论成功失败，令牌都不在 DOM 里过夜。
		tokenInput.value = '';
		setSubmitting(true);
		try {
			await login(token);
			navigate(next);
			// 导航后本视图即将被卸载；不再触碰 DOM，避免竞态写已移除节点。
		} catch (error: unknown) {
			setSubmitting(false);
			const apiError: ApiError = isError(error)
				? { code: 'E_UNKNOWN', message: UNKNOWN_ERROR_TEXT }
				: (error as ApiError);
			showError(apiError.message);
			tokenInput.focus();
		}
	}

	form.addEventListener('submit', (event) => {
		void onSubmit(event);
	});
}
