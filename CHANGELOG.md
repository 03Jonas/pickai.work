# 变更记录（CHANGELOG）

> **格式**：`## vX.Y.Z · YYYY-MM-DD` + 分类条目（新增 / 修复 / 破坏性变更 / 授权与数据影响）。
> **版本规范**：**单一版本序列**（`v1.0.0` / `v2.0.0` / `v2.1.0`…）—— 一个版本号覆盖
> **终端 + 中台 + 用户端** 整体，**不存在「不同端不同版本」**。详见 `docs/版本管理与发布方案.md`。
> **只记对外可见的变化**；内部重构、文档整理不必逐条列。
> ⚠️ 发布时**必须**在本文件追加一条，并打对应 tag。

---

## v2.3.0 · 开发中（未打 tag）

**对外地址方案落地：中台/用户端路径改造、平台官网、内容分发。**

### 新增 · 路径与对外地址（V22-S1）

- 中台 base `/jaios/` → **`/admin/`**；用户端 base `/` → **`/u/`**；实例内部路径四段恒定：`/` 入口页 · `/u` 用户端 · `/admin/` 中台 · `/api/` 后端（三种部署形态完全一致）
- `instanceUrls()` 输出 `landing_url` / `app_url` / `console_url` 三地址，**对外地址一律后端下发**（前端禁自拼端口）
- slug 保留字补 `os` / `u`；构建期硬断言 `check-dist-base`

### 新增 · 平台官网（V22-S4）

- **官网静态站** `site/`（第 5 个 workspace；不引 MUI，产物 ~183 KB；运行时拉公开配置 → 改完刷新即生效）
- **终端「官网配置」**：`shared/site/` schema 驱动（11 区块，加区块只加注册项）+ 三栏编辑器（零拖拽库）+ `site_configs` 表（同一时刻只一条 active）
- **官网多页面**：一套设计 = 一个单页；可「设为首页」（全局唯一，设新的自动取消旧的；第一套自动成为首页；首页不可删）
- **链接类型新增「站内页面」**：按钮可直接跳到官网的其它页（`?p=<设计id>`）
- **主域统一入口**（S4-02）：官网一个「登录」按钮 → 弹窗输入实例标识/名称 + 选用户端/中台 → 跳到该实例登录（凭证永不跨域）；解析接口 `POST /api/term/resolve`（公开、60 次/分/IP、精确匹配、响应只含 url）
- 预设入口收窄为一个「登录」（`appLogin` / `consoleLogin` 已移除）

### 新增 · 内容分发（V22-S7）

- **中台「上传到终端」**：打包引用闭包（工作流引用的 Skill 与知识库**含条目**全量带上 → 终端拿到自包含内容）；`POST /admin/workflows/upload-to-terminal`；套餐新增单功能 `uploadToTerminal`
- **终端「内容库」**：一个菜单三个 Tab（工作流 / Skill / 知识库），**能看 / 能改（元信息级）/ 能推**，不做「新建」
- **分配即推送**：改期望态 + bump 版本，送达由既有心跳对账完成（≤60s、离线不丢、幂等）—— 零新增推送机制
- **批量操作**：删除 / 调整分组 / 分发（逐条执行、允许部分成功）
- **「分发记录」**：只增不改的操作流水（什么内容 · 何时 · 给了哪个目标 · 实际落到哪些实例 · 操作人），名称冗余存快照
- 中台 **Skill 分组**（`skill_groups` 表 + 分组侧栏）

### 新增 · 工作流市场（V22）

