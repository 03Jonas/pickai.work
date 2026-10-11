# JAI-work 仓库

**JAI-work**：AI 自动编程平台 —— 普通人用中文对话 → AI 产出 PRD → 确认后全自动开发 → 自动测试 → 打包 → 私有化部署交付。

> 当前版本：**jai-work v1.0**（本次开发的正式版，可直接部署到服务器）。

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
│   └── jai-work-v1.0/             # 归档层 · v1.0 产品文档（发布后冻结）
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
│       └── 99-归档/               #   ⛔ 已废弃的技术路线 + 已砍功能 + 过时方案（不是待办）
├── QA/
│   └── jai-work-v1.0/             # 归档层 · v1.0 测试与缺陷（发布后冻结）
│       ├── tests/                 #   测试用例 + fixtures/ + screenshots/ + artifacts/（gitignore）＋ tests/99-归档/（废弃用例）
│       ├── tools/                 #   check-i18n / scan-undefined-refs 等扫描工具（＋99-归档/ 一次性脚本，勿执行）
│       └── bugs/                  #   BUGS.md 缺陷清单
├── jai-work-v1.0/                   # 代码层 · v1.0 正式版完整源代码（可直接部署）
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
├── .gitignore
└── README.md                      # 本文件（目录规范权威源）
```

### 存放边界（判断规则）

| 问题 | 去向 |
|---|---|
| 这份文档/记录**属于某个版本**？ | → `docs/jai-work-vX/` 或 `QA/jai-work-vX/` |
| 是**跟随某段代码活着**的说明？ | → 留在 `jai-work-v1.0/` 代码目录内 |
| 多个版本/产品**都要复用**？ | → `common/` |
| 是**运行本仓库的动作**（起服务/清端口/跑测试/部署）？ | → `.tools/` |
| 仓库级元配置（.gitignore/README）？ | → 仓库根 |

**兜底**：先问「它属于哪个版本？」——答得出 → `docs`/`QA` 对应版本目录；答不出（全版本通用）→ `common` 或 `.tools`；是代码的一部分 → 留在 `jai-work-v1.0/` 内。

### 版本管理机制

**代码随版本目录归档**（交付物级隔离）：

- **代码**：每个正式版本一份完整代码目录（`jai-work-v1.0/` 为当前正式版，可直接部署）；该版本停更后目录**冻结为档案**，线上缺陷修复直接改对应版本目录并重新部署，不改动其他版本。
- **文档/测试**：与代码版本一一对应归档（`docs/jai-work-v1.0/`、`QA/jai-work-v1.0/`），发布后**冻结**（线上缺陷修复记录仍追加进该版本 `bugs/BUGS.md`）。
- **git 配合**：目录名即版本号；tag 仅作发布节点标记（如 `release-v1.0`），不承担版本区分职责。

> 取舍说明：代码按版本目录归档意味着多版本并存时需各自维护。适合"版本交付物自包含、可整体回滚、部署即所选目录"的场景；若未来多版本并行开发成本过高，可退回"单份代码 + git tag"，届时仅调整本节即可，目录规范其他部分不变。

### 新增版本（如 v2.0）步骤

1. 冻结 v1.0：`docs/jai-work-v1.0/`、`QA/jai-work-v1.0/`、`jai-work-v1.0/` 不再改动（线上修复除外），打 `git tag release-v1.0`。
2. 复制演进：`cp -r jai-work-v1.0 jai-work-v2.0` 作为 v2.0 开发基线；同步新建 `docs/jai-work-v2.0/`、`QA/jai-work-v2.0/`（结构与 v1.0 完全一致）。
3. 开发期文档与测试直接写入 v2.0 目录；v2.0 部署上线后同样冻结并打 `git tag release-v2.0`。查历史翻 v1.0，看当前进 v2.0。

---

## 常用命令

```bash
# 本地一键启动三端（后端 3101 / 用户端 5175 / 中台 5180，中台登录 admin / <weak-default-pwd>）
cd jai-work-v1.0 && node start-jai-work.cjs
# 或直接双击 start-jai-work.bat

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

## 产品与设计文档入口

> **先读 `docs/jai-work-v1.0/06-开发任务表/06-开发任务表.md`** —— 它是全项目唯一权威任务源，
> 含「文档地图」（每份文档是现行/历史/废弃）+「任务全景矩阵」（功能清单逐条落地状态）+「待办」。

- **任务与进度**（权威） → `docs/jai-work-v1.0/06-开发任务表/06-开发任务表.md`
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
