/**
 * admin 上传接收与临时区治理测试（A05）
 *
 * 覆盖四类：
 *   1. 文件名净化——`..`、盘符、控制字符、超长、空名、路径分隔符等全部拒绝，
 *      含真实路径穿越攻击样本（`../../etc/passwd`、`..\..\..\win\system32\cmd.exe` 等）。
 *   2. multipart 解析——正常解析、内容中伪造分隔符、结构不合法、单请求文件数超限。
 *   3. 请求体读取——正常读取、超上限即中断、跨块累计超限。
 *   4. 落盘——UUID 重命名、原名只进元数据、原子写（无 `.part` 残留）、批失败回滚零残留。
 *
 * 安全铁律 4：本文件所有输入均为合成字符串，不含任何真实工作内容。
 * 运行方式：`node --test tools/admin/server/upload.test.ts`（零新增依赖，用 Node 内置测试器）。
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import type { IncomingMessage, ServerResponse } from 'node:http';

import {
	MAX_FILES_PER_REQUEST_UPLOAD,
	MAX_FILE_NAME_LENGTH,
	MAX_REQUEST_BYTES,
	NEW_ERROR_CODES,
	UploadRejectedError,
	createUploadHandler,
	extensionOf,
	extractBoundary,
	parseMultipart,
	readUploadBody,
	sanitizeFileName,
	selectFileParts,
	storeUploadParts,
	type UploadPart,
} from './upload.ts';

const BOUNDARY = 'A05-SYNTHETIC-BOUNDARY';

/** 捕获同步调用抛出的 UploadRejectedError 并核对错误码。 */
function expectRejected(fn: () => unknown): UploadRejectedError {
	let caught: unknown;
	try {
		fn();
	} catch (error) {
		caught = error;
	}
	assert.ok(
		caught instanceof UploadRejectedError,
		`期望 UploadRejectedError，实际 ${String(caught)}`,
	);
	return caught;
}

/** 合成一个 multipart 请求体（字符串内容，全部为虚构样本）。 */
function buildMultipartBody(fields: { name: string; fileName: string; content: string }[]): Buffer {
	const chunks: Buffer[] = [];
	for (const field of fields) {
		chunks.push(Buffer.from(`--${BOUNDARY}\r\n`, 'utf8'));
		chunks.push(
			Buffer.from(
				`Content-Disposition: form-data; name="${field.name}"; filename="${field.fileName}"\r\n` +
					'Content-Type: application/octet-stream\r\n\r\n',
				'utf8',
			),
		);
		chunks.push(Buffer.from(field.content, 'utf8'));
		chunks.push(Buffer.from('\r\n', 'utf8'));
	}
	chunks.push(Buffer.from(`--${BOUNDARY}--\r\n`, 'utf8'));
	return Buffer.concat(chunks);
}

/** 构造一个文件 part（直接给数据，绕过 multipart 序列化，便于注入攻击样本）。 */
function filePart(fileName: string, content: string): UploadPart {
	return {
		fieldName: 'files',
		fileName,
		contentType: undefined,
		data: Buffer.from(content, 'utf8'),
	};
}

const SINGLE_MD = [{ name: 'files', fileName: '合成笔记.md', content: '# 合成标题\n\n合成正文。' }];

// ================================================================ 一、文件名净化

test('净化：合法文件名原样通过（含 100 字符边界）', () => {
	assert.equal(sanitizeFileName('合成笔记.md'), '合成笔记.md');
	assert.equal(sanitizeFileName('a.b.c.png'), 'a.b.c.png');
	assert.equal(sanitizeFileName('n'.repeat(100)), 'n'.repeat(100));
});

test('净化：空名与纯空白拒绝，且消息不回显原名', () => {
	assert.equal(expectRejected(() => sanitizeFileName('')).code, 'E_NAME');
	assert.equal(expectRejected(() => sanitizeFileName('   ')).message, '文件名为空');
	assert.equal(expectRejected(() => sanitizeFileName('\t')).code, 'E_NAME');
});

test('净化：超长名（>100）拒绝', () => {
	assert.equal(expectRejected(() => sanitizeFileName(`${'n'.repeat(101)}.md`)).code, 'E_NAME');
	assert.equal(sanitizeFileName('n'.repeat(100)), 'n'.repeat(100));
});