- **货架 = 终端内容库里已「上架」（`market_visible = 1`）的工作流**；实例用户可浏览市场、查找并下载所需工作流到自己的实例中使用，**下载后可本地全量修改**。设计文档 `docs/03-功能设计/18-工作流市场功能设计.md`。
- **上架 / 下架 = 内容页显式开关**：中台「上传到终端」入库后**默认隐藏**（`market_visible = 0`），须在终端内容页显式「上架」才进市场；下架（`market_visible → 0`）从货架消失、**行保留库中**、不碰任何 assignment、已下载实例不受影响——获得「停新客但不动老客」能力，而不必用破坏性删除。
- **入口**：实例中台「新建工作流」菜单第三项「工作流市场」→ **二级页**浏览（黄色文件夹 icon + 名称 + 描述 + 形态 + 更新时间 + 搜索；**卡片网格 / 一行一个列表双视图**，结构对齐用户端「新建任务」选工作流列表）→ 点「下载」。
- **下载 = 写一条 `content_assignments`（与管理员分发同一条链路）** → 心跳对账送达；落地即一条普通工作流（全量可改、与终端再无关系）。不新增内容表、不新增下发机制、不做使用期限制。
- **分发记录动作新增 `download`**（与 `assign` 区分、可被撤回）：市场下载记「下载」而非「分发」，审计语义清晰；`content_dispatch_logs.action` 表结构不动，仅开始接受 `download` 值。
- **一处结构变更**：`content_workflows` 新增 `market_visible INTEGER NOT NULL DEFAULT 0`（上传默认隐藏），含 **4 处 SQL 同步**（CREATE / MIGRATIONS / `insCWf` upsert / `pubWorkflow`）+ `saveContentWorkflow` 未传时保留原值（防改名冲掉上架态）。
- **接口**：终端 `GET/POST /api/term/content/:type/:id/market`、批量 `batch-market`（非 workflow 类型 400）；实例侧 `server/agent.cjs` 出站 `marketWorkflows()`（GET 空体 HMAC 签名）/ `downloadMarketWorkflow()` + 中台代理 `GET/POST /api/admin/workflow-market(/:id/download)`（GET 405 守卫写在前）；实例中台 `WorkflowMarketPage`（二级页，2026-10-25 由弹窗改页）+ `WorkflowFolderIcon`（复用用户端双色文件夹 SVG，两端同步）。
- **回归**：`QA/terminal/tests/market-verify.cjs` **23/23**、`QA/tests/workflow-market-verify.cjs` **18/18**、`content-verify.cjs` **80/80**，三查（check-i18n / scan-i18n-keys / scan-undefined-refs）全绿。

### 新增 · 升级令牌与发布包管理（V22）

- **升级令牌**（`term-server/upgrade-token.cjs`，2026-10-18 定稿）：与引导令牌分工——引导令牌是**首次接入换完整身份**（一次性 / 7 天 / 高危）；升级令牌是**已运行实例只授权升到签发时锁定的那个版本**（可重复 / 默认 48h / 低危）。明文令牌仅生成时返回一次、**库只存 `sha256`**（`instances.upgrade_token_hash` / `_expires_at` / `_issued_at` / `_version`）；**版本锁定**（泄露也不能升到别的版本）；TTL 内可重试；所有失败原因返回同一文案、按哈希反查实例（防枚举）。
- **路由**：终端 `POST /api/term/instances/:id/upgrade-token`（签发）、`/upgrade-token/revoke`（吊销）、`GET .../upgrade-token`（状态，不回显明文）；**免登录** `POST /api/agent/upgrade`（令牌即凭证，写 `target_version`，宿主 agent 下次心跳执行升级）。
- **发布包管理页**（`terminal/src/pages/ReleasesPage.jsx` + 菜单「版本管理」）：交付现场直接上传 / 删除 `code` / `deps` 发布包到 `releases` 表（替代本机跑 `make-release.cjs` + 手工写表）；被某实例 `target_version` 指向的版本**后端拦截删除**。`term-api.cjs` 加 `listReleasePackages` / `deleteReleasePackage` / `saveReleaseFile` + 路由 `GET/POST /api/term/releases`、`/releases/:id/delete`。
- **本地联调引导**（`term-server/local-bootstrap.cjs`，被 `start-all.cjs` 在 term 组启动时调用）：注入 `local-dev` 实例 + 通道密钥、上架 `wf-demo-market` 示例工作流、写 `.local-agent.env`（已被 .gitignore 忽略），使全家桶起完「工作流市场」直接可见可用；幂等（复用既有密钥，避免 server 持旧 key 失配）。

