# BUGS · jai-work v1.0 缺陷清单

> 记录 v1.0 开发与验收期间发现的所有缺陷。**版本发布（部署到服务器）后本清单冻结**，线上问题的修复记录仍追加于此。
>
> 状态约定：`✅ 已修复`（含修复方式与验证）／`🔧 待修复`（含优先级 P0/P1/P2）／`📌 观察中`

## 一、开发期已修复缺陷

| # | 缺陷 | 根因 | 修复方式 | 发现途径 |
|---|---|---|---|---|
| B-001 | ChatPage 确认后 sessionId 变 undefined，`/api/prd` 报「会话不存在」 | `c1-mock.handleAnswer` done 分支返回体不含 sessionId，前端误用 `res.sessionId` 覆盖组件 state | 改为使用组件自身 `sessionId` state | S1.1 UI 验收（浏览器） |
| B-002 | C3 沙箱预览 CSS/JS 404（`getaddrinfo ENOTFOUND assets`） | 脚手架 assets 在 `src/assets`，沙箱 ROOT 绑 `src/pages`，`../assets/` 不可达 | assets 移至 `src/pages/assets/`，HTML 引用改 `assets/` | C3 冒烟测试 |
| B-003 | build-orchestrator 启动即崩：找不到 C3 模块 | require 相对路径深度错（`../c3-build/...` → 应为上两级） | 修正为 `../../engines/c3-build/src/index` | 联调 |
| B-004 | `GET /api/build/:id` 返回 HTML fallback 而非 JSON | GET 分支写在 `if (req.method !== 'POST') return next()` 之后，被 Vite SPA fallback 截走 | GET 路由移到 method 守卫之前 | 手动 curl |
| B-005 | 预览页出现未替换占位符 `{{heroCta}}`（实际共 40+ key 遗漏） | COPY_TEMPLATES 未覆盖脚手架全部占位符，inject 保留缺值占位符 | 新增 COPY_COMMON 通用文案层 + 测试加「全量扫描无 `{{xxx}}` 残留」断言 | S1.2 浏览器 E2E |
| B-107 | C2→C3 site 场景：service 页丢失 + 导航"动态"死链 | C3 `pickPages` pageMap 只认 `home/about/service/contact` 页面名，**不认 C2 输出的骨架 ID `P10-P13`**；且 site 脚手架 5 页（含 activity）与 C2 site 骨架 4 页（无 activity）历史错位。旧 c3-build.test.js 用手写 PRD 直接用 `home`/`activity` 掩盖了两层不一致 | C3 `pickPages` 改为「按脚手架结构固定页」哲学：`site` 固定 5 页（home/about/service/contact/activity）、`content` 仍 3 页、`form` 仍 3 页；消除旧 pageMap 裁剪死代码 | S1.3-E 端到端 dogfooding（第一次走「C1 site 对话 → C2 → C3 → C6」全链路） |

## 二、待修复（截至 2026-09-02 健康检查）

| # | 优先级 | 缺陷 | 影响 | 建议处理时机 |
|---|---|---|---|---|
| B-101 | P0 | 会话（sessions）与构建任务（tasks）全内存态，dev server 重启即全部丢失 | demo 中断需重跑全流程 | S1.3 前落 SQLite（conversation 表） |
| B-102 | P1 | 「沙箱」为 spawn 子进程，无权限隔离，继承父进程权限 | B/C 类「有逻辑」脚手架运行 LLM 生成代码时有安全风险 | S1.3 引入动态后端前需真容器方案 |
| B-103 | P1 | C1 对话引擎仍为规则版（mock），未接真实 LLM | 真实用户自由表达时接不住 | S1.3 对话引擎升级 |
| B-104 | P2 | `jai-work/app/` 根残留 `vite.config.js.timestamp-*.mjs` 临时文件（2 个） | 目录垃圾 | 随手清理 |
| B-105 | P2 | dev server 无守护进程，本机重启后需手动拉起 | 长任务 / dogfooding 演示中断 | 提供运行时保障方案 |
| B-106 | P2 | `api-flow.test.js` 依赖 dev server 在线（HTTP 级测试），无法独立运行 | 测试体系分模块级/HTTP 级两类 | 后续测试基建统一 |

> 注：B-101 编号起始于 101，与开发期缺陷（B-001 起）分区，便于区分「上线前遗留」与「上线后新增」。
