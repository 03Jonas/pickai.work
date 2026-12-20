# pickai.work

AI 软件开发与交付平台，由三部分组成，同属一个版本、随同一个 git tag 发布：

| 组成 | 代码目录 | 职责 |
|---|---|---|
| 终端（管理平台） | `terminal/` `term-server/` | 实例台账、配置下发、授权与期限、发布包 |
| 中台 | `console/` | 工作流 / Skill / 知识库 / 用户与分组 / 任务 / 工单 / 模型 / 敏感词 / 公告 |
| 用户端 | `app/` | 对话 → PRD → 生成 → 交付 |

- 代码按职责平铺在仓库根；版本由 git tag 管理（最新 tag：`v2.1.0`）
- `server/` 为共享后端（3101），`shared/` 为三端公共前端层，`engines/` 为生成引擎，`site/` 为平台官网（5182）

## 目录结构

```
仓库根/
├── terminal/                      # 终端前端（管理平台，5181）：实例 / 分组 / 套餐 / 品牌 / 账号 / 邮件
├── term-server/                   # 终端后端（3200）：实例台账 / 配置下发 / 授权签发 / 通知
│   ├── drivers/                   #   驱动层：container 优先 / process 回退
│   └── assets/                    #   内置默认图片（品牌 logo / 壁纸）
├── console/                       # 中台前端（5180）：工作流 / Skill / 知识库 / 用户与分组 / 任务 / 模型 / 敏感词 / 工单 / 公告
├── app/                           # 用户端前端（5175）：向导 / 对话 / PRD 确认 / 构建进度 / 我的项目
├── server/                        # 后端（3101）：C1 对话 / build 编排 / SQLite / 鉴权 / 中台 API / Agent / 授权守卫
├── shared/                        # 前端公共层（app / console / terminal 共用）：i18n / theme / api 工厂 + 组件 + hooks
│   └── site/                      #   官网专用：schema + 渲染器 + 三栏编辑器
├── engines/                       # 生成引擎：c2-prd / c3-build / c4-docker / c5-generate / artifacts / security-scan
│   └── sandbox/                   #   统一沙箱接口：Docker 可用走容器，否则自动降级简式沙箱
├── site/                          # 平台官网前端（5182）
├── bg/                            # 内置图片（logo / 壁纸 / banner）
├── tools/                         # 运维与部署脚本
├── QA/                            # 回归测试（tests/ 业务、terminal/tests/ 终端、tools/ 检查脚本）
├── .tools/                        # 公共层 · 运行工具与配置（deploy-ubuntu/ 生产部署包）
├── common/                        # 公共层 · 跨部分共享的模板与配置
├── start-all.cjs / .bat           # 一键启动（6 个服务；--only=biz|term|site / --open / --check）
├── CHANGELOG.md                   # 变更记录（按 tag 分节，发布时追加）
├── .gitignore
└── README.md
```

> ⚠️ 运行态与密钥目录不入库：`term-server/keys/`（Ed25519 签发主私钥）、`term-server/instances/`（实例数据）、`server/data*/`、`**/.secret`、`term-server/releases/` 等均已在 `.gitignore` 中。

## 常用命令

```bash
# 一键启动整个项目（仓库根，共 6 个服务；Ctrl+C 全部停止）
node start-all.cjs
# 或直接双击 start-all.bat
#   --only=biz / --only=term / --only=site   只起业务侧 / 终端侧 / 平台官网
#   --open                     起完自动打开浏览器
#   --check                    只做前置检查并打印启动计划，不真正启动
# 路径全部相对本文件，无绝对路径 → 多设备/多盘符直接可用

# 只启动业务侧（后端 3101 / 用户端 5175 / 中台 5180，中台账号 admin，口令由 JAI_ADMIN_PASS 指定）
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
# 依赖说明（2026-10-14 起）：server / app / console 走 npm workspaces，依赖统一装在仓库根 node_modules
#   → 根目录跑一次 `npm install` 即可；`terminal` 独立安装，需在 terminal/ 目录单独 `npm install`
#   → 新增依赖用 `npm install <pkg> -w app`，勿在 app / console 目录内直接 npm install
cd console && npm run build
cd app && npm run build
cd terminal && npm run build

# 清测试/演示数据（备份 + dry-run + 不碰配置表；执行后需重启 3101）
node tools/clear-test-data.cjs --dry-run   # 先预览
node tools/clear-test-data.cjs --yes       # 确认清空

# 生产部署（Ubuntu）：配置实体在 .tools/deploy-ubuntu/（Nginx + systemd + certbot HTTPS）
```

### 环境变量（部署时按需设置，均有本地开发默认值）

| 变量 | 默认 | 说明 |
|---|---|---|
| `JAI_SERVER_PORT` | `3101` | 共享后端端口 |
| **`NODE_ENV`** | 无 | **生产必须设 `production`**（等价 `JAI_PROD=1`）：① 种子口令不回落弱默认口令；② CORS 不信 localhost；③ 3101 只绑回环。缺了它 = 生产按开发语义跑 |
| `JAI_BIND` | 生产 `127.0.0.1` / 开发 `0.0.0.0` | 后端监听地址；默认生产只绑回环，避免安全组误放行时绕过 Nginx |
| `JAI_ADMIN_USER` / `JAI_ADMIN_PASS` | `admin` / 未设则随机生成 | 种子管理员（仅 users 表为空时创建；生产部署务必覆盖。占位符或留空 → 随机生成 20 位强口令并打印，**不保留任何弱默认口令**） |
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

## 版本管理

- 在 `main` 上开发，发布时打 tag（`v1.0.0` / `v2.0.0` / `v2.1.0` …），部署按 tag 切
- 线上修复：从对应 tag 拉临时 `hotfix/*` 分支 → 修完打 patch tag → 合回 `main`
- 本机并行两版：`git worktree add ../old v1.0.0`
- 每次发布在 `CHANGELOG.md` 追加一条
