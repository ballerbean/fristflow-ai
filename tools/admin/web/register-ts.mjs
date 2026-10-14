// Node 模块注册入口：把无扩展名的相对 import 解析为 .ts（浏览器 bundler 行为）。
// 供 `npm run admin`（起服务）与 headless 验收脚本共用，不进生产构建。
//
// 用法：
//   node --experimental-strip-types --import ./tools/admin/web/register-ts.mjs ./tools/admin/server/index.ts
//   node --experimental-strip-types --import ./register-ts.mjs verify-guard.mjs   （在本目录内）
//
// 为什么用 import.meta.url 而不是 './resolve-ts-hook.mjs'：
// 相对 specifier 相对**进程 cwd** 解析，而本文件可能被仓库根（npm run admin）
// 或本目录（验收脚本）两种 cwd 加载。前者会把 './resolve-ts-hook.mjs' 解析成
// 仓库根下一个不存在的文件，直接 ERR_MODULE_NOT_FOUND。用 import.meta.url 取
// 本文件自身 URL，则无论 cwd 在哪都指向同目录的 hook。

import { register } from 'node:module';

register('./resolve-ts-hook.mjs', new URL('./', import.meta.url));