test('净化：.. 路径片段拒绝（含各类穿越样本）', () => {
	const samples = [
		'..',
		'..md', // 双点但不是独立片段也一并拒，规则从严
		'a..b.md',
		'..%2f..%2fetc%2fpasswd',
		'....//....//etc/passwd',
		'..\\..\\..\\windows\\system32\\cmd.exe',
	];
	for (const sample of samples) {
		assert.equal(expectRejected(() => sanitizeFileName(sample)).code, 'E_NAME', sample);
	}
});

test('净化：盘符拒绝', () => {
	const samples = ['C:', 'C:autoexec.bat', 'c:\\windows\\win.ini', 'Z:\\evil.md', 'A:.txt'];
	for (const sample of samples) {
		assert.equal(expectRejected(() => sanitizeFileName(sample)).code, 'E_NAME', sample);
	}
});

test('净化：路径分隔符拒绝', () => {
	const samples = [
		'../../etc/passwd',
		'/etc/passwd',
		'\\',
		'dir/file.md',
		'dir\\file.md',
		'..\\..\\win\\system32\\cmd.exe',
	];
	for (const sample of samples) {
		assert.equal(expectRejected(() => sanitizeFileName(sample)).code, 'E_NAME', sample);
	}
});

test('净化：控制字符拒绝（含 NUL、CRLF、DEL、TAB）', () => {
	const samples = [
		'a\u0000b.md', // NUL
		'a\u0001b.md', // SOH
		'a\u007fb.md', // DEL
		'a\r\nb.md', // CRLF：响应头注入向量
		'a\tb.md', // TAB 亦属控制字符，一并拒绝
		'a\u000bb.md', // 垂直制表
	];
	for (const sample of samples) {
		assert.equal(
			expectRejected(() => sanitizeFileName(sample)).code,
			'E_NAME',
			JSON.stringify(sample),
		);
	}
});

test('净化：Windows 保留字符与保留设备名拒绝', () => {
	const reservedChars = ['a<b.md', 'a>b.md', 'a"b.md', 'a|b.md', 'a?b.md', 'a*b.md', 'a:b.md'];
	for (const sample of reservedChars) {
		assert.equal(expectRejected(() => sanitizeFileName(sample)).code, 'E_NAME', sample);
	}
	for (const device of ['CON.md', 'nul.txt', 'com1.md', 'LPT1.txt', 'PRN.dat']) {
		assert.equal(expectRejected(() => sanitizeFileName(device)).code, 'E_NAME', device);
	}
	// 保留名作为字符串的一部分（非整段设备名）应放行
	assert.equal(sanitizeFileName('合成con.md'), '合成con.md');
});

test('净化：首尾空白与点开头拒绝', () => {
	assert.equal(expectRejected(() => sanitizeFileName(' a.md')).code, 'E_NAME');
	assert.equal(expectRejected(() => sanitizeFileName('a.md ')).code, 'E_NAME');
	assert.equal(expectRejected(() => sanitizeFileName('.hidden')).code, 'E_NAME');
	assert.equal(expectRejected(() => sanitizeFileName('..hidden')).code, 'E_NAME');
});

test('净化：错误消息不含原始文件名（脱敏）', () => {
	// 断言「message 不包含原名」而非「message 不包含 ..」——
	// 描述规则本身（如「文件名含 .. 路径片段」）是脱敏要求允许的，泄露的是具体样本。
	const illegal = [
		'C:autoexec.bat',
		'a\u0000b.md',
		'/etc/passwd',
		'a'.repeat(101),
		'..\u2026/etc/shadow',
		'CONfig.md'.replace('Config', '').padEnd(101, 'x'),
	];
	for (const sample of illegal) {
		const error = expectRejected(() => sanitizeFileName(sample));
		assert.ok(!error.message.includes(sample), `message 泄露原名：${error.message}`);
	}
});

test('扩展名提取：小写、无扩展名返回空串', () => {
	assert.equal(extensionOf('a.PNG'), 'png');
	assert.equal(extensionOf('a.md'), 'md');
	assert.equal(extensionOf('noext'), '');
	assert.equal(extensionOf('.hidden'), '');
	assert.equal(extensionOf('a.'), '');
	assert.equal(extensionOf('a.b.webp'), 'webp');
});

// ================================================================ 二、multipart 解析