### 新增 · 用户端项目仓库化（2026-10-25）

- **一个项目 = 一个仓库，多版本 = 多 tag**：新增 `projects` 表（`(owner, name)` 唯一）→ 稳定 `projectId` 跨版本复用（此前每版新生成 `p_<taskId>`，各版本互不相干）；每个项目在磁盘上有一个 git 仓库（`<GEN_ROOT>/repos/<projectId>/`），每次构建成功 = 一个 commit + 一个 tag（版本号沿用**十进制计数**：v1.0.0 / v1.1.0 / v1.2.0 …）。
- **纯 JS git**（`isomorphic-git`，`server/project-repo.cjs`）：容器基镜像（`node:22-alpine`）不带 git 二进制，外部 git 命令在生产直接 ENOENT → 不引外部命令依赖，Windows / Linux / macOS / 容器同一条路径。
- **继续迭代改为真增量**：此前「迭代」是照 PRD 摘要**重新生成一遍**（全量重写，版本间无真实差异）；现在把**上一版的真实代码树**喂给模型（`c5.generateIncrement`），模型在原代码上只改用户指定的部分，未要求改动的文件**逐字不变**。
- **交付包改为仓库多版本形态**：zip 内为 `<项目名>/` 顶层目录 + `src/`（当前版）+ `RELEASES.md`（版本清单：版本号 / 时间 / commit / 变更摘要）+ `versions/<版本号>/`（各历史版本的完整源码快照）；**不带 `.git`**（交付物是给非技术用户直接部署用的干净源码；完整 git 历史留在服务器端）。
- **用户端版本记录面板**：项目详情新增「版本记录」区块，逐版展示 tag / commit 短哈希 / 与上一版相比改动的文件（新增 / 修改 / 删除分色）；新接口 `GET /api/build/:id/repo`（需登录 + 归属校验，越权 403）。
- 回归：`QA/tests/project-repo-verify.cjs` 16 项、`QA/tests/project-repo-e2e-verify.cjs` 19 项（mock LLM 跑完整建项目 → 迭代 → 交付链路）、`QA/tests/project-repo-http-verify.cjs` 9 项（真实 HTTP + 鉴权）。

### 新增 · 交付物先运行、再打包下载（2026-10-27）

- **交付物区默认入口不再是 zip**：版本详情「交付物」改为两层 —— ①「运行预览」（主按钮，浏览器里直接跑起来）②「打包下载」（满意后再点）。构建流水线不变（仍会自动打 zip），变的是**用户看到的顺序**。
- **产物在线运行 `server/preview.cjs`**：独立端口（`JAI_PREVIEW_PORT`，默认 3103）只读托管；数据源是**项目仓库的 tag**（`filesAtTag`，纯 JS 读 blob）——交付 zip 有 72h TTL、磁盘工作目录每版被覆盖，只有仓库标签长期可靠；材料化到 `<DATA_DIR>/preview-cache/<projectId>/<version>/`（30 分钟 TTL + 每小时清理）。
- **安全边界靠端口，不靠 iframe 属性**：端口不同即 origin 不同 → AI 生成的 JS 读不到主站的 localStorage / token；弹窗 iframe 再加 `sandbox`（不给 top-navigation）兜一层。响应头 `connect-src 'self'` 禁外带、`object-src 'none'`、`base-uri 'self'`，路径穿越拦截，只允许 GET/HEAD。
- **票据鉴权**：主站签 6h HMAC 票据（`GET /api/build/:id/preview`，需登录 + 归属校验，支持 `?version=` 回看历史版本），预览进程只验签读文件、不吃主站 Cookie。`runtime=node` 的项目直接拒绝（静态托管跑不了 `server.js`）。
- **「打包」在下载那一刻保证**：`/api/build/:id/download` 发现 zip 已被 GC 清理时，从项目仓库的 tag **现场重建**（`build.rebuildPackage`，补写 `DEPLOY.md` + `RELEASES.md`）→ 不再出现「三天后点下载 404」。
- **顺带解决部署手册 §14 已知限制 #1**：旧「沙箱预览链接固定 `http://localhost:<port>`、远程用户打不开」不再适用于在线运行 —— 新接口按请求头主机名拼地址，生产 https 用 `JAI_PREVIEW_PUBLIC_URL` 指向反代地址。
- 回归：`QA/tests/preview-verify.cjs` 13 项（材料化白名单 / 缓存幂等 / 票据篡改被拒 / 默认首页 / MIME / 404 / 403 / POST 405 / 路径穿越）。

