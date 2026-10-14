# JAI-work 仓库

**JAI-work**：AI 自动编程平台 —— 普通人用中文对话 → AI 产出 PRD → 确认后全自动开发 → 自动测试 → 打包 → 私有化部署交付。

> **产品形态（2026-10-14 澄清）**：**JAI-work 是一个产品，由三部分组成** ——
>
> | 组成 | 目录（目标形态） | 角色 |
> |---|---|---|
> | **终端**（管理平台） | `terminal/` | **母体**：怎么造 / 发给谁 / 能用到几号（实例台账、配置下发、授权与期限） |
> | **中台** | `console/` | 管理端：工作流 / Skill / 知识库 / 用户 / 任务 / 工单… |
> | **用户端** | `app/` | 使用端：对话 → PRD → 生成 → 交付 |
>
> 三者**同属一个版本**、随同一个 tag 发布 —— **不存在"不同端不同版本"**。当前版本 **v2.0.0**。
> ⚠️ 代码目录仍是历史遗留的两个（`jai-work-v1.0/` = 中台 + 用户端 + 后端；`jai-work-v2.0/` = 终端），**目录名不代表版本**，详见 `docs/版本管理与发布方案.md`。
>
> 文档入口：中台/用户端 → `docs/jai-work-v1.0/`；终端 → `docs/jai-work-v2.0/`。

---

## 目录组织规范（权威源 · v1.0 起生效）

本仓库采用**三层结构**：公共层（与版本无关）／代码层（按版本归档）／归档层（文档与测试按版本沉淀）。

### 目录树

