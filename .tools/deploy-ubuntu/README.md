# pickai.work · Ubuntu 生产部署

> 📖 **逐步操作手册见 `docs/05-部署与安全/10-部署操作手册.md`**（含前置清单、首次初始化、验收自检、备份/升级/回滚、故障排查、已知限制）。
> 本文件是**配置实体 + 速查**：每个文件干什么、关键参数怎么填。

代码已做跨平台兼容（打包走 `zip`、停沙箱走 `/proc`），本机 Windows 专属逻辑已全部隔离。
以下按「演示」与「生产」两种用途给部署步骤，按你实际场景选。

## 前置依赖

```bash
# Node 22.5+（node:sqlite 内置要求），建议用官方二进制或 nvm
node -v          # 必须 >= 22.5.0

# 打包交付包需要 zip（C6 引擎在 Linux 上调用）
sudo apt install -y zip

# 反代 + 静态托管
sudo apt install -y nginx

# 可选：构建沙箱容器隔离（不装则自动回退简式 node http server）
sudo apt install -y docker.io
```

## 1. 拉代码 + 装依赖 + 构建前端

> 路径约定：**整个仓库**放在 `/opt/jai-work`（即 `/opt/jai-work` 就是仓库根），本目录内所有配置文件的路径都按此写死，无需再改。

```bash
cd /opt/jai-work/repo
npm install                      # npm workspaces：一次装齐 server / app / console 的依赖
cd app     && npm run build && cd ..
cd console && npm run build && cd ..
```

> 依赖于 2026-10-14 起改为 **npm workspaces**（根 `package.json` 声明 `server` / `app` / `console` 三个成员）：
> 三端共享同一份 `node_modules`，服务器磁盘占用显著下降。
> ⚠️ **上传交付包时必须包含仓库根的 `package.json`**，否则脚本回退为各端独立安装（仍可用，但不省空间）。
> ⚠️ `terminal`（终端平台）**不在 workspaces 内** —— 它保持独立 `npm install`，以便单独拷贝交付。

构建后 `app/dist`、`console/dist` 为纯静态产物，交由 Nginx 直接托管（不跑 Vite dev）。

## 2. 生产环境变量（务必覆盖默认管理员密码）

在 `jai-work-server.service` 的 `Environment` 或启动前 export：

| 变量 | 建议值 | 说明 |
|---|---|---|
| `JAI_SERVER_PORT` | `3101` | 后端端口 |
| `JAI_ADMIN_PASS` | 强密码 | 覆盖默认 `<weak-default-pwd>`（仅 users 表为空时生效） |
| `JAI_CORS_ORIGINS` | **同源部署留空**；多端分离域名才填 | 跨域白名单。⚠️ 本项目为「单端口 + 同源反代」形态（用户端 `/`、中台 `/jaios/`、接口 `/api/` 同 origin）→ **不需要跨域，留空即可**；**切勿留模板示例值 `example.com`**（会被当作可信来源） |
| `JAI_DEMO_DELAY` | `0` | 关闭阶段间演示等待，提速交付 |
| `JAI_MAX_CONCURRENT_BUILDS` | `2` | 并发构建上限（超出的排队），按 CPU/内存与 LLM 配额调 |

## 3. 启动

- **推荐（生产）**：复制 `jai-work-server.service` 到 `/etc/systemd/system/`，按实际 node 路径与域名改 `ExecStart`/`Environment`，然后
  `sudo systemctl daemon-reload && sudo systemctl enable --now jai-work-server`
- **快速冒烟**：`bash start-prod.sh`（nohup 拉后端，前端由 Nginx 静态托管）

## 4. Nginx 反代

复制 `nginx-jai-work.conf` 到 `/etc/nginx/sites-available/` 并软链到 `sites-enabled/`，
把 `app.你的域名` / `admin.你的域名` 换成真实域名，`sudo nginx -t && sudo systemctl reload nginx`。

前端调用后端走同源 `/api/`，由 Nginx 反代到 `127.0.0.1:3101`，无需跨域。

## 5. HTTPS 证书（Let's Encrypt / certbot）

