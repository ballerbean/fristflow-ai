// Node 加载钩子：把无扩展名的相对 import 解析为 .ts（浏览器 bundler 行为）。
// 仅供 headless 验收与 node --test 使用，不进生产构建。
//
// 用法（任一路径下都行，不依赖 cwd）：
//   node --experimental-strip-types --import ./tools/admin/web/resolve-ts-hook.mjs <脚本>
//   node --test --experimental-strip-types --import ./tools/admin/web/resolve-ts-hook.mjs "tools/**\/*.test.ts"
//
// **为什么自注册（register）**：`--import` 的语义是「预加载这个模块」。
// 在 Node 22 上，被预加载模块**导出**的 hooks 会被自动挂到加载链；
// 从 Node 26 起这个隐式行为被移除——必须显式 `module.register()`，
// 否则 hook 文件被加载了、hooks 却从未注册，表现为
// 「import './dom' 报 ERR_MODULE_NOT_FOUND」而 hook 里一行日志都不打。
// 本机 Node 26.7.0、CI 的 .nvmrc 固定 22，故此处两种行为都要成立：
// 在 22 上 register() 是幂等的重复注册（无害），在 26 上是唯一生效路径。
//
// 同时避开 A04 旧写法的一个隐患：`register('./resolve-ts-hook.mjs',
// pathToFileURL('./'))` 以 cwd 为基准，从仓库根调用就找不到文件（实测踩到）。
// 自注册用 `import.meta.url` 定位自身，与 cwd 无关。

import { register } from 'node:module';

register(new URL('./resolve-ts-hook-impl.mjs', import.meta.url));
