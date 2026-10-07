# BUGS · jai-work v1.0 缺陷清单

> **【文档状态】现行**（校订 2026-09-30）｜ 权威任务源 `docs/jai-work-v1.0/06-开发任务表/06-开发任务表.md`
>
> 记录 v1.0 开发与验收期间发现的所有缺陷。**版本发布（部署到服务器）后本清单冻结**，线上问题的修复记录仍追加于此。
>
> 状态约定：`✅ 已修复` ／ `🔶 已解一半`（含剩余条件）／ `⬜ 仍存在` ／ `⛔ 已失效` ／ `📌 观察中`
> 分区：§一 开发期已修复（B-001 起，S1.3 前）｜ §二 遗留项（B-101 起）｜ §三 2026-09-30 新增 ｜ §四 观察中

## 一、开发期已修复缺陷

| # | 缺陷 | 根因 | 修复方式 | 发现途径 |
|---|---|---|---|---|
| B-001 | ChatPage 确认后 sessionId 变 undefined，`/api/prd` 报「会话不存在」 | `c1-mock.handleAnswer` done 分支返回体不含 sessionId，前端误用 `res.sessionId` 覆盖组件 state | 改为使用组件自身 `sessionId` state | S1.1 UI 验收（浏览器） |
| B-002 | C3 沙箱预览 CSS/JS 404（`getaddrinfo ENOTFOUND assets`） | 脚手架 assets 在 `src/assets`，沙箱 ROOT 绑 `src/pages`，`../assets/` 不可达 | assets 移至 `src/pages/assets/`，HTML 引用改 `assets/` | C3 冒烟测试 |
| B-003 | build-orchestrator 启动即崩：找不到 C3 模块 | require 相对路径深度错（`../c3-build/...` → 应为上两级） | 修正为 `../../engines/c3-build/src/index` | 联调 |
| B-004 | `GET /api/build/:id` 返回 HTML fallback 而非 JSON | GET 分支写在 `if (req.method !== 'POST') return next()` 之后，被 Vite SPA fallback 截走 | GET 路由移到 method 守卫之前 | 手动 curl |
| B-005 | 预览页出现未替换占位符 `{{heroCta}}`（实际共 40+ key 遗漏） | COPY_TEMPLATES 未覆盖脚手架全部占位符，inject 保留缺值占位符 | 新增 COPY_COMMON 通用文案层 + 测试加「全量扫描无 `{{xxx}}` 残留」断言 | S1.2 浏览器 E2E |
| B-107 | C2→C3 site 场景：service 页丢失 + 导航"动态"死链 | C3 `pickPages` pageMap 只认 `home/about/service/contact` 页面名，**不认 C2 输出的骨架 ID `P10-P13`**；且 site 脚手架 5 页（含 activity）与 C2 site 骨架 4 页（无 activity）历史错位。旧 c3-build.test.js 用手写 PRD 直接用 `home`/`activity` 掩盖了两层不一致 | C3 `pickPages` 改为「按脚手架结构固定页」哲学：`site` 固定 5 页（home/about/service/contact/activity）、`content` 仍 3 页、`form` 仍 3 页；消除旧 pageMap 裁剪死代码 | S1.3-E 端到端 dogfooding（第一次走「C1 site 对话 → C2 → C3 → C6」全链路） |
| B-108 | content/form 类型全链路 build 必挂 TESTING：runTests 写死 site 页面清单（home/about） | `build-orchestrator.cjs` 的 expectedPages 硬编码，content(3 页)/form(3 页) 无 about.html → 404 → throw → FAILED；QA 引擎级测试不走 runTests 故未暴露 | runTests 改为从 `c3Result.pages` 动态取页面 + 逐页「无 `{{xxx}}` 残留」检查；content 全链路实测 8/8 通过 | S1.3 收尾代码审查 |
| B-109 | 沙箱端口分配双路径不一致：`defaultPorts.next()` 纯递增不查占用，端口被占时 build 直接失败 | C3 用 defaultPorts 递增值作为指定端口传入 startServer，校验失败即 throw 无重试回退 | 端口统一交给沙箱 `findFreePort()` 自动探测；defaultPorts 标记废弃 | 代码审查 |
| B-110 | 畸形 URL（如 `/%`）令沙箱 decodeURIComponent 抛异常 → uncaughtException 打挂预览进程 | 内嵌静态 server 请求回调未捕获解码异常 | try-catch 包住，异常返回 400 | 代码审查 |
| B-111 | 重启恢复直接 kill 历史 pidHandle，pid 可能被系统重用导致误杀无关进程 | pid 持久化在 db，进程退出后号段可被复用 | 新增 `isJaiSandboxProc()`：kill 前用 PowerShell 查进程命令行含 `jai-c4` 标识才杀（fail-safe：查不到就不杀） | 代码审查 |
| B-112 | 同 projectId 重复 build 会 `rmSync` 互踩 workdir，活跃任务预览变 404 | C3 build 前对已存在 workdir 直接重建，无活跃任务检查 | startBuild 检测同 projectId 存在 BUILDING/TESTING/PACKAGING/READY_FOR_REVIEW 任务时拒绝并提示先停止或验收 | 代码审查 |
| B-113 | 沙箱启动脚本 `server-<ts>.cjs` 每次 build 写入 tmp/jai-c4 从不清理，持续堆积 | 启动后无 unlink 逻辑 | 启动成功/失败/超时各路径均清理脚本文件 | 代码审查 |
| B-114 | PACKAGING 阶段 `spawnSync powershell` 稳定 EBUSY（该 node runtime 下 spawnSync 对任意 exe 均失败，异步 spawn 正常） | `execFileSync` 在当前 runtime 触发 libuv EBUSY，重试无效；测试侧 `extractZip` 同根因 | `runPackage` 改为 `execFileAsync`（异步 spawn 包装，失败带 stderr）+ EBUSY 退避重试 3 次；QA `c6-package.test.js` 的 `extractZip` 同步改异步；content 全链路 8/8 + C6 回归全绿 | 全链路验证 |

