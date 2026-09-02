# JAI-work 仓库

**JAI-work**：AI 自动编程平台 —— 普通人用中文对话 → AI 产出 PRD → 确认后全自动开发 → 自动测试 → 打包 → 私有化部署交付。

> 当前版本：**jai-work v1.0**（本次开发的正式版，可直接部署到服务器）。

---

## 目录组织规范（权威源 · v1.0 起生效）

本仓库采用**三层结构**：公共层（与版本无关）／代码层（单份演进）／归档层（按版本沉淀）。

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
├── jai-work/                      # 代码层 · 源代码（活目录，版本由 git tag 标记）
│   ├── app/                       #   Vite+React 前端 + server 中间件（5175）
│   ├── engines/                   #   c2-prd / c3-build 引擎
│   └── scaffolds/                 #   脚手架模板库（site 等）
├── .gitignore
└── README.md                      # 本文件（目录规范权威源）
```

### 存放边界（判断规则）

| 问题 | 去向 |
|---|---|
| 这份文档/记录**属于某个版本**？ | → `docs/jai-work-vX/` 或 `QA/jai-work-vX/` |
| 是**跟随某段代码活着**的说明？ | → 留在 `jai-work/` 代码目录内 |
| 多个版本/产品**都要复用**？ | → `common/` |
| 是**运行本仓库的动作**（起服务/清端口/跑测试/部署）？ | → `.tools/` |
| 仓库级元配置（.gitignore/README）？ | → 仓库根 |

**兜底**：先问「它属于哪个版本？」——答得出 → `docs`/`QA` 对应版本目录；答不出（全版本通用）→ `common` 或 `.tools`；是代码的一部分 → 留在 `jai-work/` 内。

### 版本管理机制

- **代码**：永远只有一份（`jai-work/`），持续演进；每次正式发布打 `git tag`（如 `v1.0`）。
- **文档/测试**：按「产品名-版本」归档（如 `docs/jai-work-v1.0/`）；版本发布后该目录**冻结为档案**，不再改动（线上缺陷修复记录仍追加进该版本 `bugs/BUGS.md`）。

### 新增版本（如 v2.0）步骤

1. 代码演进到可发布 → 打 `git tag v1.0`；`docs/jai-work-v1.0/`、`QA/jai-work-v1.0/` 冻结。
2. 新建 `docs/jai-work-v2.0/`、`QA/jai-work-v2.0/`（结构与 v1.0 完全一致：docs 四类子目录 + QA 的 tests/bugs）。
3. 开发期文档与测试直接写入 v2.0 目录；查历史翻 v1.0，看当前进 v2.0，代码永远只看 `jai-work/`。

---

## 常用命令

```bash
# 启动 dev server（5175）
cd jai-work/app && node node_modules/vite/bin/vite.js --port 5175

# 跑某套测试（模块级，独立可跑）
node QA/jai-work-v1.0/tests/c3-build.test.js

# 清理沙箱残留进程（3001-3999）
# 见 .tools/（待固化为脚本）
```

## 产品与设计文档入口

- 产品战略与 PRD → `docs/jai-work-v1.0/01-业务需求/`
- 对话脚本与骨架 → `docs/jai-work-v1.0/02-原型说明/`
- 缺陷清单 → `QA/jai-work-v1.0/bugs/BUGS.md`