### 变更 · 用户端首页右栏（2026-10-27）

- **「版本记录」面板移除**（用户要求）：右栏回到「版本标识 → 项目描述 → 交付物 → 版本评论」四段，版本切换交给中栏列表。`GET /api/build/:id/repo` 接口保留（中台 / QA 可用），只是用户端不再请求 —— 上文 A30 提到的「版本记录面板」自本条起不再存在。
- **栏位不透明度支持第三栏**：`users.detail_opacity`（0-100，空 = 100）→「界面背景」弹窗的「栏位不透明度」从两行变三行（我的项目栏 / 版本栏 / 版本详情栏）；右栏不再自铺实色，问答面板 `bare` 模式也改为透明，避免调低后「这块透、那块实」。
- **工作流卡片标题自动换行**：长名字（如「示例: 客户 Onboarding 自动提醒」）由单行截断改为最多两行（`-webkit-line-clamp: 2`）+ 固定两行高度，卡片网格内标题 / 形态标签 / 描述的起点仍对齐。


### 修复

- **首页右栏顶部出现两条平行分隔线**：版本标识后与「项目描述」前各有一条 `Divider`，中间夹着「仓库版本线」区块；该版本没有仓库信息时区块整块不渲染 → 两条线挨在一起。上一条改为跟随区块条件渲染（2026-10-27）。
- **多文件交付 zip 永不被 GC 回收**：zip 落在 `GEN_ROOT`（GC 只扫 `<deliverRoot>/<taskId>/` 目录）→ 磁盘只涨不落；现统一落 `DELIVER_ROOT/<taskId>/`，删除项目时连目录一起清。
- **多实例部署时产物目录不隔离**：`build-orchestrator.cjs` 三处硬编码 `os.tmpdir()` 绕过 `paths.cjs` → 同一台机两套实例的同名任务互相覆盖产物；现统一走 `GEN_ROOT` / `DELIVER_ROOT`（由 `JAI_GEN_ROOT` / `JAI_DELIVER_ROOT` 注入）。
- **同项目防互踩检查误伤正常迭代**：仓库化后 `projectId` 跨版本恒定，原检查把「上一版待验收（READY_FOR_REVIEW）」也算作活跃 → 任何项目都无法迭代/重试；现只拦「同时在跑」的构建（`BUILDING` / `TESTING` / `PACKAGING`）。
- **GC 可能误删全部项目仓库**：`<GEN_ROOT>/repos/` 是所有项目共用的父目录，原按 `GEN_ROOT` 顶层目录清理会一次清空所有项目的版本历史；现改为逐个项目目录清理。
- 中台全站被「空菜单清单」锁死（2026-10-25）：实例未挂套餐且 `menu_keys` 为空时，终端 `buildConfigPayload` 下发 `menus: []`，实例侧把它当「终端接管且启用 0 个菜单」写进 `terminal:menu_keys` → `effectiveConsoleMenus()` 返回空 → 中台**所有** `requireMenu` 403（界面报「该功能未在终端平台启用（workflows）」、工作流列表空白 —— 连「从市场下载的工作流」也就看不到）。改为：终端对「无套餐 + 无 `menu_keys`」下发 `null`（= 不接管），实例侧把空清单/`null` 一律按「未接管」处理（清标记、回落全量白名单）；同时 `terminal:config_source` 只由「菜单接管 / 菜单顺序下发」设置，未接管时中台「菜单配置」保持可编辑。回归：`QA/tests/menu-empty-guard-verify.cjs` 11 项、`QA/terminal/tests/menu-empty-payload-verify.cjs` 6 项。
- 用户端「重新连接 AI」按钮在 AI 失败时**永不出现**（按钮条件叠了 `!pending`，而失败时题目被还原）；`shared/api` 请求支持**可选超时**（默认不超时，用户端 `/chat` 传 90s）
- 项目型工作流**不按输入语言**提问/输出：语言行补进 C1 出题、追问、需求摘要、需求书正文、C5 产物（共 9 处）
- 中台 Skill 页**双分页器**（`CrudPage` 内部已有 `PagedList`，children 又包一层）+ **「未分组」计数恒 0**（应按 `group_id IS NULL` 统计）
- `upsertSkill` 播种调用点漏传 `group_id` → 参数错位 → **空库首次启动直接抛错**
- 终端「内容库」列顺序与「模式」列英文 key（改「形态」中文）；`start-jai-work.*` / `start-terminal.*` 删除（功能 100% 被 `start-all --only=` 覆盖），官网（5182）补进一键启动
- **实例品牌图（中台 Logo / 登录背景 / 用户端 Logo 与背景 / 邮件 Banner 与 Logo）改为「随配置下发到实例本地」**（`<instances>/<id>/data/uploads/`）并下发**相对路径** `/api/uploads/<file>`。此前下发**终端绝对地址**：终端未配 `JAI_TERM_PUBLIC_URL` 时写成回环地址（指向客户端自己的端口 + https 页面加载 http 图属混合内容被阻断），配了正确域名也会被实例站点 CSP `img-src 'self'` 拦掉 —— 两条路都是图裂。现在同源取图，**实例交付给客户后不再依赖终端可达**；邮件侧改为内嵌 data URI。远程部署场景由实例侧主动从终端拉图（`ensureLocalImage`，每次心跳幂等重试）。
- **远程部署安装命令不再可能指向回环地址**：`JAI_TERM_PUBLIC_URL` 漏配时按**请求头**兜底推导终端对外地址（此前会生成 `curl -fsSL http://127.0.0.1:3200/install.sh` —— 在目标机上指向它自己，必然失败）。
- **终端改品牌后，实例本地的旧品牌图自动清理**（只保留当前引用的那一份）—— 判据：`brand-*` 命名 + 不在当前引用 + 终端侧仍有同名文件（故不会误删实例自己上传的图）。
- **知识库支持分组**（终端 + 中台各自独立）：中台「知识库」页新增左栏分组与列表「调整分组」（与工作流 / Skill 同款批量交互）+ 列表「分组」列；终端「内容库 → 知识库」tab 放开分组与批量调整分组（沿用终端自己的批量模式）。分组为**纯组织维度**，不影响知识库的挂载 / 授权 / 分发。顺带修复终端内容库各分组**条目数一直显示 0** 的问题。
- **终端「实例管理」新增「部署方式」列**：**本地部署**（实例与终端同机，终端直接管理）/ **远程部署**（目标机持引导令牌接入，终端不持有目标机凭据）。
- **内容分发改为「按记录撤回」**：内容列表的「撤回」按钮移除（只保留分发/编辑/删除）；撤回移到「分发记录」tab，一次只撤**一条记录**（内容 × 目标；分组目标则摘除其展开到的全部实例）。仅从实例期望配置里摘除，不删实例本地内容。
- **分发目标存在性校验**：分发到不存在或已删除的分组 / 实例（含软删实例）现在直接报错，不再静默写库 —— 堵住「显示已分发、实例收不到」的分发黑洞。
- **分发记录标识「目标已删除」**：目标被删后，记录里显示「xxx（已删除）」，同时去掉该记录的撤回按钮（撤了也没对象）。
- **中台菜单顺序改为终端统一配置**：终端「套餐管理」页「新增套餐」旁新增「调整中台菜单」——上移/下移调整中台侧边栏菜单顺序，**全局一套、所有实例共用、与套餐无关**；保存后随配置下发到所有实例（实例中台原入口保持只读）。
- **修复邮件配置的「迟到播种」**：邮件服务配置本就只在实例首次接入时继承一次（之后不跟随终端）；修复了「新建实例时终端尚未配置邮件 → 之后被心跳补带上」的边界，现在首次交互即固化，后续修改不影响已有实例。
- **内容分发落地改为「与自建无差别」**：终端推送的工作流 / Skill / 知识库，实例侧**直接写入本地 `tasks` / `skills` / `knowledge_bases` + `knowledge_docs` 表**，不留来源标识、不做读取时合并；hash 相同的重复推送会跳过（不覆盖实例侧改动），撤回则删除对应数据。
- **分发记录新增「对外地址码」列**：目标列后显示实例的 slug（分组目标与已删目标显示 —）。
- **修复远程部署实例的对外地址**：此前远程实例被推导成 `<slug>.<域名>`（该域名的 DNS 与 nginx 都在终端机器上，指的是终端而不是目标机 → 永远打不开）。现按部署方式分流：**远程实例用目标机上报的 IP + 端口**（`http://<目标机IP>:<appPort>/u`、`http://<目标机IP>:<consolePort>/admin`）。收成唯一入口 `cfg.instanceUrlsOf(row)`，终端列表、「打开用户端/中台」、实例中台的「打开用户端」全部统一走它。