```
仓库根/
├── .tools/                        # 公共层 · 运行工具脚本与配置（start-dev/kill-ports/run-tests…）
│   └── deploy-ubuntu/             #   Ubuntu 生产部署包（Nginx 反代 / systemd 守护 / certbot HTTPS）
├── common/                        # 公共层 · 跨版本跨产品共享的模板与配置
├── docs/
│   ├── jai-work-v1.0/             # 归档层 · v1.0 产品文档（发布后冻结）
│       ├── 01-业务需求/           #   PRD、功能清单、战略定盘、双端落地计划、S1.4 验收报告
│       ├── 02-原型说明/           #   对话脚本、应用模板骨架、流程内核
│       ├── 03-指标定义/           #   平台指标（待补，见 06 任务表 P3-1）
│       ├── 04-技术方案/           #   C1 Prompt、C2 实现方案、MVP 管线方案
│       ├── 05-交接文档/           #   换机 Checklist + 硬规范（10-03 补记 T15/T16）
│       ├── 06-开发任务表/         #   ★ 全项目唯一权威任务源（任务全景矩阵 + 待办）
│       ├── 07-LLM生成闭环-技术方案/  # P1 闭环设计（⚠️ D3 已废弃，见 99-归档）
│       ├── 08-法务文档/           #   用户协议、个人信息保护政策
│       ├── 09-工作流v2/           #   工作流模块设计（模式列表/节点编辑器/Skill 仓库）
│       ├── 10-部署操作手册/       #   ★ 生产部署逐步手册（Ubuntu + Nginx + systemd + HTTPS + 备份/升级/排障）
│       ├── 11-安全审计/           #   安全风险评估与整改 + 企业级安全建设方案（对标等保 2.0 三级）
│       ├── 12-继续迭代/           #   已交付项目的增量迭代工作流（提示词与流程规格）
│       ├── 13-可配置工作流框架/    #   ★ 固定骨架 + 四个配置面（输入方式/提示词/Skill/产出物形态）
│       ├── 14-知识库功能设计/      #   ★ B13 知识库（业务资料集，与 Skill 并列的工作流挂载维度）
│       ├── 15-用户分组与工作流授权/ #   ★ B15 用户分组（组织维度）+ 工作流按分组授权（企业内部办公场景）
│       ├── 16-公共组件收编/        #   公共组件收编（跨端 UI + 端内重复组件/常量）：A1/A2/B1–B4 已落地（2026-10-03）
│       ├── 17-设计规范/           #   ★ 视觉/交互/组件/代码/文档规范（从现网代码反向沉淀）
│       ├── 18-对外资料/           #   平台介绍 V2.1 / 操作 QA V2.0 / 销售话术 V2.1（2026-10-07）
│       ├── 19-优化评估/           #   2026-10-07 全项目体检（按 ROI 排序）
│       ├── 20-QA回归/             #   T15/T16 批次回归脚本与报告（2026-10-11）
│       └── 99-归档/               #   ⛔ 已废弃的技术路线 + 已砍功能 + 过时方案（不是待办）
│   └── jai-work-v2.0/             # 归档层 · V2.0 文档（终端管理平台）
│       ├── 01-设计说明/           #   ★ V2.0 唯一设计基线 + 对外地址方案（子域名，2026-10-14 定案）
│       └── 02-开发任务表/         #   ★ V2.0 唯一权威任务源（M1–M4 已完成）
├── QA/
│   ├── jai-work-v1.0/             # 归档层 · v1.0 测试与缺陷（发布后冻结）
│       ├── tests/                 #   测试用例 + fixtures/ + screenshots/ + artifacts/（gitignore）＋ tests/99-归档/（废弃用例）
│       ├── tools/                 #   check-i18n / scan-undefined-refs 等扫描工具（＋99-归档/ 一次性脚本，勿执行）
│       └── bugs/                  #   BUGS.md 缺陷清单
│   └── jai-work-v2.0/             # 归档层 · V2.0 测试（终端平台回归脚本）
│       ├── tests/                 #   m3-agent / m4-license / package / pkg-instances / slug / term-accounts / mail-brand / brand-default（可复跑）
│       └── tools/99-归档/         #   一次性探针脚本（勿执行）
├── jai-work-v1.0/                   # 代码层 · v1.0 正式版完整源代码（可直接部署 · = 实例形态）
│   ├── server/                    #   共享后端（3101）：C1 对话 / build 编排 / SQLite 落库 / 鉴权 / 中台 API
│   │                              #   ＋ 生产加固：凭证加密（keyvault）/ 端点限流（rate-limit）/ WAL / 并发闸门
│   ├── app/                       #   用户端前端（5175）：向导 / 对话 / PRD 确认 / 构建进度
│   ├── console/                   #   业务中台前端（5180）：工作流 / Skill / 知识库 / 用户与用户分组 / 任务 / 模型 / 敏感词
│   ├── shared/                    #   ★ 前端公共层（app 与 console 共用）：i18n/theme/api 工厂 + 组件 + hooks
│   ├── engines/                   #   c2-prd / c3-build（沙箱与配色；脚手架构建路径已于 2026-10-02 移除）/ c4-docker / c5-generate / artifacts（产出物注册表 + 生成/校验/交付）/ security-scan（C10 产物安全扫描）；CommonJS，零框架依赖
│   │                              #   c5-generate 支持 runtime：static（静态站）/ node（带后端，package.json + server.js）
│   │                              #   生成规范与结构参考 = Skill（领域知识包）+ 知识库（参考资料），**无预设模板约束**（scaffolds/ 已删）
│   │   └── sandbox/               #     ★ 统一沙箱接口：Docker 可用走容器，否则自动降级简式沙箱
│   ├── tools/                     #   ★ 运维脚本：clear-test-data.cjs（清测试数据，自带备份/dry-run/不碰配置表）
│   ├── start-jai-work.cjs         #   本地一键启动（同时拉起三端，Ctrl+C 全停）
│   └── start-jai-work.bat
├── jai-work-v2.0/                   # 代码层 · V2.0 终端管理平台（母体；独立进程 / 独立库 / 独立前端）
│   ├── term-server/               #   终端后端（3200）：账号 / 分组 / 实例台账 / 品牌 / 配置下发 / 授权签发 / 邮件通知
│   │   ├── keys/                  #   ⚠️ Ed25519 签发主私钥（600，**不进 git / 镜像**）
│   │   ├── instances/             #   ⚠️ 实例运行时目录（库 / 授权 / PID / 日志，**不入库**）
│   │   ├── drivers/               #   驱动层：container 优先 / process 回退
│   │   └── assets/                #   内置默认图片（品牌 logo / 壁纸）
│   ├── terminal/                  #   终端前端（5181）：Vite5 + React18 + MUI5，经 alias 复用 v1.0 的 shared/
│   ├── tools/                     #   部署资产（systemd 单元 + nginx + 备份脚本 + 部署说明）
│   └── start-terminal.cjs / .bat  #   终端平台一键启动
├── start-all.cjs                  # ★ 全项目一键启动（v1.0 三端 + v2.0 终端，共 5 个服务；支持 --only/--open/--check）
├── start-all.bat                  #   双击入口（等价 start-all.cjs；零绝对路径）
├── CHANGELOG.md                   # ★ 变更记录（按 tag 分节，发布时必追加）
├── .gitignore
└── README.md                      # 本文件（目录规范权威源）
```

