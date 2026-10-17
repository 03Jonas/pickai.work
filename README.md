# pickai.work 仓库

**pickai.work**：AI 原生组织操作系统 —— 以「任务」为最小组织单元，把「判断 → 行动 → 可回滚验证」的闭环配置到企业每一个岗位，让组织从「岗位驱动」升级为「任务驱动」。一句话：**一人一部门，让每一个岗位都拥有一支可交付的团队**。

> **口径分层（2026-10-17 厘清，勿再混用）**：
> - **对外叙事（现行）**：组织视角 —— 客户买到的不是软件，是一支可审计、可回滚、真执行的 AI 团队。权威底稿：`docs/01-需求与产品/01-平台介绍.md`（V3.0）与 `docs/outputs/pickai.work平台介绍-v2/`（PPT v2）。
> - **系统底座（现状）**：生成管线 —— 中文对话 → AI 产出 PRD → 确认后全自动开发 → 自动测试 → 打包 → 私有化部署交付（用户端现有能力，是上述叙事的执行层）。
> - ⛔ 旧口径「AI 自动编程平台（工具视角）」已废止，仅存于 `docs/99-归档/` 与 v1 资料中。

> **产品形态（2026-10-14 澄清）**：**pickai.work 是一个产品，由三部分组成** ——
>
> | 组成 | 目录（目标形态） | 角色 |
> |---|---|---|
> | **终端**（管理平台） | `terminal/` | **母体**：怎么造 / 发给谁 / 能用到几号（实例台账、配置下发、授权与期限） |
> | **中台** | `console/` | 管理端：工作流 / Skill / 知识库 / 用户 / 任务 / 工单… |
> | **用户端** | `app/` | 使用端：对话 → PRD → 生成 → 交付 |
>
> 三者**同属一个版本**、随同一个 tag 发布 —— **不存在"不同端不同版本"**。当前版本 **v2.2.0**（开发中，未打 tag）；已发布的最新 tag = **v2.1.0**。
> 代码目录**按职责平铺在仓库根**（2026-10-14 完成）；**版本由 git tag 管理**，详见 `docs/版本管理与发布方案.md`。
>
> 文档入口：中台 / 用户端 → `docs/`；终端 → `docs/terminal/`。

---

## 目录组织规范（权威源）

本仓库**按职责平铺**：**代码层**（终端 / 中台 / 用户端 / 后端 / 共享层，直接在仓库根）＋ **文档与测试层**（`docs/`、`QA/`，终端部分入 `terminal/` 子目录）＋ **公共层**（`.tools/` 运行工具、`common/` 共享模板）。

### 目录树