- **交付包（C6）不再依赖系统 `zip` 二进制**：原实现「Windows 走 PowerShell `Compress-Archive`、Linux/macOS 调系统 `zip`」→ 容器基镜像（node:22-alpine）与最小化 Ubuntu **不带 zip**，打包直接 `spawn zip ENOENT`（alpine 连 apt 都没有，`apt install zip` 治不了）。改为**纯 JS（jszip，随 pptxgenjs 装入）**生成，三平台同一条路径、零子进程；条目结构与旧实现一致（相对路径、根即产物内容），中文名文件名按 UTF-8 写入。部署侧 `apt install zip` 步骤已从部署文档移除。
- **远程部署安装脚本被 SPA 回退吞掉**：终端站点 nginx 只反代 `/api/`，目标机执行 `curl -fsSL https://<终端>/install.sh | sudo bash` 时，`/install.sh` 落到 `try_files … /index.html` 返回**终端首页 HTML** → bash 报 `!doctype: No such file or directory` / `html: No such file or directory`。已补 `location = /install.sh` 与 `location = /host-agent.sh`（两者都由 term-server 直接提供，`host-agent.sh` 是 install.sh 内部随后下载的宿主 Agent），`tools/nginx-term.conf` 模板同步补齐。
- **`install.sh`（远程部署）在响应缺字段时静默退出**：解析响应用 `grep -o`，字段缺失时返回非 0，而 `set -euo pipefail` 下**赋值语句本身**就会失败 → 脚本**一个字都不打印就退出**。典型触发是**终端尚未生成发布包**（`releases` 表为空 → `release.code` 为 null），本该出现的「终端尚未登记可交付的发布包，请执行 `node tools/make-release.cjs`」提示被完全吞掉（现象：目标机停在「向终端换取实例身份」后再无输出）。已把解析段包进 `set +e`（缺字段改由后续 `[ -n ... ] || die` 明确报错），并给全部 curl 补 `--connect-timeout --max-time`（无超时的 curl 在跨境链路上会永久挂起且不报错）。
- **远程部署收尾提示重做（面向非技术用户）**：安装完成时**自动识别云平台**（探测各家 metadata 服务）并打印**该云的控制台放行步骤**（腾讯云轻量 / CVM、阿里云轻量 / ECS、华为云、AWS、其他与自建机房的 ufw/firewalld 各一套），识别不出时打印通用版；地址改用**自动探测的公网出口 IP**（原为 `<本机IP>` 占位符，非技术用户照抄必失败）；并自动从 api 日志抓出**中台初始管理员账号与密码**。配套文档 `docs/05-部署与安全/15-远程交付·端口放行指引.md`。

