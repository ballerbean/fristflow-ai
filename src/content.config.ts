import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { z } from 'astro/zod';
import { CONTENT_TYPES } from './lib/content-types';
import { snapshotLoader } from './content/snapshot-loader';

// ③ 校验层：字段缺失或非法时构建失败（需求文档 9.3 节）。
// 主库 frontmatter 是 type/created/status/source，与站点模型不同源，
// 字段映射由同步脚本负责（见 src/content/README.md）。
const contentSchema = z.object({
	title: z.string(),
	date: z.coerce.date(),
	type: z.enum(CONTENT_TYPES),
	summary: z.string(),
	tags: z.array(z.string()).default([]),
	publish: z.boolean().default(true),
	draft: z.boolean().default(false),
	// 封面图：站点根相对路径（如 `/img/<slug>/cover.png`），由发布同步脚本写入
	// （E13 的 Python 侧负责收集图片并落盘）。可选以兼容不含图的旧文章。
	// 注意：本字段只存路径，不存数据 URI 或外链——og:image 与卡片缩略图都
	// 只允许引用本站资源（功能补充设计 F1 约束）。
	image: z.string().optional(),
});

// 内容来源开关（M2 回滚路径，docs/后端重构-D1架构-v2.md §6.5 M2 行）。
//   缺省 / snapshot —— 读 data/content-snapshot.json（D1 导出的构建快照）
//   glob            —— 读 src/content/<name>/*.md（M2 之前的形态）
// 切回 glob 前必须先恢复被 M2 删除的文章：
//   git checkout <M2 之前的提交> -- src/content/
// 只设环境变量而不恢复文件，glob loader 会 warn「base directory does not exist」
// 然后给出空站点——那不是回滚，是静默清空。
const useSnapshotLoader = (process.env.CONTENT_SOURCE ?? 'snapshot') !== 'glob';

/**
 * 按集合造 loader。snapshot 模式下四个集合同吃一份快照（条目按 collection 字段
 * 分流），故这里忽略 name；glob 模式下每个集合各读自己的目录。
 */
function loaderFor(name: 'notes' | 'work' | 'life' | 'resume') {
	return useSnapshotLoader
		? snapshotLoader()
		: glob({ pattern: '**/*.md', base: `./src/content/${name}` });
}

const notes = defineCollection({ loader: loaderFor('notes'), schema: contentSchema });

const work = defineCollection({ loader: loaderFor('work'), schema: contentSchema });

const life = defineCollection({ loader: loaderFor('life'), schema: contentSchema });

const resume = defineCollection({ loader: loaderFor('resume'), schema: contentSchema });

export const collections = { notes, work, life, resume };