> ⚠️ **顺序不能颠倒**：先切 `nginx-jai-work-ssl.conf` 再签证书 → `nginx -t` 会因证书文件不存在而失败。
> 正确顺序：HTTP 站点（已含 ACME 挑战目录）跑通 → 签证书 → 再切 SSL 配置。

1. 确认域名 A 记录已指向本机，且 **HTTP 版 Nginx 已能访问**（80 端口对公网开放）。
   `nginx-jai-work.conf` **已内置** `/.well-known/acme-challenge/` 挑战目录（root = `/var/www/certbot`），无需再加。
2. 建 webroot 并签发证书：

   ```bash
   sudo mkdir -p /var/www/certbot
   sudo CERTBOT_EMAIL=you@example.com bash setup-https.sh app.example.com admin.example.com
   ```

3. **证书就位后**，再用 `nginx-jai-work-ssl.conf` 替换 HTTP 配置（它含「80 挑战 + 全量 302 跳转 + 443 站点」）：
   把 `app.example.com` / `admin.example.com` 改成真实域名，然后 `sudo nginx -t && sudo systemctl reload nginx`。
4. 证书落在 `/etc/letsencrypt/live/<第一个域名>/`，两个 server 共用；脚本内置
   `--deploy-hook "systemctl reload nginx"`，续期后自动 reload。
5. **自动续期无需手工**：apt 版 certbot 自带 systemd timer（`systemctl status certbot.timer`），
   每 12 小时检查、到期前 30 天自动续期。

> 反代已带 `X-Forwarded-Proto $scheme`，后端可据此识别 HTTPS（限流按 IP 也依赖 `X-Forwarded-For`，配置里已透传）。

## 生产加固（代码已内置，无需额外配置）

- **凭证加密**：用户 BYOK API Key 以 AES-256-GCM 加密落库（密文带 `enc:v1:` 前缀）；密钥派生自 `server/data/.secret`——**务必备份该文件并设 `chmod 600`**（丢失将无法解密已有 Key）。
- **端点限流**（滑动窗口，按 IP / 用户）：登录 10 次/分、注册 5 次/10 分、邮箱验证码 5 次/10 分、绑定 Key 10 次/分、触发构建 20 次/分；超限返回 HTTP 429。
- **SQLite 并发**：已开启 WAL + `busy_timeout=5000`，多用户并发读写不再相互阻塞。
- **构建并发闸门**：同时进行的构建数受 `JAI_MAX_CONCURRENT_BUILDS` 限制（默认 2），超出的任务排队等待，防止打爆 CPU/内存与 LLM 配额。
- **CSP（`nginx-jai-work-ip-ssl.conf` 已内置）**：`script-src` 用**两端 `index.html` 内联兜底脚本的 sha256** 精确放行，**不放开 `'unsafe-inline'`**；`style-src` 需 `'unsafe-inline'`（MUI/emotion）；`frame-src` 放行 `localhost:*` + `data:` 以保**产物预览**不被拦。
  ⚠️ **维护点**：前端若改动 `index.html` 的内联 `<script>`，两个 hash 即失效（现象＝兜底脚本被拦、控制台报 CSP 违规；**主功能不受影响**）。重算并替换 nginx 里那行：
  `node .tools/deploy-ubuntu/hash-csp.cjs app/dist/index.html console/dist/index.html`

## 数据库说明

- 默认 `server/data/jai-work.db`（node:sqlite 单文件，**跨平台零依赖**）。
- 演示 / 小规模自用：直接用，无需额外组件。
- 真实多用户生产：建议按已规划路线迁移 MySQL 8.0（每实例独立 schema、连接池）；
  属独立迁移任务，不在本次跨平台改造范围内。

## 端口与防火墙

| 端口 | 用途 | 暴露 |
|---|---|---|
| 80 / 443 | Nginx（用户端 + 中台 + API 反代） | 公网 |
| 3101 | 后端（仅 Nginx 反代访问） | 仅内网/localhost |
| 3001–3999 | 构建沙箱（预览用，随任务起停） | 仅内网 |