## 二、遗留项（状态更新至 2026-09-30）

| # | 优先级 | 缺陷 | 影响 | 状态 |
|---|---|---|---|---|
| B-101 | P0 | ~~会话与构建任务全内存态，dev server 重启即全丢~~ | — | ✅ **已关闭**：S1.3 落 SQLite（`server/db.cjs`，node:sqlite；Map 为运行时缓存，重启终态保留、中间态标 FAILED） |
| B-102 | P1 | 「沙箱」为 spawn 子进程，无权限隔离，继承父进程权限 | 运行 LLM 生成代码时有安全风险 | 🔶 **代码层已解**：`engines/c4-docker`（`31fd384`，nginx:alpine 只读挂载/内存 CPU 限额/健康检查/超时回收），编排器自动选型（Docker 可用走容器，否则回退简式）。**容器真跑待用户装 Docker（`06` S1-S2）** |
| B-103 | P1 | ~~C1 对话引擎仍为规则版（mock），未接真实 LLM~~ | — | ✅ **已修复**（2026-09-29，F 主线 P1-P4）：LLM 基建 + AI 补充追问 + 判答回执 + PRD 润色，全链路静默降级 |
| B-104 | P2 | ~~`jai-work/app/` 根残留 `vite.config.js.timestamp-*.mjs` 临时文件~~ | — | ✅ **已清**（2026-09-25 确认不存在） |
| B-105 | P2 | dev server 无守护进程，本机重启后需手动拉起 | 长任务 / 演示中断 | ⬜ 仍存在（`06` P2-9） |
| B-106 | P2 | `api-flow.test.js` 依赖 dev server 在线，无法独立运行 | 测试分模块级/HTTP 级两类 | ⬜ 仍存在（`06` P2-9） |

> 注：B-101 编号起始于 101，与开发期缺陷（B-001 起）分区，便于区分「S1.3 前遗留」与「之后新增」。

## 三、2026-09-30 新增缺陷

