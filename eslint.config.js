// ESLint flat config —— 全站静态检查（设计文档 12 节：lint 为 PR 必需检查）。
//
// 规则取向：只开「能挡真错」的规则，不追求数量。
//   - 类型与变量卫生：禁 any（TS strict 的 lint 侧补充）、禁未使用变量/导入。
//   - 不启用类型感知（type-aware）规则：tsc 的 strict 已覆盖类型正确性，
//     类型感知 lint 需要为每个文件解析 tsconfig project，构建期开销大、收益重叠。
// 格式问题一律交给 Prettier，不在 ESLint 里重复报（见 docs/代码规范.md）。

import { defineConfig, globalIgnores } from 'eslint/config';
import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import astro from 'eslint-plugin-astro';
import globals from 'globals';

export default defineConfig(
	// 构建产物与依赖不检查；.astro/ 为 Astro 生成的类型目录。
	// .wrangler/ 为 wrangler dev/deploy 生成的捆绑产物（与 dist/ 同类，gitignore 已覆盖）。
	globalIgnores([
		'dist/**',
		'node_modules/**',
		'.astro/**',
		'.output/**',
		'data/**',
		'staging/**',
		'.staging/**',
		'dist-staging/**',
		'.wrangler/**',
		'**/.wrangler/**',
	]),

	// 基线：JS 推荐规则 + 本仓库的通用约束。
	js.configs.recommended,
	{
		rules: {
			// 未使用变量一律报错，但允许「有意忽略」的两种惯用法：
			//   _ 前缀参数（如接口要求签名一致却用不到的形参）
			//   剩余元素中的忽略位（解构时跳过不用的成员）
			'no-unused-vars': [
				'error',
				{ argsIgnorePattern: '^_', varsIgnorePattern: '^_', ignoreRestSiblings: true },
			],
		},
	},

	// TypeScript 文件：推荐规则（含 no-explicit-any / no-unused-vars）。
	tseslint.configs.recommended,
	{
		files: ['**/*.ts'],
		languageOptions: {
			globals: globals.node,
		},
		rules: {
			// 与上面 JS 版保持同一套「有意忽略」约定，避免 TS/JS 两套行为不一致。
			'@typescript-eslint/no-unused-vars': [
				'error',
				{ argsIgnorePattern: '^_', varsIgnorePattern: '^_', ignoreRestSiblings: true },
			],
			// 禁止 any：TS strict 下 any 会静默绕过类型检查（AGENTS.md 代码规范）。
			'@typescript-eslint/no-explicit-any': 'error',
		},
	},

	// Astro 组件：官方 flat 推荐集，已含 astro-eslint-parser 与 .astro 内嵌脚本的处理。
	astro.configs['flat/recommended'],

	// 仓库根的构建/工具脚本（Node 环境，ESM）。
	{
		files: ['*.mjs', '*.cjs'],
		languageOptions: {
			globals: globals.node,
		},
	},

	// 构建期脚本（scripts/**\/*.mjs，如 content:sync 的 Python 启动器）：
	// 同样在 Node 里跑，globals.node。根 glob 只覆盖仓库根的 *.mjs，
	// 不加这份会让 process/console 变成 no-undef。
	{
		files: ['scripts/**/*.mjs', 'scripts/**/*.cjs'],
		languageOptions: {
			globals: globals.node,
		},
	},

	// admin 本地工具的 Node 脚本（tools/admin/**\/*.mjs）。
	// 与根 .mjs 规则同源，只是路径匹配不到根 glob（根规则只覆盖仓库根的
	// *.mjs/*.cjs）。tools/admin 下的脚本同样在 Node 里跑：globals.node。
	// verify-guard.mjs 里的 DOM 桩会用到浏览器全局名（sessionStorage、
	// setTimeout、URL…），这些名字是**赋值给 globalThis** 的，不是引用，
	// 因此再叠一份 globals.browser，让 no-undef 认识它们。
	{
		files: ['tools/admin/**/*.mjs', 'tools/admin/**/*.cjs'],
		languageOptions: {
			globals: { ...globals.node, ...globals.browser },
		},
	},

	// Cloudflare Workers 的构建/冒烟脚本（workers/**\/*.mjs）：在 Node 里跑
	// （sync_sources.mjs 的 [build] 步骤、smoke.mjs 的本机烟测），globals.node。
	{
		files: ['workers/**/*.mjs', 'workers/**/*.cjs'],
		languageOptions: {
			globals: globals.node,
		},
	},
);