### 存放边界（判断规则）

| 问题 | 去向 |
|---|---|
| 这份文档/记录**属于某个版本**？ | → `docs/jai-work-vX/` 或 `QA/jai-work-vX/` |
| 是**跟随某段代码活着**的说明？ | → 留在 `jai-work-v1.0/` 或 `jai-work-v2.0/` 代码目录内 |
| 多个版本/产品**都要复用**？ | → `common/` |
| 是**运行本仓库的动作**（起服务/清端口/跑测试/部署）？ | → `.tools/` |
| 仓库级元配置（.gitignore/README）？ | → 仓库根 |

**兜底**：先问「它属于哪个版本？」——答得出 → `docs`/`QA` 对应版本目录；答不出（全版本通用）→ `common` 或 `.tools`；是代码的一部分 → 留在 `jai-work-v1.0/` 内。

### 版本管理机制

**一个产品、单一版本序列；版本按 git tag 分**（2026-10-14 修正，原「代码随版本目录归档」已废弃）：

- **产品形态**：**JAI-work 是一个产品，由三部分组成** —— **终端**（管理平台 / 母体）+ **中台** + **用户端**。三者**同属一个版本**，**不存在"不同端不同版本"**。
- **目录（目标形态）**：按**职责**划分 —— `terminal/`（终端）、`console/`（中台）、`app/`（用户端）、`server/`（后端）、`shared/`（共享前端层），**目录名不含版本含义**。
  - ⚠️ **现状（历史遗留）**：代码仍按版本分在两个目录 —— `jai-work-v1.0/`（中台 + 用户端 + 后端）与 `jai-work-v2.0/`（终端）。目录名中的 `vX.Y` **不代表版本序列**，只是历史代号；平铺方案见 `docs/版本管理与发布方案.md` §4 阶段 2。
  - ⚠️ **V2.0 的例外（2026-10-12 决策）**：`jai-work-v2.0/` **只装终端管理平台**（`terminal/` + `term-server/` + `tools/`）；业务代码（`app`/`console`/`server`）**继续留在 `jai-work-v1.0/`**，不复制、不搬移 —— 它是终端平台生出来的「实例形态」，两侧同处一个 git 仓库、共享 `shared/`。因此 `jai-work-v1.0/` 在维护模式下**仍会因 V2.0 需要而改动**（如 M2 的 `server/paths.cjs` 多实例隔离改造）。
- **文档/测试**：与产品目录对应（`docs/jai-work-vX/`、`QA/jai-work-vX/`）。
- **版本标记**：**单一版本序列**，由 git tag 标记 —— `v1.0.0` / `v2.0.0` / `v2.1.0`…（覆盖 **终端 + 中台 + 用户端** 整体）。
  ⛔ **已停用「复制目录当版本」**：原做法（`cp -r jai-work-v1.0 jai-work-v2.0`）会导致同一 bug 改 N 处、目录名承载版本号、命名撞车、"冻结"名不副实 —— 2026-10-14 废弃。
- **发布**：在 `main` 上开发 → 发布时打 tag → **部署按 tag 切**（不再"打包上传覆盖"）。
- **线上修复**：从对应 tag 拉临时 `hotfix/*` 分支 → 修 → 打 patch tag → 合回 `main`。
- **同时跑两个版本**（本机对照）：`git worktree add ../old v1.0.0`（比复制目录干净）。

> **完整方案**（命名 / 迁移步骤 / 5 套对外交付准备）→ `docs/版本管理与发布方案.md`

### 已发布版本（tag）