| # | 缺陷 | 根因 | 修复方式 | 发现途径 |
|---|---|---|---|---|
| B-115 | **中台「任务总览」整页白屏**（有任务数据即崩） | `TasksPage` 用 `pagedRows.map((t, idx) => ...)`，行变量 `t` **遮蔽了 i18n 的 `t` 函数**，回调内 `t('key')` → `TypeError` → React 卸载整树。列表为空时不进回调 → 长期潜伏，**有数据才崩** | 行变量统一改 `row`；同类 3 处一并修（TasksPage / SidePanel / app MyAppsDrawer）。**新增 Edge+CDP 真浏览器巡检兜底**（`console-smoke.cjs`，11 菜单） | 用户反馈「任务总览打开空白」 |
| B-116 | 建立「打不开不空白」错误兜底体系（配套 B-115） | `if (checking) return null` 无限空白；组件崩溃无边界 → 整页白屏 | 四层兜底 + 统一错误码：`ErrorBoundary`（页面级 + 顶层）/ `ErrorPage`（状态码 + 错误码 + 重试）/ `PAGES` 未命中 → 404 / `index.html` 预置启动占位 + 静态兜底脚本；错误码 `ERR-RENDER` / `ERR-ROUTE` / `ERR-AUTH-TIMEOUT` / `ERR-BOOT-RESOURCE` / `ERR-BOOT-TIMEOUT` | 同上（`21679b7`） |
| B-117 | 工作流页报「不支持的请求方法 GET」 | 新增的 GET 路由写在 `index.cjs` 全局 `req.method !== 'POST'` 405 守卫**之后**，被 Vite SPA fallback 截走 | 路由移到守卫之前；**QA 增加 HTTP 层断言**（函数层测试拦不住这类坑） | 用户截图报错 |
| B-118 | **Skill 挂载静默截断** | 后端 `nodeSkills[k] = ...slice(0, 10)` 硬上限，前端**零提示** → 选到第 11 个被静默丢弃，用户以为挂上了 | 前端 `MAX_NODE_SKILLS = 10` + 达上限禁选未挂载项并提示（`SkillPicker`）；**改数字必须同步改两处** | 用户反馈「挂载 Skill 可能会有很多，比如 50 个，当前的多选列表展示就有问题」 |
| B-119 | `mode-ui-verify.cjs` 首跑「保存落库」断言失败（**误报，非产品缺陷**） | 测试脚本读错层级：`db.loadWorkflow(type)` **直接返回 config 本体**，而 `listWorkflows()` 才返回 `{type, config}` | 修正脚本读取方式 | 真机验证（`skill-picker-verify`） |
| B-120 | **用户在中台设的「用户端默认背景图」凭空消失** | QA 测试直连**生产库** `server/data/jai-work.db`，清理逻辑用**裸 DELETE**：`users-background` 删 `app_default_bg`(+opacity)、`console-modules` 删**全部** `brand_settings` 与 `menu_settings`、`workflow-config` 删**全部** `workflows`。跑一次测试即抹掉真实配置；`users-background` 更把「品牌键为 null」写成断言 → 把「删数据」当成了正确行为 | 新增 `QA/.../tests/helpers/db-snapshot.cjs`：统一「**快照 → 测试 → 还原**」，绝不 DELETE 真实配置；三处测试全部改造（跑完配置原样）。真机确认背景恢复渲染（`2061d69`） | 用户反馈「昨晚设的默认背景图不见了」 |
| B-121 | **部署包 HTTPS 流程照文档走必卡**（文档缺陷 + 配置缺失） | ① `nginx-jai-work.conf`（HTTP 版）**没有** `/.well-known/acme-challenge/` 挑战目录 → certbot webroot 校验 404；② `deploy-ubuntu/README.md` §5 让用户**先**切 `nginx-jai-work-ssl.conf` **再**签证书 → 证书文件尚不存在，`nginx -t` 直接报 `cannot load certificate` | ① HTTP 配置补 ACME 挑战 location（root `/var/www/certbot`）；② README §5 顺序校正为「HTTP 站点跑通 → `mkdir -p /var/www/certbot` → 签证书 → 再切 SSL 配置」；③ 新增 `docs/jai-work-v1.0/10-部署操作手册/` 逐步手册（含此坑说明与自检命令） | 编写部署手册时逐条复核命令可执行性 |
| B-122 | **构建沙箱从未被真正停掉**，进程与端口（3001-3999）持续累积，直至构建报「没有可用端口」 | `isJaiSandboxProc()`（B-111 加的「kill 前校验 pid 归属」）用 `execFileSync('powershell' …)` —— 正是硬规范明令禁用的**同步子进程**（B-114：本机 node runtime 下对任意 exe 稳定 EBUSY）。异常被 `catch { return false }`（fail-safe 设计）吞掉 → 校验恒失败 → `safeStopSandbox()` 恒返回 false → **停沙箱逻辑等于从未生效**。现场证据：一个 `p_test_pipe_a` 沙箱从 12:24 存活到 17:2x，且每跑一次测试就多留 2 个 | 校验与停止全链路异步化：`isJaiSandboxProc` / `safeStopSandbox` 改 `async` 并改用自研 `execFileAsync`（异步 spawn）；三处调用点分别适配——`stopBuild` 内 fire-and-forget（保持同步返回契约不变）、修复循环回跳处 `await`（等旧沙箱真停，避免与新闻本抢端口）、启动恢复循环内 fire-and-forget（顶层同步循环不能 await）；删除 `execFileSync` import 并留注防回归。**验证：跑 `gen-credentials.test.js` 前后端口占用 5 → 0** | 跑新增凭据测试时发现 3001-3005 被历史沙箱占用、测试被拖慢 |