```
仓库根/                              # 一个仓库 = 一个产品（终端 + 中台 + 用户端）
├── terminal/                      # 终端前端（管理平台，5181）：实例 / 分组 / 套餐 / 品牌 / 账号 / 邮件
├── term-server/                   # 终端后端（3200）：实例台账 / 配置下发 / 授权签发 / 通知
│   ├── keys/                      #   ⚠️ Ed25519 签发主私钥（600，**不进 git / 镜像**）
│   ├── instances/                 #   ⚠️ 实例运行时目录（库 / 授权 / PID / 日志，**不入库**）
│   ├── drivers/                   #   驱动层：container 优先 / process 回退
│   └── assets/                    #   内置默认图片（品牌 logo / 壁纸）
├── console/                       # 中台前端（5180）：工作流 / Skill / 知识库 / 用户与分组 / 任务 / 模型 / 敏感词 / 工单 / 公告
├── app/                           # 用户端前端（5175）：向导 / 对话 / PRD 确认 / 构建进度 / 我的项目
├── server/                        # 后端（3101）：C1 对话 / build 编排 / SQLite / 鉴权 / 中台 API / Agent / 授权守卫
│                                  #   ＋ 生产加固：凭证加密（keyvault）/ 端点限流 / WAL / 并发闸门
├── shared/                        # ★ 前端公共层（app / console / terminal 共用）：i18n / theme / api 工厂 + 组件 + hooks
│   └── site/                      #   官网专用：schema + 渲染器 + 三栏编辑器（不引 MUI，site/ 直接复用）
├── engines/                       # 生成引擎：c2-prd / c3-build / c4-docker / c5-generate / artifacts / security-scan
│   │                              #   c5-generate 支持 runtime：static（静态站）/ node（带后端，package.json + server.js）
│   │                              #   生成规范与结构参考 = Skill（领域知识包）+ 知识库（参考资料），**无预设模板约束**
│   └── sandbox/                   #   ★ 统一沙箱接口：Docker 可用走容器，否则自动降级简式沙箱
├── bg/                            # 内置图片（logo / 壁纸 / banner）
├── tools/                         # 运维与部署脚本
│   ├── clear-test-data.cjs        #   清测试数据（自带备份 / dry-run / 不碰配置表）
│   ├── jai-term.service           #   终端部署资产（+ nginx-term.conf / backup-term.sh / 部署说明.md）
│   └── 99-归档/                   #   ⛔ 一次性产物（改造前快照等，勿执行）
├── docs/                          # 产品文档（按主题归类，2026-10-14 整理为 7 个主题目录）
│   ├── 01-需求与产品/             #   PRD、功能清单、战略定盘、双端落地计划、S1.4 验收报告、平台介绍、操作 QA、销售话术
│   ├── 02-技术方案/               #   C1 Prompt、C2 实现方案、MVP 管线方案、LLM 生成闭环、工作流 v2、可配置工作流框架、流程内核
│   │                              #   ＋ 00-改造交付记录总览（2026-10-14 批次索引，14/16~27 为已完成留痕，非待办）
│   ├── 03-功能设计/               #   ★ 知识库（B13）、用户分组与授权（B15）、继续迭代、公共组件收编、设计规范
│   ├── 04-任务与交接/             #   ★ 中台 / 用户端唯一权威任务源（已冻结维护模式）、换机交接文档
│   ├── 05-部署与安全/             #   ★ 生产部署逐步手册、安全审计与整改、企业级安全建设方案（对标等保 2.0 三级）
│   ├── 06-法务/                   #   用户协议、个人信息保护政策
│   ├── 07-测试与评估/             #   全项目体检（按 ROI 排序）、QA 回归脚本与报告
│   ├── 99-归档/                   #   ⛔ 已废弃的技术路线 + 已砍功能（不是待办）
│   ├── terminal/                  # 终端文档：01-设计说明 / 02-开发任务表 / 04-远程交付说明
│   ├── outputs/                   # 演示文稿产物（平台介绍 PPT 中/英：pptx + 版式源 slides/ + 配图 assets/）
│   └── 版本管理与发布方案.md       # ★ 仓库级规范（版本管理 / 迁移 / 交付准备）
├── QA/                            # 测试
│   ├── tests/                     #   业务测试用例（fixtures / screenshots / artifacts 不入库）
│   ├── tools/                     #   check-i18n / scan-undefined-refs / scan-i18n-keys（＋99-归档/ 一次性脚本）
│   ├── bugs/                      #   BUGS.md 缺陷清单
│   └── terminal/                  #   终端回归：tests/（12 套）+ tools/99-归档/（探针）
├── .tools/                        # 公共层 · 运行工具与配置（deploy-ubuntu/ 生产部署包）
├── common/                        # 公共层 · 跨部分共享的模板与配置
├── backups/                       # 本地备份（不入库）
├── start-all.cjs / .bat           # ★ 全项目一键启动（6 个服务；--only=biz|term|site / --open / --check）
├── CHANGELOG.md                   # ★ 变更记录（按 tag 分节，发布时必追加）
├── .gitignore
└── README.md                      # 本文件（目录规范权威源）
```

### 存放边界（判断规则）

| 问题 | 去向 |
|---|---|
| 这份文档/记录**属于哪个部分**？ | → 业务侧 `docs/`；终端侧 `docs/terminal/`（测试同理：`QA/` / `QA/terminal/`） |
| 是**跟随某段代码活着**的说明？ | → 留在对应代码目录内（`server/` `console/` `app/` `terminal/` `term-server/`…） |
| 多个部分**都要复用**？ | → `common/` |
| 是**运行本仓库的动作**（起服务/清端口/跑测试/部署）？ | → `.tools/` |
| 仓库级元配置（.gitignore/README/CHANGELOG）？ | → 仓库根 |

**兜底**：先问「它属于哪个部分？」—— 终端 → `terminal/` `term-server/` `docs/terminal/` `QA/terminal/`；中台/用户端 → `console/` `app/` `server/` `shared/` `engines/` `docs/`；答不出（通用）→ `common/` 或 `.tools/`；是代码的一部分 → 留在对应代码目录内。

### 版本管理机制

**一个产品、一份代码、单一版本序列；目录按职责分、版本按 git tag 分**（2026-10-14 定案，原「代码随版本目录归档」已废弃）：

- **产品形态**：**pickai.work 是一个产品** —— **终端**（管理平台 / 母体）+ **中台** + **用户端**。三者**同属一个版本**，**不存在「不同端不同版本」**。
- **目录**：按**职责**平铺在仓库根（`terminal/` `term-server/` `console/` `app/` `server/` `shared/` `site/` `engines/` `bg/`），**目录名不含版本含义**。
- **版本**：由 **git tag** 标记 —— **单一序列** `v1.0.0` / `v2.0.0` / `v2.1.0`…（覆盖 终端 + 中台 + 用户端）。
  ⛔ **已停用「复制目录当版本」**（原做法 `cp -r jai-work-v1.0 jai-work-v2.0`，2026-10-14 废弃）。