test('boundary 提取：正常、引号包裹、异常输入', () => {
	assert.equal(extractBoundary('multipart/form-data; boundary=----abc'), '----abc');
	assert.equal(
		extractBoundary('multipart/form-data; boundary="quoted boundary"'),
		'quoted boundary',
	);
	assert.equal(expectRejected(() => extractBoundary('application/json')).code, 'E_TYPE');
	assert.equal(expectRejected(() => extractBoundary(undefined)).code, 'E_TYPE');
	assert.equal(expectRejected(() => extractBoundary('multipart/form-data')).code, 'E_TYPE');
	assert.equal(
		expectRejected(() => extractBoundary('multipart/form-data; boundary=')).code,
		'E_TYPE',
	);
	const tooLong = `multipart/form-data; boundary=x${'y'.repeat(80)}`;
	assert.equal(expectRejected(() => extractBoundary(tooLong)).code, 'E_TYPE');
});

test('解析：单文件正确取出 name/filename/content', () => {
	const parts = parseMultipart(buildMultipartBody(SINGLE_MD), BOUNDARY);
	assert.equal(parts.length, 1);
	assert.equal(parts[0].fieldName, 'files');
	assert.equal(parts[0].fileName, '合成笔记.md');
	assert.equal(parts[0].contentType, 'application/octet-stream');
	assert.equal(parts[0].data.toString('utf8'), '# 合成标题\n\n合成正文。');
});

test('解析：多文件与非文件字段混合', () => {
	const body = buildMultipartBody([
		{ name: 'files', fileName: 'a.md', content: 'AAA' },
		{ name: 'meta', fileName: '', content: '' },
		{ name: 'files', fileName: 'b.md', content: 'BBB' },
	]);
	const parts = parseMultipart(body, BOUNDARY);
	assert.equal(parts.length, 3);
	const files = selectFileParts(parts);
	assert.equal(files.length, 2);
	assert.equal(files[0].data.toString('utf8'), 'AAA');
	assert.equal(files[1].data.toString('utf8'), 'BBB');
});

test('解析：文件内容中伪造的分隔符不被误判', () => {
	const forged = `正文中间出现 --${BOUNDARY}\r\nContent-Disposition: form-data; name="x"; filename="evil.md"\r\n\r\n伪造部分`;
	const parts = parseMultipart(
		buildMultipartBody([{ name: 'files', fileName: '真文件.md', content: forged }]),
		BOUNDARY,
	);
	assert.equal(parts.length, 1);
	assert.equal(parts[0].fileName, '真文件.md');
	assert.equal(parts[0].data.toString('utf8'), forged);
});

test('解析：文件内容中伪造的结束分隔符不被误判', () => {
	const forged = `内容里塞一段 --${BOUNDARY}--\r\n看起来像结束`;
	const parts = parseMultipart(
		buildMultipartBody([{ name: 'files', fileName: 'a.md', content: forged }]),
		BOUNDARY,
	);
	assert.equal(parts.length, 1);
	assert.equal(parts[0].data.toString('utf8'), forged);
});

test('解析：结构不合法一律 E_TYPE', () => {
	const bad = [
		'not multipart at all',
		`--${BOUNDARY}\r\n没有结束分隔符`,
		`--${BOUNDARY}\r\nContent-Disposition: form-data; name="f"; filename="a.md"\r\n\r\n内容\r\n`,
		`--${BOUNDARY}XX\r\nContent-Disposition: form-data; name="f"; filename="a.md"\r\n\r\nx\r\n--${BOUNDARY}--\r\n`,
	];
	for (const text of bad) {
		assert.equal(
			expectRejected(() => parseMultipart(Buffer.from(text, 'utf8'), BOUNDARY)).code,
			'E_TYPE',
			text.slice(0, 40),
		);
	}
});

test('选文件：无文件字段拒绝；恰 5 个通过；6 个拒绝', () => {
	assert.equal(
		expectRejected(() => selectFileParts([{ ...filePart('a.md', 'x'), fileName: undefined }])).code,
		'E_TYPE',
	);

	const five = Array.from({ length: 5 }, (_, index) => filePart(`合成${index}.md`, 'x'));
	assert.equal(selectFileParts(five).length, 5);

	const six = [...five, filePart('合成5.md', 'x')];
	assert.equal(expectRejected(() => selectFileParts(six)).code, 'E_LIMIT');
	// 本模块的导出值必须与 A02 契约常量同源（防止两处数字漂移）
	assert.equal(MAX_FILES_PER_REQUEST_UPLOAD, 5);
});