| B-123 | **Docker 引擎起不来**：改了 `~/.docker/daemon.json` 后 Docker Desktop 反复崩溃重启，`docker version` 报 `dockerDesktopLinuxEngine` 管道不存在 | ① **主因**：用编辑器/脚本写 `daemon.json` 后文件 ACL 异常，Docker backend 启动时要 rename 覆盖它 → `Access is denied` → 直接崩溃（日志 `backend crashed, dumping error to file`）；② 加重因素：GUI 程序从命令行启动（`&` / run_in_background / Start-Process）会被会话回收 | ① `rm daemon.json` + 从备份恢复原文件（`icacls` 确认 SYSTEM/Administrators/用户 三方 Full control 即可）；② **别再手改 daemon.json**——需要镜像加速就用「DaoCloud 全地址 pull + tag」：`docker pull docker.m.daocloud.io/library/nginx:alpine && docker tag docker.m.daocloud.io/library/nginx:alpine nginx:alpine`；③ Docker Desktop **手动双击启动**。验证：`node QA/jai-work-v1.0/tests/c4-docker.test.js` 真容器跑通 | 本机装 Docker 时排查 |
| B-124 | **开工页点「返回」报「任务不存在」**（应回工作台） | `App.jsx` 的返回/重开逻辑只清了 `buildTaskId` 等状态，**漏了 `setPhase('wizard')`** → `phase` 仍停在 `'build'`，`BuildPage` 拿 `taskId=null` 去轮询 `/api/build/:id` → 服务端回「任务不存在」 | 返回时一并复位 `phase`（第一次开发回首页、从「我的项目」进入则回项目页，由 `projectRow` 区分）；`BuildPage` 在 `taskId` 为空时**不发请求**（避免状态不同步瞬间误报）。回归 `QA/jai-work-v1.0/tests/build-back-verify.cjs`（Edge + CDP：用户端无 URL 路由，用 React fiber 推进到开工态后点真实 DOM 按钮断言） | 用户反馈「从新工作流程走到开工页，点返回应回首页工作台」 |
| B-125 | **第 4 步「需求书确认」页串上一轮锁定信息**（显示「已锁定」，且是「本轮新项目名 + 上一轮版本号」） | `confirmInfo` 是 `App` 的前端 state，**只在 `restart()` 里清空**；从「继续迭代」轮次切到「新工作」轮次时（`startChat` / `onSummaryNext`）没清 → `PrdPage` 一见 `confirmInfo` 非空就渲染「已锁定」视图，**把本轮需求书整个盖住** | 抽 `clearFlowArtifacts()` 统一清空一轮流程的中间产物（`sessionId` / `answerJson` / `summaryView` / `prdData` / **`confirmInfo`** / `buildTaskId` / `error` …），开始新一轮、重新开始、退出登录都调用。回归 `QA/jai-work-v1.0/tests/prd-stale-confirm-verify.cjs`（Edge + CDP：注入残留态后走真实 UI 验证清理） | 用户反馈「走到第 4 步看到的却是需求已锁定页」 |
| B-126 | **开工页点「返回」跳去了「上一个浏览过的旧项目」**（应回工作台） | `BuildPage` 的 `onBack` 以 **`projectRow` 是否有值**判断去向；但 `projectRow` **只在 `openProject`（进项目详情）时写入**，离开项目详情页、开始新一轮都不清 → 「曾经浏览过某个项目」这个历史状态被误当成「本次开工来自该项目详情」 | ① `startChat` 里**非 iterate 流程清空 `projectRow`**（iterate 必须保留，以便完成后回原项目）；② 项目详情页 `onBack` 一并清空。回归 `QA/jai-work-v1.0/tests/build-back-project-verify.cjs`（Edge + CDP：fiber 注入 `projectRow` 铺场景后走真实 DOM 点击） | 用户反馈「先去我的项目看过某个项目，再走新工作流程到开工页，点返回却跳回那个项目」 |
| B-127 | **步骤 3 / 步骤 4 模型断线时静默回退兜底内容**（用户看到规则版却以为是 AI 理解/生成的结果） | ① 步骤 3：`/api/chat` 收敛时 `aiSummaryView` 失败 → **静默返回 `null`** → `SummaryPage` 回退 `buildItems` 固定格式摘要；② 步骤 4：`/api/prd` 的 AI 正文重写失败 → **静默保留规则版骨架** `userFacingText`。两处都「假装成功」，用户会把规则拼装误当成 AI 的结果，一路确认/构建全跟着跑偏 | 服务端改为**失败即显式标记**：`aiSummaryView` 返回 `{view,error}`，收敛响应带 `summaryError`；`/api/prd` 失败时带 `aiError`（`LLM_UNAVAILABLE` / `LLM_BAD_RESPONSE`）；新增 `POST /api/summary/regenerate` 供步骤 3 重试。前端新增公共组件 `LlmOfflineCard`（就地报错 + 「重新连接」按钮，**不渲染任何兜底内容**），`SummaryPage` / `PrdPage` 在错误态直接 return；`App.jsx` 新增 `summaryError` state 与 `retrySummary` / `retryPrd`。回归 `llm-offline-server-verify.cjs`（8 项，含临时替换无效 Key 模拟断线后**原样恢复**）+ `llm-offline-ui-verify.cjs`（22 项，覆盖「步骤2正常→步骤3断开」「步骤3正常→步骤4断开」，并验证重试真能恢复） | 用户要求「断线时就地提示错误并支持重试，不得展示任何兜底内容」 |
| B-128 | **用户端顶栏在 user 为 null 时整页白屏崩溃**：未登录 / 退出登录后打开页面 → `Cannot read properties of null (reading 'nickname')`（堆栈指到 App 组件） | 顶栏「头像 + 账号菜单」块（app `App.jsx`）外层的 `{!!user && (` 条件**被误删**，只剩裸 `<>` fragment，内部直接读 `user.nickname` / `user.username` / `user.byokRequired` —— `user` 为 null（未登录或 `handleLogout` 后 phase 未重置）就渲染到这里直接抛 | 补回 `{!!user && (` … `)}` 条件包裹，并在代码处留注释说明「删了必白屏」（同区域的「消息 / 工单」图标块本来就有 `{!!user && (`，是漏改的不对称处） | 用户报障（2026-10-05 凌晨，邮箱验证码登录验收途中撞出；**教训：顶栏这类无条件渲染的区域里访问 user 字段必须可选链或条件包裹**） |