| tag | 形态 | 说明 |
| --- | --- | --- |
| `v1.0.0` | 中台 + 用户端 | 首版（2026-10-12 冻结形态；首次上生产 2026-10-04）。检出即得**无终端**的旧形态 |
| `v2.0.0` | **终端 + 中台 + 用户端** | 完整形态（2026-10-14）。终端 M1–M4 全部完成（33 项）+ 套餐 / slug / 邮件品牌 / 品牌固化 / 账号管理 + 回归脚本 8 套 |

**下一个**：`v2.1.0` = 远程独立部署 + 升级通道（原 2.5 阶段）。

```bash
git tag -l -n1                          # 列出全部版本
git checkout v1.0.0                     # 切到某版本（临时查看）
git worktree add ../old v1.0.0          # 本机并行跑两个版本
```

### 新增端 / 模块、出新版本时怎么做

**情形 A · 新增一个「端 / 模块」**（如将来加移动端）

1. 在仓库根新建该端目录 —— **按职责命名，不要用版本号命名**
2. 同步补 `docs/`、`QA/` 下对应位置
3. **不打独立 tag** —— 它与终端 / 中台 / 用户端**同属一个版本**，随下一个版本号一起发布
4. 在本文目录树与「产品与设计文档入口」登记

**情形 B · 出「新版本」**（如 v2.1.0）

1. ⛔ **不要复制目录** —— 直接在原目录继续改
2. 提交到 `main` → 发布时打 tag（`v2.1.0`）+ 在 `CHANGELOG.md` 追加一条
3. 需要给老版本出补丁 → 从老 tag 拉临时 `hotfix/*` 分支，修完打 patch tag 并合回 `main`
4. 需要本机同时跑两版 → `git worktree add ../old v1.0.0`

> **历史记录（2026-10-12 建立终端时）**：当时按「冻结旧版 + 复制演进」开工，但第 2 步（`cp -r`）被用户拍板改为「终端与业务代码分目录并存」—— `jai-work-v2.0/` 只装终端，中台 / 用户端代码原地留在 `jai-work-v1.0/`。该做法已于 2026-10-14 连同「复制目录当版本」一并废弃，改为 tag 管理。

---

## 常用命令

```bash
# ★ 一键启动整个项目（仓库根：v1.0 三端 + v2.0 终端平台，共 5 个服务；Ctrl+C 全部停止）
node start-all.cjs
# 或直接双击 start-all.bat
#   --only=v1 / --only=v2   只起其中一侧
#   --open                  起完自动打开浏览器（v1 → 用户端，v2 → 终端前端）
#   --check                 只做前置检查并打印启动计划，不真正启动
# 路径全部相对本文件，无绝对路径 → 多设备/多盘符直接可用

# 本地一键启动三端（后端 3101 / 用户端 5175 / 中台 5180，中台登录 admin / <weak-default-pwd>）
cd jai-work-v1.0 && node start-jai-work.cjs
# 或直接双击 start-jai-work.bat

# 本地一键启动终端管理平台（V2.0：终端后端 3200 / 终端前端 5181）
cd jai-work-v2.0 && node start-terminal.cjs
# 或直接双击 start-terminal.bat

# V2.0 终端平台回归（纯终端侧、秒级可复跑；含真机端到端）
node QA/jai-work-v2.0/tests/m3-agent-verify.cjs        # M3 配置下发（26 项）
node QA/jai-work-v2.0/tests/m4-license-verify.cjs      # M4 授权与期限（34 项）
node QA/jai-work-v2.0/tests/package-verify.cjs         # 套餐权限与配额（44 项）
node QA/jai-work-v2.0/tests/pkg-instances-verify.cjs   # 套餐占用/停用守卫（19 项）
node QA/jai-work-v2.0/tests/slug-verify.cjs            # slug 规则（36 项）
node QA/jai-work-v2.0/tests/term-accounts-verify.cjs   # 终端账号管理（25 项）
node QA/jai-work-v2.0/tests/mail-brand-verify.cjs      # 邮件品牌样式（15 项）
node QA/jai-work-v2.0/tests/brand-default-verify.cjs   # 品牌默认固化（14 项）

# 跑某套测试（模块级，独立可跑）
node QA/jai-work-v1.0/tests/knowledge.test.js     # 知识库（B13）
node QA/jai-work-v1.0/tests/c5-pipeline.test.js   # LLM 生成闭环

# i18n key 对齐校验（五语 zh/en/th/ms/fr，自动发现语言文件）
node QA/jai-work-v1.0/tools/check-i18n.mjs

# 前端构建校验（改完前端跑一遍，两端各自 build）
cd jai-work-v1.0/console && npm run build
cd jai-work-v1.0/app && npm run build

# 清理沙箱残留进程（3001-3999）
# 见 .tools/（待固化为脚本）

# 清测试/演示数据（备份 + dry-run + 不碰配置表；执行后需重启 3101）
node jai-work-v1.0/tools/clear-test-data.cjs --dry-run   # 先预览
node jai-work-v1.0/tools/clear-test-data.cjs --yes       # 确认清空
#   详见 docs/jai-work-v1.0/10-部署操作手册/10-部署操作手册.md §11.1

# 生产部署（Ubuntu）：照 docs/jai-work-v1.0/10-部署操作手册/10-部署操作手册.md 走
#   （配置文件实体在 .tools/deploy-ubuntu/：Nginx + systemd + certbot HTTPS）
```