- **发布**：在 `main` 上开发 → 打 tag → **部署按 tag 切**（不再「打包上传覆盖」）。
- **线上修复**：从对应 tag 拉临时 `hotfix/*` → 修 → 打 patch tag → 合回 `main`。
- **本机并行两版**：`git worktree add ../old v1.0.0`（比复制目录干净）。

> **完整方案**（含迁移步骤、生产 tag 部署、多版本并存应对、交付准备）→ `docs/版本管理与发布方案.md`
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
| `v2.1.0` | 同上（**+ 远程部署 / 对外交付 / 升级通道**） | 远程交付形态（2026-10-15）。引导令牌 + 反向注册 + 发布包 + 目标机安装脚本；升级通道（宿主 Agent + 自动回滚）+ 交付界面 + 回归脚本 12 套 |

**下一个 tag `v2.2.0`（开发中）**：对外地址方案落地（中台 `/admin/` · 用户端 `/u/` · 实例入口页）、平台官网与主域统一入口、内容分发（工作流 · Skill · 知识库 终端可管可推）。域名注册后的子域名切换（`<slug>.<域名>` + 泛域名证书）待 DNS 与备案推进。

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
# ★ 一键启动整个项目（仓库根，共 6 个服务；Ctrl+C 全部停止）
node start-all.cjs
# 或直接双击 start-all.bat
#   --only=biz / --only=term / --only=site   只起业务侧 / 终端侧 / 平台官网
#   --open                     起完自动打开浏览器
#   --check                    只做前置检查并打印启动计划，不真正启动
# 路径全部相对本文件，无绝对路径 → 多设备/多盘符直接可用

# 只启动业务侧（后端 3101 / 用户端 5175 / 中台 5180，中台登录 admin / <weak-default-pwd>）
node start-all.cjs --only=biz

# 只启动终端侧（终端后端 3200 / 终端前端 5181）
node start-all.cjs --only=term

# 只启动平台官网（5182）
node start-all.cjs --only=site

# 终端侧回归（纯终端侧、秒级可复跑；含真机端到端）
node QA/terminal/tests/m3-agent-verify.cjs        # M3 配置下发（26 项）
node QA/terminal/tests/m4-license-verify.cjs      # M4 授权与期限（34 项）
node QA/terminal/tests/package-verify.cjs         # 套餐权限与配额（44 项）
node QA/terminal/tests/pkg-instances-verify.cjs   # 套餐占用 / 停用守卫（19 项）
node QA/terminal/tests/slug-verify.cjs            # slug 规则（36 项）
node QA/terminal/tests/term-accounts-verify.cjs   # 终端账号管理（25 项）
node QA/terminal/tests/mail-brand-verify.cjs      # 邮件品牌样式（15 项）
node QA/terminal/tests/brand-default-verify.cjs   # 品牌默认固化（14 项）
node QA/terminal/tests/grace-readonly-verify.cjs  # 宽限只读覆盖（V2-M4-12，14 项）
node QA/terminal/tests/recycle-verify.cjs         # 实例回收站（软删除 / 恢复）
# V2.1 · 远程部署与升级通道
node QA/terminal/tests/bootstrap-verify.cjs       # 引导令牌 + 换身份 + 发布包下载（26 项）
bash QA/terminal/tests/upgrade-verify.sh          # 升级 / 校验失败不切版本 / 健康检查失败自动回滚（8 项）

# 业务侧测试（模块级，独立可跑）
node QA/tests/knowledge.test.js     # 知识库（B13）
node QA/tests/c5-pipeline.test.js   # LLM 生成闭环

# i18n key 对齐校验（四类：语法 / key 对齐 / 重复 key / 占位符；自动发现语言文件）
node QA/tools/check-i18n.mjs

# 前端构建校验（改完前端跑一遍，三处各自 build）
# 依赖说明（2026-10-14 起）：server / app / console 走 npm workspaces，依赖统一装在**仓库根** node_modules
#   → 根目录跑一次 `npm install` 即可；`terminal` 独立安装，需在 terminal/ 目录单独 `npm install`
#   → 新增依赖用 `npm install <pkg> -w app`，勿在 app / console 目录内直接 npm install
cd console && npm run build
cd app && npm run build
cd terminal && npm run build

# 清理沙箱残留进程（3001-3999）
# 见 .tools/（待固化为脚本）

# 清测试/演示数据（备份 + dry-run + 不碰配置表；执行后需重启 3101）
node tools/clear-test-data.cjs --dry-run   # 先预览
node tools/clear-test-data.cjs --yes       # 确认清空
#   详见 docs/05-部署与安全/10-部署操作手册.md §11.1

