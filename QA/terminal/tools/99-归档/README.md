# tools · 归档（一次性脚本，不可复跑）

> **【文档状态】归档** · 归档于 2026-10-14

本目录收纳**一次性探针脚本**：用途已完成，脚本本身**不可复跑**（内部硬编码了本机源码路径，且依赖当时的打包方式），留着只会误导后来人「照着跑一遍」。

## 归档清单与背景

| 脚本 | 背景 | 为什么不能复跑 |
|---|---|---|
| `probe_console.cjs` | 2026-10-14「终端状态标签与中台统一」验证：用 esbuild 把 `jai-work-v1.0/console/src/theme.js` bundle 成单文件，**实读 `makeTheme` 产物对象**，逐项比对 palette / `MuiChip` 覆盖键 | 硬编码本机绝对路径；验证结论已写入 V2.0 任务表变更记录（两端 palette 7 色仅 primary 不同、`components` 覆盖键 11 项一致），无需再跑 |
| `probe_term.cjs` | 同上，探针对象为 `jai-work-v2.0/terminal/src/theme.js`（终端侧） | 同上 |

> 归档脚本若要查历史，改用 `git log -p -- QA/jai-work-v2.0/tools/` 追溯，**不要执行归档文件**。