### 破坏性变更

- 中台对外路径 `/jaios/` → `/admin/`、用户端 `/` → `/u/`（**存量实例需重启/重建**才生效）
- 终端「官网配置」的 `is_active` 语义由「启用」改为「首页」；预设入口 `appLogin` / `consoleLogin` 移除（改为统一的 `login`）

---

## v2.1.0 · 2026-10-15

**远程部署与对外交付：终端能把实例装到**别人**的机器上，并一直管得住（授权 + 升级 + 回滚）。**

### 新增 · 远程部署（V2-S1）

- **一次性引导令牌**：7 天有效、库里**只存哈希**、用后即废；重新生成即让旧令牌立即失效
- **反向注册**：目标机执行一行命令 → **出站**换身份（instanceId + 通道密钥 + 授权 + 公钥 + 发布包地址）→ 此后走 V2.0 既有的 Agent 心跳通道
- **发布包**：`tools/make-release.cjs` 生成两类包 —— `code`（代码，约 1 MB，每次升级都传）与 `deps`（依赖，按 `package-lock` 哈希命名，**不变则复用**），各带 `sha256`；打包后**强制校验**包内不含任何密钥（`.secret` / 签名私钥 / 业务库）
- **发布包下载**：`GET /api/agent/release/:file`（HMAC 认证、流式、防目录穿越）
- **目标机安装脚本** `tools/remote/install.sh`：检查依赖 → 令牌换身份 → 下载并校验发布包 → 解压 → 切 `current` 软链 → 生成 compose 与 nginx 配置 → 启动容器 → 安装宿主 Agent
- **终端界面**：实例操作菜单新增「**交付（远程部署）**」—— 生成令牌、一键复制安装命令、展示有效期与公钥指纹、可撤销/重置

