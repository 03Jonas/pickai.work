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
├── common/                        # 公共层 · 跨版本跨产品共享的模板与配置
├── docs/
│   └── jai-work-v1.0/             # 归档层 · v1.0 产品文档（发布后冻结）
│       ├── 01-业务需求/           #   PRD、功能清单、战略定盘
│       ├── 02-原型说明/           #   对话脚本、应用模板骨架、流程内核
│       ├── 03-指标定义/           #   平台指标（北极星/漏斗/口径）
│       └── 04-技术方案/           #   C1 Prompt、C2 实现方案、MVP 管线
├── QA/
│   └── jai-work-v1.0/             # 归档层 · v1.0 测试与缺陷（发布后冻结）
│       ├── tests/                 #   测试用例 + fixtures/ + screenshots/
│       └── bugs/                  #   BUGS.md 缺陷清单
├── jai-work-v1.0/                   # 代码层 · v1.0 正式版完整源代码（可直接部署）
│   ├── server/                    #   共享后端（3101）：C1 对话 / build 编排 / SQLite 落库 / 鉴权 / 中台 API
│   ├── app/                       #   用户端前端（5175）：向导 / 对话 / PRD 确认 / 构建进度
│   ├── console/                   #   业务中台前端（5180）：用户 / 任务 / 模型配置 / 敏感词管理
│   ├── engines/                   #   c2-prd / c3-build 引擎（CommonJS，零框架依赖）
│   ├── scaffolds/                 #   脚手架模板库（site / content / form）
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
node QA/jai-work-v1.0/tests/c3-build.test.js
node QA/jai-work-v1.0/tests/c6-package.test.js

# 清理沙箱残留进程（3001-3999）
# 见 .tools/（待固化为脚本）
```

### 环境变量（部署时按需设置，均有本地开发默认值）

| 变量 | 默认 | 说明 |
|---|---|---|
| `JAI_SERVER_PORT` | `3101` | 共享后端端口 |
| `JAI_ADMIN_USER` / `JAI_ADMIN_PASS` | `admin` / `<weak-default-pwd>` | 种子管理员（仅 users 表为空时创建；生产部署务必覆盖） |
| `JAI_CORS_ORIGINS` | 本地 5175/5180 | 额外允许的跨域来源，逗号分隔 |
| `JAI_DEMO_DELAY` | 开 | 设为 `0` 关闭构建阶段间演示等待（测试/CI/真实交付提速） |

## 产品与设计文档入口

- 产品战略与 PRD → `docs/jai-work-v1.0/01-业务需求/`
- 对话脚本与骨架 → `docs/jai-work-v1.0/02-原型说明/`
- 缺陷清单 → `QA/jai-work-v1.0/bugs/BUGS.md`
