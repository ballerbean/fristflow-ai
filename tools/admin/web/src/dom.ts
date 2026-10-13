// 极简 DOM 构造辅助：只用标准 API，不引框架（admin 前端零新增 npm 依赖）。
//
// 为什么不用 innerHTML 拼字符串：视图里会出现服务端返回的文本，
// 字符串拼接等于把「不注入、不把未脱敏原文带上屏幕」的责任交给运气；
// 走 createElement + textContent 是浏览器侧的硬保证。

/** 创建元素时可设置的属性子集（只覆盖本前端用得到的项，避免 any）。 */
export interface ElProps {
	/** class 属性；class 是 JS 保留字，故单独开一个字段而不走 attrs。 */
	readonly class?: string;
	/** 文本内容，等价于 textContent（绝不做 HTML 解析）。 */
	readonly text?: string;
	/** 其余 HTML 属性，一律按字符串写入。 */
	readonly attrs?: Readonly<Record<string, string>>;
}

/** 子节点：字符串按文本节点处理，同样不做 HTML 解析。 */
export type ElChild = Node | string;

/** 创建元素；返回具体标签类型（如 'input' → HTMLInputElement）。 */
export function el<K extends keyof HTMLElementTagNameMap>(
	tag: K,
	props?: ElProps,
	children?: readonly ElChild[],
): HTMLElementTagNameMap[K] {
	const node = document.createElement(tag);
	if (props !== undefined) {
		if (props.class !== undefined) {
			node.className = props.class;
		}
		if (props.text !== undefined) {
			node.textContent = props.text;
		}
		if (props.attrs !== undefined) {
			for (const [name, value] of Object.entries(props.attrs)) {
				node.setAttribute(name, value);
			}
		}
	}
	if (children !== undefined) {
		for (const child of children) {
			node.append(typeof child === 'string' ? document.createTextNode(child) : child);
		}
	}
	return node;
}
