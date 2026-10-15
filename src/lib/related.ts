// 相关文章推荐（F11 纯函数，供三个详情页底部复用）。
//
// 设计取向：
//   - **纯函数**：不 import `astro:content`，页面层把「已过滤的公开条目」传进来。
//     这样既能被 node --test 直接单测（构建期模块在测试运行器里加载不了），
//     也让 getStaticPaths 阶段一次算完、无运行时开销。
//   - **宁缺毋滥**：共享 0 个 tag 的条目不推荐。硬凑三条「相关」比只有一条
//     真相关的信息量更低，也更容易让读者觉得推荐是噪声。
//   - **不改入参**：调用方传进来的常是 getPublicEntries 的结果，排序会写回
//     同一数组引用，因此内部一律拷贝后再排。
//
// 隐私：只处理调用方已过滤的公开条目；本函数不做（也不该做）公开判定，
// 判定唯一真相源是 src/lib/content-query.ts 的 isPublic（AGENTS.md 安全铁律）。

/** 相关度计算要求的最小条目形状。CollectionEntry 满足该约束。 */
interface RelatedCandidate {
	id: string;
	data: { tags: string[]; date: Date };
}

/**
 * 取与 `current` 共享 tag 最多的前 `limit` 条同集合条目。
 *
 * 排序规则：共享 tag 数降序 → 同分按 date 降序（新的在前）。
 * 共享 0 个 tag 的条目不进入结果（宁缺）。
 *
 * @param entries 候选池（通常已按 date 倒序；本函数不依赖该顺序）
 * @param current 当前条目，结果中排除它自身
 * @param limit   最多返回几条，缺省 3
 * @returns 新数组；入参数组与元素均不被修改
 */
export function relatedEntries<T extends RelatedCandidate>(
	entries: T[],
	current: T,
	limit = 3,
): T[] {
	// 当前条目的 tag 集合。用 Set 把「共享数」计算从 O(n·m) 的数组 includes
	// 降到 O(n·m) 的 Set has——条目与 tag 数都不大，但语义上更直白：
	// 「候选的每个 tag 是否也挂在当前条目上」。
	const currentTags = new Set(current.data.tags);

	// 先拷贝再过滤排序，绝不写回入参（单测「不改动入参」锁定该行为）。
	const candidates = entries
		.filter((entry) => entry.id !== current.id)
		.map((entry) => {
			// 共享 tag 数：候选中那些也出现在 currentTags 里的 tag 数量。
			// 不去重——frontmatter 若重复写同一 tag，重复即重复计数，与
			// 「读者看到的标签个数」一致，不做静默纠正。
			const shared = entry.data.tags.reduce(
				(count, tag) => (currentTags.has(tag) ? count + 1 : count),
				0,
			);
			return { entry, shared };
		})
		// 共享 0 个的直接淘汰：与其排到末尾再被 limit 截掉，不如在此收口，
		// 让「候选不足 limit 时返回全部候选」的语义只覆盖真相关条目。
		.filter((candidate) => candidate.shared > 0)
		.sort((a, b) => {
			if (b.shared !== a.shared) return b.shared - a.shared;
			// 同分：日期新的在前。getTime 后相减即降序。
			return b.entry.data.date.getTime() - a.entry.data.date.getTime();
		});

	return candidates.slice(0, Math.max(0, limit)).map((candidate) => candidate.entry);
}