### 环境变量（部署时按需设置，均有本地开发默认值）

| 变量 | 默认 | 说明 |
|---|---|---|
| `JAI_SERVER_PORT` | `3101` | 共享后端端口 |
| **`NODE_ENV`** | 无 | **生产必须设 `production`**（等价 `JAI_PROD=1`）：① 种子口令不回落 `<weak-default-pwd>`；② CORS 不信 localhost；③ 3101 只绑回环。缺了它 = 生产按开发语义跑（安全复审 2026-10-11 H-A） |
| `JAI_BIND` | 生产 `127.0.0.1` / 开发 `0.0.0.0` | 后端监听地址；默认生产只绑回环，避免安全组误放行时绕过 Nginx |
| `JAI_ADMIN_USER` / `JAI_ADMIN_PASS` | `admin` / `<weak-default-pwd>` | 种子管理员（仅 users 表为空时创建；生产部署务必覆盖。占位符或留空 → 随机生成并打印，**绝不回落 `<weak-default-pwd>`**） |
| `JAI_CORS_ORIGINS` | 本地 5175/5180 | 额外允许的跨域来源，逗号分隔 |
| `JAI_DEMO_DELAY` | 开 | 设为 `0` 关闭构建阶段间演示等待（测试/CI/真实交付提速） |
| `JAI_MAX_CONCURRENT_BUILDS` | `2` | 并发构建上限，超出的任务排队（防打爆 CPU/内存/LLM 配额） |
| `JAI_TRUST_PROXY` | 关 | 走 Nginx 反代时设 `1`，按真实客户端 IP 限流；直连务必保持关闭（防伪造 XFF 绕过限流） |
| `JAI_PROD` | 关 | 设 `1` 等价生产模式（见上，与 `NODE_ENV=production` 二者其一必设） |
| `JAI_ALLOW_PRIVATE_LLM` | 关 | 设 `1` 允许 BYOK 的 API 地址指向内网（默认关闭以防 SSRF）；仅自建内网网关时开启 |

**V2.0 · 终端平台侧**（`term-server`，生产在 systemd 单元里设）

| 变量 | 默认 | 说明 |
|---|---|---|
| `JAI_TERM_PORT` | `3200` | 终端后端端口 |
| `JAI_TERM_PUBLIC_URL` | `http://127.0.0.1:3200` | 终端平台自身对外地址（供实例 Agent 心跳与品牌图绝对地址使用；生产务必设为 `https://super.<域名>`） |
| `JAI_PUBLIC_DOMAIN` | 无 | **对外地址方案的业务域名**（如 `example.com`）→ 实例对外地址 = `https://<slug>.<域名>`；未设置则终端不生成 nginx 映射、界面提示「未配置域名」 |

**V2.0 · 实例侧**（由终端平台在部署时注入，**无需手工设置**）