### 新增 · 对外交付授权（V2-S2）

- 交付包内容：安装命令 + 令牌有效期 + 公钥指纹 + 目标机要求（Docker / 端口 / 磁盘）
- 授权链路**复用 V2.0**：客户只持公钥；授权随 `bootstrap` 下发，实例首次心跳落盘（`data/license.json` + `data/license.pub`）
- 交付说明文档：`docs/terminal/04-远程交付说明.md`

### 新增 · 实例升级通道（V2-S3）

- **宿主 Agent**（`tools/remote/host-agent.sh` + systemd 单元）：60 秒心跳、上报当前版本 / 容器态 / 磁盘、拉取并执行升级指令。**用 bash 而非 Node**：目标机只要求装 Docker，不额外要求 Node 运行时
- **升级流程**：下载 → `sha256` 校验 → 解压 → 切 `current` 软链 → 重启容器 → 健康检查（最长 60 秒）
- **失败自动回滚**到上一版本（保留最近 2 个版本），并把结果回执终端；**校验失败绝不切版本**
- 终端台账：目标版本 / 实际版本 / 升级记录（含回滚原因与时间）
- 依赖未变时**只传代码包**（约 1 MB），客户升级成本极低

### 变更

- 根 `package.json` 版本 → `2.1.0`
- 终端库新增 `releases` / `upgrade_jobs` 表；`instances` 新增 `deploy_mode` / `bootstrap_hash` / `bootstrap_expires_at` / `bootstrap_used_at` / `host_info_json` / `target_version` / `applied_version` 列（幂等迁移）
- `.gitignore` 新增 `term-server/releases/`（发布包体积大、可随时重建）

### 回归

- 终端 **12 套**（原 10 套 + 新增 `bootstrap-verify` 26 项 / `upgrade-verify` 8 项）+ 业务侧 `route-coverage` / `knowledge` —— 全绿

### 备注

- 目标机**只出站**：不需要公网 IP、不需要开放入站端口；平台**不持有**目标机任何凭据（无 SSH、无密码）
- 升级**不影响**业务数据与授权状态（数据与代码彻底分离：升级只切软链，`instances/<id>/data/` 不动）

---

## v2.0.0 · 2026-10-14

**升级为完整形态：终端 + 中台 + 用户端。**

架构形态由「单实例系统」变为「平台 + 多实例」—— 终端是母体，中台 + 用户端是它生出来、管到期的实例，故为 **MAJOR** 版本。

### 新增 · 终端（管理平台 / 母体）