test('常量：限制值与架构设计一致，新增错误码清单固定', () => {
	assert.equal(MAX_FILE_NAME_LENGTH, 100);
	assert.equal(MAX_REQUEST_BYTES, 32 * 1024 * 1024);
	assert.deepEqual([...NEW_ERROR_CODES], ['E_LIMIT', 'E_NAME']);
});

test('ApiError 转换：新码就近映射为 A02 已定义枚举，message 保持脱敏', () => {
	for (const [code, expected] of [
		['E_NAME', 'E_TYPE'],
		['E_LIMIT', 'E_TYPE'],
		['E_TYPE', 'E_TYPE'],
		['E_SIZE', 'E_SIZE'],
	] as const) {
		const error = new UploadRejectedError(code, '文件名含 .. 路径片段');
		const apiError = error.toApiError();
		assert.equal(apiError.code, expected, `${code} 应映射为 ${expected}`);
		assert.equal(apiError.category, 'validation');
		// message 只描述规则，不含用户输入
		assert.ok(!apiError.message.includes('secret'), 'message 不得含用户输入');
	}
});

// ================================================================ 三、请求体读取

test('读取：正常请求体完整返回', async () => {
	const stream = Readable.from([Buffer.from('AB'), Buffer.from('CD')]);
	assert.equal((await readUploadBody(stream)).toString('utf8'), 'ABCD');
});

test('读取：超上限即中断，不返回任何字节（不写一半）', async () => {
	const stream = Readable.from([Buffer.alloc(1024 * 1024, 1), Buffer.alloc(1024 * 1024, 2)]);
	await assert.rejects(
		async () => readUploadBody(stream, 1024 * 1024),
		(error: unknown) => {
			assert.ok(error instanceof UploadRejectedError);
			assert.equal(error.code, 'E_SIZE');
			return true;
		},
	);
	assert.equal(stream.destroyed, true);
});

test('读取：跨块累计超限也拒绝', async () => {
	const stream = Readable.from([Buffer.alloc(600, 1), Buffer.alloc(600, 2)]);
	await assert.rejects(
		async () => readUploadBody(stream, 1000),
		(error: unknown) => {
			assert.ok(error instanceof UploadRejectedError);
			assert.equal(error.code, 'E_SIZE');
			return true;
		},
	);
});

// ================================================================ 四、落盘