> **测试卫生铁律（B-120 教训）**：QA 脚本与产品**共用同一 SQLite 文件**，任何「清理现场」都必须走 `db-snapshot` 的快照/还原，
> **禁止对 `brand_settings` / `menu_settings` / `workflows` / `mail_settings` 直接 DELETE**；测试自身数据（`*_` 前缀用户/邀请码/上传文件）可删。

## 2026-10-07 修复补记

| # | 缺陷 | 根因 | 修复方式 | 验证 |
|---|---|---|---|---|
| B-133 | 一次性文档整理工作流仍默认挂「模板 · 官网/落地页」 | createMode 只按 baseMode 强制挂站点模板，未判断 flow/outputs；旧档迁移回填、任务/会话快照和 C1 直接加载 Skill 也可能注入网站规范 | **已修复，待重启 3101**：仅 full + html 默认挂模板；归一化过滤非适用内置模板，业务 Skill/知识库保留；生成/修复/C1 出题/摘要按实际格式过滤；AI 提示词区分文档整理与建站；不批量改真实存档 | workflow-basemode-verify.cjs **37/37**（内存 DB 替身，不消耗模型 Key）；C1 对话链路、AI 语言 **21/21**、路由 **4/4**、五语与四个后端语法通过 |

## 四、观察中（非缺陷，属预期行为）

| # | 现象 | 说明 |
|---|---|---|
| O-1 | doc 模式首次生成偶发 `[validate] 文件树校验失败`，重跑即过 | LLM 偶发输出不合规。**端到端有修复循环（≤3 次）兜住**；中台「试跑」单次不循环会直接暴露失败——**别据此判定端到端不可用** |
| O-2 | 中台「试跑」只覆盖生成节点、不落库不起沙箱 | 设计如此（用平台兜底模型验证提示词/Skill 效果） |
