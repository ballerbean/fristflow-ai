// Node 模块注册入口：把无扩展名的相对 import 解析为 .ts（浏览器 bundler 行为）。
// 仅供 A04 的 headless 验收脚本使用，不进生产构建。
// 用法：node --experimental-strip-types --import ./register-ts.mjs verify-guard.mjs

import { register } from 'node:module';
import { pathToFileURL } from 'node:url';

register('./resolve-ts-hook.mjs', pathToFileURL('./'));