| 变量 | 说明 |
|---|---|
| `JAI_DATA_DIR` | 实例数据根目录（库 / 上传 / `.secret`）；**不设时行为与改造前完全一致**（仍是 `server/data`）→ 对既有部署零影响 |
| `JAI_DELIVER_ROOT` / `JAI_GEN_ROOT` | 沙箱与交付产物根目录；多实例部署必须由终端注入隔离路径（否则同名任务互相覆盖产物） |
| `JAI_TERMINAL_URL` / `JAI_INSTANCE_ID` / `JAI_CHANNEL_KEY` | Agent 出站通道（注册 / 心跳 / 拉配置）；**未设 `JAI_TERMINAL_URL` 则 Agent 不启动** → 独立部署零影响 |
| `JAI_ADMIN_USER` / `JAI_ADMIN_PASS` | 实例初始管理员（终端新建实例时填写并注入，**不落盘**；实例侧仅在账号表为空时播种） |

## 产品与设计文档入口

> **v1.0 先读 `docs/jai-work-v1.0/06-开发任务表/06-开发任务表.md`** —— v1.0 唯一权威任务源（2026-10-12 起冻结为维护模式：只修 bug，不加功能）。
> **V2.0 先读 `docs/jai-work-v2.0/02-开发任务表/02-开发任务表（V2.0）.md`** —— V2.0 唯一权威任务源，设计基线见同版本 `01-设计说明/`。

### v1.0（业务系统 = 实例形态）

- **任务与进度**（权威 · 已冻结维护模式） → `docs/jai-work-v1.0/06-开发任务表/06-开发任务表.md`
- 产品战略与 PRD → `docs/jai-work-v1.0/01-业务需求/`
- 对话脚本与骨架 → `docs/jai-work-v1.0/02-原型说明/`
- 技术方案 → `docs/jai-work-v1.0/04-技术方案/`、`docs/jai-work-v1.0/07-LLM生成闭环-技术方案/`、`docs/jai-work-v1.0/09-工作流v2/`
- **可配置工作流框架**（固定骨架 + 四个配置面，**现行**）→ `docs/jai-work-v1.0/13-可配置工作流框架/`
- **知识库**（B13 业务资料集，**现行 · 已实现**）→ `docs/jai-work-v1.0/14-知识库功能设计/`
- 换机交接 / 硬规范 → `docs/jai-work-v1.0/05-交接文档/`
- **🚀 生产部署（逐步操作手册）** → `docs/jai-work-v1.0/10-部署操作手册/`（配置实体见 `.tools/deploy-ubuntu/`）
- 法务文本 → `docs/jai-work-v1.0/08-法务文档/`
- 缺陷清单 → `QA/jai-work-v1.0/bugs/BUGS.md`
- **设计规范**（视觉/交互/组件/代码，**现行**）→ `docs/jai-work-v1.0/17-设计规范/`
- **对外资料**（平台介绍 / 操作 QA / 销售话术，2026-10-07）→ `docs/jai-work-v1.0/18-对外资料/`
- **优化评估**（2026-10-07 全项目体检）→ `docs/jai-work-v1.0/19-优化评估/`
- **公共组件收编**（已实施）→ `docs/jai-work-v1.0/16-公共组件收编/`
- ⛔ **已废弃方案 / 已砍功能** → `docs/jai-work-v1.0/99-归档/`（**不是待办**，别照着做）

### V2.0（终端管理平台 · 母体）

- **★ 设计基线（唯一）** → `docs/jai-work-v2.0/01-设计说明/01-V2.0设计说明.md`（定位 / 架构 / 数据模型 / 套餐 / 授权 / 硬约束）
- **★ 对外地址方案（子域名，2026-10-14 定案）** → `docs/jai-work-v2.0/01-设计说明/02-对外地址方案（子域名）.md`
- **任务与进度**（权威） → `docs/jai-work-v2.0/02-开发任务表/02-开发任务表（V2.0）.md`（M1–M4 已完成，2.5 未开始；§8 变更记录是逐条实现史）
- **部署资产** → `jai-work-v2.0/tools/`（systemd 单元 + nginx + 备份脚本 + `部署说明.md`）
- **回归脚本** → `QA/jai-work-v2.0/tests/`（8 套，纯终端侧、秒级可复跑）
- ⚠️ v1.0 既有硬规范**全部继续适用**（`.cjs` 后缀 / 改 `.cjs` 必重启 / `node:sqlite` 的 `exec()` 不支持参数绑定 / QA 串行 等）
