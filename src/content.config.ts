import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { z } from 'astro/zod';
import { CONTENT_TYPES } from './lib/content-types';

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
});

const notes = defineCollection({
	loader: glob({ pattern: '**/*.md', base: './src/content/notes' }),
	schema: contentSchema,
});

const work = defineCollection({
	loader: glob({ pattern: '**/*.md', base: './src/content/work' }),
	schema: contentSchema,
});

const life = defineCollection({
	loader: glob({ pattern: '**/*.md', base: './src/content/life' }),
	schema: contentSchema,
});

const resume = defineCollection({
	loader: glob({ pattern: '**/*.md', base: './src/content/resume' }),
	schema: contentSchema,
});

export const collections = { notes, work, life, resume };
