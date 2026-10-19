/**
 * 防线 Worker 的本地烟测脚本（M1b）——对运行中的 wrangler dev 打四个步骤。
 *
 * 用法：先起 `cd workers/defense && npx wrangler dev --port 8799 --local`，
 *       再 `node workers/defense/smoke.mjs [baseUrl]`。
 * 只读本地环回，不连真 Cloudflare；fixture 全合成数据（AGENTS.md 铁律 4）。
 */

const BASE = process.argv[2] ?? 'http://127.0.0.1:8799';

async function call(step, payload) {
	const started = Date.now();
	const res = await fetch(`${BASE}/${step}`, {
		method: 'POST',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify(payload),
	});
	const text = await res.text();
	let body;
	try {
		body = JSON.parse(text);
	} catch {
		body = text;
	}
	return { status: res.status, ms: Date.now() - started, body };
}

function show(title, result) {
	console.log(`\n=== ${title} ===`);
	console.log(`HTTP ${result.status}（${result.ms} ms）`);
	console.log(JSON.stringify(result.body, null, 2));
}

// 一张 1x1 的 PNG（合成字节，非真实图片）。
const PNG_1X1 =
	'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==';

const policyCases = [
	['私有目录默认拒绝', { source: '7_项目/合成案例.md', frontMatter: {} }],
	['SAP 知识目录拒绝', { source: '2_Wiki/概念/SAP知识/合成.md', frontMatter: {} }],
	['项目运维目录拒绝', { source: '2_Wiki/概念/项目运维/合成.md', frontMatter: {} }],
	['未知目录拒绝', { source: '某个未知目录/合成.md', frontMatter: {} }],
	['公开候选放行', { source: '10_Skill/合成笔记.md', frontMatter: {} }],
	['个人成长放行', { source: '2_Wiki/概念/个人成长/合成.md', frontMatter: {} }],
	['私有目录显式放行', { source: '7_项目/合成案例.md', frontMatter: { publish: true } }],
	['字符串 true 不放行', { source: '7_项目/合成案例.md', frontMatter: { publish: 'true' } }],
	['公开候选被否决', { source: '10_Skill/合成笔记.md', frontMatter: { publish: false } }],
	['越界：绝对路径', { source: '/etc/passwd', frontMatter: { publish: true } }],
	['越界：盘符', { source: 'C:\\Windows\\x.md', frontMatter: { publish: true } }],
	['越界：回溯', { source: '../外面.md', frontMatter: { publish: true } }],
];

for (const [title, payload] of policyCases) {
	show(`policy：${title}`, await call('policy', payload));
}

show(
	'scan：命中内网域名与私有 IP',
	await call('scan', { text: '访问 svc.internal 与 10.1.2.3 查看（合成样本）' }),
);
show('scan：干净文本', await call('scan', { text: '见 [[合成文章甲]]。' }));
show(
	'scan：中文命中与行号',
	await call('scan', { text: '第一行干净\n客户:AB-1234 与 项目2024001\nPRJABC123 结尾' }),
);
show(
	'convert：已放行目标',
	await call('convert', {
		text: '见 [[合成文章甲]] 与 ![[示意图.png]]。',
		routeMap: { 合成文章甲: '/notes/sample-a/' },
		imageMap: { '示意图.png': '/img/a/示意图.png' },
	}),
);
show('convert：未放行目标报错', await call('convert', { text: '见 [[未放行]]。', routeMap: {} }));
show('convert：缺 routeMap 报错', await call('convert', { text: 'x' }));
show('policy：缺 source 报错', await call('policy', { frontMatter: {} }));
show('未知步骤', await call('nope', {}));
show('images/strip：PNG', await call('images/strip', { name: '合成图.png', bytesBase64: PNG_1X1 }));
show('images/strip：缺 name', await call('images/strip', { bytesBase64: PNG_1X1 }));
show('GET 方法', {
	status: (await fetch(`${BASE}/policy`)).status,
	ms: 0,
	body: '（GET 应 405）',
});