# 生产部署（Ubuntu）：照 docs/05-部署与安全/10-部署操作手册.md 走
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
| `JAI_TERM_PUBLIC_URL` | `http://127.0.0.1:3200` | 终端平台自身对外地址（供实例 Agent 心跳与品牌图绝对地址使用；生产务必设为 `https://os.<域名>`） |
| `JAI_PUBLIC_DOMAIN` | 无 | **对外地址方案的业务域名**（如 `example.com`）→ 实例对外地址 = `https://<slug>.<域名>`；未设置则终端不生成 nginx 映射、界面提示「未配置域名」 |

**V2.0 · 实例侧**（由终端平台在部署时注入，**无需手工设置**）

| 变量 | 说明 |
|---|---|
| `JAI_DATA_DIR` | 实例数据根目录（库 / 上传 / `.secret`）；**不设时行为与改造前完全一致**（仍是 `server/data`）→ 对既有部署零影响 |
| `JAI_DELIVER_ROOT` / `JAI_GEN_ROOT` | 沙箱与交付产物根目录；多实例部署必须由终端注入隔离路径（否则同名任务互相覆盖产物） |
| `JAI_TERMINAL_URL` / `JAI_INSTANCE_ID` / `JAI_CHANNEL_KEY` | Agent 出站通道（注册 / 心跳 / 拉配置）；**未设 `JAI_TERMINAL_URL` 则 Agent 不启动** → 独立部署零影响 |
| `JAI_ADMIN_USER` / `JAI_ADMIN_PASS` | 实例初始管理员（终端新建实例时填写并注入，**不落盘**；实例侧仅在账号表为空时播种） |

## 产品与设计文档入口

> **业务侧（中台 / 用户端）先读 `docs/04-任务与交接/06-开发任务表.md`** —— 已冻结为维护模式（只修 bug，不加功能）。
> **终端侧先读 `docs/terminal/02-开发任务表/02-开发任务表（V2.0）.md`** —— 现行；设计基线见 `docs/terminal/01-设计说明/`。

### 业务侧（中台 + 用户端）

- **任务与进度**（权威 · 已冻结维护模式） → `docs/04-任务与交接/06-开发任务表.md`
- 产品战略与 PRD → `docs/01-需求与产品/`
- 对话脚本与骨架 → `docs/02-技术方案/`
- 技术方案 → `docs/02-技术方案/`、`docs/02-技术方案/`、`docs/02-技术方案/`
- **可配置工作流框架**（固定骨架 + 四个配置面，**现行**）→ `docs/02-技术方案/`
- **知识库**（B13 业务资料集，**现行 · 已实现**）→ `docs/03-功能设计/`
- **用户分组与工作流授权**（B15）→ `docs/03-功能设计/`
- 换机交接 / 硬规范 → `docs/04-任务与交接/`
- **🚀 生产部署（逐步操作手册）** → `docs/05-部署与安全/`（配置实体见 `.tools/deploy-ubuntu/`）
- 法务文本 → `docs/06-法务/`
- 缺陷清单 → `QA/bugs/BUGS.md`
- **设计规范**（视觉 / 交互 / 组件 / 代码，**现行**）→ `docs/03-功能设计/`
- **对外资料**（平台介绍 / 操作 QA / 销售话术）→ `docs/01-需求与产品/`
- **优化评估**（全项目体检）→ `docs/07-测试与评估/`
- **公共组件收编**（已实施）→ `docs/03-功能设计/`
- ⛔ **已废弃方案 / 已砍功能** → `docs/99-归档/`（**不是待办**，别照着做）

### 终端侧（管理平台 · 母体）

- **★ 设计基线（唯一）** → `docs/terminal/01-设计说明/01-V2.0设计说明.md`（定位 / 架构 / 数据模型 / 套餐 / 授权 / 硬约束）
- **★ 对外地址方案（子域名）** → `docs/terminal/01-设计说明/02-对外地址方案（子域名）.md`
- **任务与进度**（权威） → `docs/terminal/02-开发任务表/02-开发任务表（V2.0）.md`（M1–M4 已完成，2.5 未开始；§8 变更记录是逐条实现史）
- **部署资产** → `tools/`（`jai-term.service` + `nginx-term.conf` + `backup-term.sh` + `部署说明.md`）
- **回归脚本** → `QA/terminal/tests/`（8 套，纯终端侧、秒级可复跑）
- ⚠️ 业务侧既有硬规范**全部继续适用**（`.cjs` 后缀 / 改 `.cjs` 必重启 / `node:sqlite` 的 `exec()` 不支持参数绑定 / QA 串行 等）

### 仓库级规范

- **★ 版本管理与发布方案** → `docs/版本管理与发布方案.md`（版本管理 / 迁移步骤 / 生产 tag 部署 / 多版本并存 / 交付准备）
- **变更记录** → `CHANGELOG.md`（按 tag 分节，发布必追加）