- **M1 平台骨架**：终端账号登录（独立账号体系 + 限流）、两级分组、实例台账 + 端口分配、母品牌管理（图片上传）、终端前端（复用 `shared/`）、部署资产（systemd + nginx + 备份脚本）
- **M2 实例生成与部署**：实例创建全流程（失败可回滚）、生命周期（启停 / 重启 / 重建）、状态采集、操作审计、驱动层（container 优先 / process 回退）、**启动自愈**；新建实例可指定初始管理员账号 + 密码
- **M3 配置下发**：Agent **出站**通道（注册 / 心跳 / 拉配置 / 回执；HMAC + 时间戳 + nonce 防重放）、期望态对账、菜单下发（实例侧只读）、admin 模板与重置 + 首登强制改密、品牌「只做默认」、心跳健康看板
- **M4 授权与期限**：Ed25519 签发 / 验签（主私钥离线，**不进库 / git / 镜像**）、四态状态机 + **防时钟回拨**、登录双拦（中台 + 用户端）、三态横幅、邮件通知（去重 + 漏发补偿）、续期即时恢复、物理删除（手输实例名确认）
- **附加能力**：套餐（菜单开关 + 3 个单功能 + 四类配额）、对外地址 slug（8 位 Base32 + nginx map 自动化）、邮件品牌样式、品牌「设为默认」固化、终端账号管理
- **回归脚本 8 套**（`QA/jai-work-v2.0/tests/`）：M3 26 / M4 34 / 套餐 44 / 套餐占用 19 / slug 36 / 账号 25 / 邮件品牌 15 / 品牌固化 14 —— 全绿

### 沿用

- **中台 + 用户端**：v1.0.0 的全部能力不变

### 备注

- **未接终端时，实例侧行为与从前完全一致**（Agent 不启动、菜单全量、配额不限）
- 终端与中台 / 用户端**同属本版本**，随同一 tag 发布

---

## v1.0.0 · 2026-10-12

**首版：中台 + 用户端**（无终端管理平台）。

### 新增

- **用户端全流程闭环**：中文对话（真 LLM）→ PRD → 确认 → 生成 → 试跑探测 → 自修复 → 打包 zip → 下载
- **中台 14 项菜单**：工作流 / Skill / 知识库 / 用户与用户分组 / 任务 / 模型 / 敏感词 / 公告 / 工单 / 中台账号 / 品牌 / 邮件服务 / 存储 / 统计
- **用户分组与工作流授权**（B15）：`user_groups` 树 + 按分组授权（向下穿透）
- **知识库**（B13）：与 Skill 并列的工作流挂载维度（Skill 管「怎么做」、知识库管「依据什么」）
- **AI 辅助配置**：工作流配置 AI 优化、Skill 草稿生成（可自动创建所需 Skill）
- **增量迭代**（A11/C7）：`iterate` 工作流 + 迭代题组 + 版本历史
- **AI 测试通道**：以 AI 测试组真实账号跑用户端流程，产物落该账号「我的项目」
- **可配置工作流框架**：固定骨架 + 四个配置面（输入方式 / 提示词 / Skill / 产出物形态）；需求澄清可配置（`clarify.required` + min/max 轮数）
- **工单系统**（客服智能体 / 自动回复 / 摘要邮件）、**公告**（富文本 + 定向 + 撤回）、**SSE** 事件推送
- **邮件**：模板多语言（zh/en）+ 品牌样式；全站本地时区显示
- **安全加固**：凭证 AES-256-GCM 加密、端点限流、构建并发闸门、Token 滑动续期、CSP、产物安全扫描（C10）
- **稳定性**：僵尸任务自检、失败任务就地重试、产物 GC（TTL 72h / 配额 1024MB）

### 授权与数据影响

- 生产部署：**2026-10-04** 上线腾讯云（`<prod-ip>`），形态 = 单端口 IP 直访（用户端 `/`、中台 `/jaios/`、后端 3101 仅内网）
- 数据库：SQLite 单库（WAL）；`.secret`（BYOK / SMTP / 平台模型 Key 的 AES 主密钥）**必须备份**