test('落盘：UUID 重命名，原名只进元数据，路径不含原名', async () => {
	const directory = await mkdtemp(join(tmpdir(), 'a05-upload-'));
	try {
		let counter = 0;
		const generateId = (): string =>
			`11111111-2222-3333-4444-${String(counter++).padStart(12, '0')}`;
		const uploads = await storeUploadParts(
			parseMultipart(buildMultipartBody(SINGLE_MD), BOUNDARY),
			{
				directory,
				generateId,
			},
		);

		assert.equal(uploads.length, 1);
		assert.equal(uploads[0].originalName, '合成笔记.md');
		assert.equal(uploads[0].extension, 'md');
		assert.equal(uploads[0].size, Buffer.from('# 合成标题\n\n合成正文。', 'utf8').byteLength);
		assert.equal(uploads[0].id, '11111111-2222-3333-4444-000000000000');
		assert.equal(uploads[0].path, join(directory, uploads[0].id));
		assert.ok(!uploads[0].path.includes('合成笔记'), '路径不得包含原名');

		const files = await readdir(directory);
		assert.deepEqual(files, ['11111111-2222-3333-4444-000000000000']);
		assert.ok(!files.some((name) => name.endsWith('.part')), '原子写后不得有 .part 残留');
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
});

test('落盘：多文件各得独立 ID，互不覆盖', async () => {
	const directory = await mkdtemp(join(tmpdir(), 'a05-upload-'));
	try {
		let counter = 0;
		const uploads = await storeUploadParts(
			parseMultipart(
				buildMultipartBody([
					{ name: 'files', fileName: '同一批1.md', content: 'A' },
					{ name: 'files', fileName: '同一批2.md', content: 'B' },
				]),
				BOUNDARY,
			),
			{ directory, generateId: () => `id-${counter++}` },
		);
		assert.deepEqual(
			uploads.map((entry) => entry.id),
			['id-0', 'id-1'],
		);
		assert.equal((await readdir(directory)).length, 2);
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
});

test('落盘：目录不存在时自动创建', async () => {
	const base = await mkdtemp(join(tmpdir(), 'a05-upload-'));
	const directory = join(base, 'nested', 'incoming');
	try {
		const uploads = await storeUploadParts(
			parseMultipart(buildMultipartBody(SINGLE_MD), BOUNDARY),
			{
				directory,
				generateId: () => 'fixed-id',
			},
		);
		assert.equal(uploads[0].id, 'fixed-id');
		assert.ok((await stat(join(directory, 'fixed-id'))).isFile());
	} finally {
		await rm(base, { recursive: true, force: true });
	}
});

test('落盘：任一名不合格整批拒绝，目录零残留', async () => {
	const directory = await mkdtemp(join(tmpdir(), 'a05-upload-'));
	try {
		await assert.rejects(
			storeUploadParts([filePart('合法.md', 'A'), filePart('../../etc/passwd', 'B')], {
				directory,
			}),
			UploadRejectedError,
		);
		assert.deepEqual(await readdir(directory), [], '整批拒绝后目录必须为空');
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
});

test('落盘：写盘中途失败回滚已写文件（零残留）', async () => {
	const directory = await mkdtemp(join(tmpdir(), 'a05-upload-'));
	try {
		let counter = 0;
		const generateId = (): string => {
			counter += 1;
			if (counter === 2) {
				throw new Error('注入：第二个文件写盘失败');
			}
			return `id-${counter}`;
		};
		await assert.rejects(
			storeUploadParts([filePart('a.md', 'A'), filePart('b.md', 'B')], { directory, generateId }),
			/注入：第二个文件写盘失败/,
		);
		assert.deepEqual(await readdir(directory), [], '回滚后目录必须为空');
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
});

test('落盘：注入含路径分隔符的 ID 被纵深防御拦下', async () => {
	const directory = await mkdtemp(join(tmpdir(), 'a05-upload-'));
	try {
		await assert.rejects(
			storeUploadParts([filePart('a.md', 'A')], { directory, generateId: () => '../escaped' }),
			/存储 ID 越出落盘目录/,
		);
		assert.deepEqual(await readdir(directory), []);
		const parentNames = await readdir(join(directory, '..'));
		assert.ok(!parentNames.includes('escaped'), '不得在落盘目录之外产生文件');
	} finally {
		await rm(directory, { recursive: true, force: true });
	}
});

test('落盘：路径穿越样本整批拒绝，目录与父级均无文件', async () => {
	const base = await mkdtemp(join(tmpdir(), 'a05-upload-'));
	const directory = join(base, 'incoming');
	try {
		await mkdir(directory, { recursive: true });
		await assert.rejects(
			storeUploadParts(
				[filePart('..\\..\\..\\windows\\system32\\cmd.exe', 'MZ'), filePart('正常.md', 'ok')],
				{ directory },
			),
			UploadRejectedError,
		);
		assert.deepEqual(await readdir(directory), []);
		const baseNames = await readdir(base);
		assert.deepEqual(baseNames, ['incoming'], '临时区根目录不得出现越界文件');
	} finally {
		await rm(base, { recursive: true, force: true });
	}
});

// ================================================================ 五、HTTP 处理器端到端

/** 假的 ServerResponse，收集 status 与响应体供断言。 */
class FakeResponse {
	statusCode = 0;
	headers: Record<string, string> = {};
	body = '';
	readonly ended: Promise<void>;
	private markEnded: () => void = () => undefined;

	constructor() {
		this.ended = new Promise<void>((resolve) => {
			this.markEnded = resolve;
		});
	}

	setHeader(name: string, value: string): void {
		this.headers[name] = value;
	}

	writeHead(status: number, headers: Record<string, string>): void {
		this.statusCode = status;
		this.headers = { ...this.headers, ...headers };
	}

	end(text?: string): void {
		if (text !== undefined) {
			this.body += text;
		}
		this.markEnded();
	}
}

/**
 * 假的 IncomingMessage：只带 method/headers，body 由处理器从流读取。
 * 用 `as unknown as IncomingMessage` 收窄：测试替身不需要真实 socket 属性，
 * 处理器也只消费 method/headers/流三者。
 */
function fakeRequest(
	method: string,
	headers: Record<string, string>,
	body: Buffer,
): IncomingMessage {
	const stream = Readable.from([body]);
	return Object.assign(stream, { method, headers }) as unknown as IncomingMessage;
}

test('处理器：合法 multipart 上传 → 201 + UUID 落盘 + 原名只在元数据', async () => {
	const base = await mkdtemp(join(tmpdir(), 'a05-http-'));
	try {
		const directory = join(base, 'incoming');
		const handler = createUploadHandler({ directory, generateId: () => 'uuid-fixed' });
		const res = new FakeResponse();
		const body = buildMultipartBody([{ name: 'files', fileName: '合成笔记.md', content: '正文' }]);
		await handler(
			fakeRequest('POST', { 'content-type': `multipart/form-data; boundary=${BOUNDARY}` }, body),
			res as unknown as ServerResponse,
		);
		await res.ended;

		assert.equal(res.statusCode, 201);
		const payload = JSON.parse(res.body) as {
			ok: boolean;
			uploads: { id: string; originalName: string }[];
		};
		assert.equal(payload.ok, true);
		assert.equal(payload.uploads.length, 1);
		assert.equal(payload.uploads[0].id, 'uuid-fixed');
		assert.equal(payload.uploads[0].originalName, '合成笔记.md');
		assert.deepEqual(await readdir(directory), ['uuid-fixed']);
	} finally {
		await rm(base, { recursive: true, force: true });
	}
});

test('处理器：路径穿越文件名 → 400 E_TYPE，目录零残留，响应体不含原名', async () => {
	const base = await mkdtemp(join(tmpdir(), 'a05-http-'));
	try {
		const directory = join(base, 'incoming');
		await mkdir(directory, { recursive: true });
		const handler = createUploadHandler({ directory, generateId: () => 'uuid-fixed' });
		const res = new FakeResponse();
		const body = buildMultipartBody([
			{ name: 'files', fileName: '../../etc/passwd', content: 'root' },
		]);
		await handler(
			fakeRequest('POST', { 'content-type': `multipart/form-data; boundary=${BOUNDARY}` }, body),
			res as unknown as ServerResponse,
		);
		await res.ended;

		assert.equal(res.statusCode, 400);
		const payload = JSON.parse(res.body) as {
			ok: boolean;
			error: { code: string; message: string };
		};
		assert.equal(payload.ok, false);
		assert.equal(payload.error.code, 'E_TYPE');
		// 脱敏：响应体不得回显用户提供的原名
		assert.ok(!res.body.includes('passwd'), `响应体泄露原名：${res.body}`);
		assert.deepEqual(await readdir(directory), [], '拒绝后目录必须为空');
		assert.deepEqual(await readdir(base), ['incoming']);
	} finally {
		await rm(base, { recursive: true, force: true });
	}
});

test('处理器：非 multipart → 400；非 POST → 405 且带 Allow 头', async () => {
	const base = await mkdtemp(join(tmpdir(), 'a05-http-'));
	try {
		const handler = createUploadHandler({ directory: join(base, 'incoming') });

		const badType = new FakeResponse();
		await handler(
			fakeRequest('POST', { 'content-type': 'application/json' }, Buffer.from('{}')),
			badType as unknown as ServerResponse,
		);
		await badType.ended;
		assert.equal(badType.statusCode, 400);

		const wrongMethod = new FakeResponse();
		await handler(
			fakeRequest(
				'GET',
				{ 'content-type': `multipart/form-data; boundary=${BOUNDARY}` },
				Buffer.from(''),
			),
			wrongMethod as unknown as ServerResponse,
		);
		await wrongMethod.ended;
		assert.equal(wrongMethod.statusCode, 405);
		assert.equal(wrongMethod.headers.Allow, 'POST');
	} finally {
		await rm(base, { recursive: true, force: true });
	}
});

test('处理器：Content-Length 超限 → 413，且不落任何文件（预检早于读取）', async () => {
	const base = await mkdtemp(join(tmpdir(), 'a05-http-'));
	try {
		const directory = join(base, 'incoming');
		await mkdir(directory, { recursive: true });
		const handler = createUploadHandler({ directory, maxRequestBytes: 100 });
		const res = new FakeResponse();
		const body = buildMultipartBody([
			{ name: 'files', fileName: 'a.md', content: 'x'.repeat(500) },
		]);
		await handler(
			fakeRequest(
				'POST',
				{
					'content-type': `multipart/form-data; boundary=${BOUNDARY}`,
					'content-length': String(body.byteLength),
				},
				body,
			),
			res as unknown as ServerResponse,
		);
		await res.ended;

		assert.equal(res.statusCode, 413);
		assert.deepEqual(await readdir(directory), [], '预检拒绝后不得落盘');
	} finally {
		await rm(base, { recursive: true, force: true });
	}
});
