/**
 * 终端平台 · 运行配置（轻量，读环境变量，集中管理）
 *
 * `JAI_TERM_PUBLIC_URL`：终端平台自身的**对外地址**（供实例 Agent 心跳 + 品牌图绝对地址使用）。
 * 本机开发默认 http://127.0.0.1:<端口>；生产部署务必在 systemd 单元里设置（如 https://term.example.com）。
 *
 * `JAI_PUBLIC_DOMAIN`：**对外地址方案的业务域名**（设计说明 §0，如 `pickai.work`）。
 *   实例对外地址 = `https://<slug>.<JAI_PUBLIC_DOMAIN>/u`（用户端）、`/admin/`（中台）、`/`（入口页）；
 *   未设置时终端不生成 nginx 映射、界面只提示"未配置域名"。
 */
const TERM_PORT = Number(process.env.JAI_TERM_PORT || 3200);

/**
 * ⚠️ 回环兜底告警只打一次（每次调用都打会刷爆 journal）。
 *
 * 为什么必须告警：`publicBaseUrl()` 的回退值是**回环地址**，而它会被
 * `publicUrl()` 用来生成**写进实例库**的绝对地址（品牌图 / 邮件图）——
 * 结果就是实例页面 `<img src="http://127.0.0.1:3200/...">`：
 *   ① 指向**客户端自己**的 3200 端口（必然连不上）；
 *   ② 页面是 https，加载 http 图属**混合内容**，浏览器直接阻断。
 * 2026-10-17 实测踩坑：新服务器单元漏配 `JAI_TERM_PUBLIC_URL` → 实例中台 logo 图裂。
 */
let warnedLoopback = false;
function warnLoopbackOnce(fallback) {
  if (warnedLoopback) return;
  warnedLoopback = true;
  const msg = `[config] ⚠️ 未设置 JAI_TERM_PUBLIC_URL —— 对外绝对地址（品牌图 / 邮件图 / 交付安装命令）`
    + `将生成为回环地址 ${fallback}，实例端浏览器无法加载。`
    + `请在部署环境显式设置，如 JAI_TERM_PUBLIC_URL=https://os.pickai.work`;
  if (process.env.NODE_ENV === 'production') console.warn(msg);
  else console.log(msg);
}

function publicBaseUrl() {
  const env = String(process.env.JAI_TERM_PUBLIC_URL || '').trim();
  if (env) return env.replace(/\/+$/, '');
  const fallback = `http://127.0.0.1:${TERM_PORT}`;
  warnLoopbackOnce(fallback);
  return fallback;
}

/** 对外绝对地址（拼相对路径，如品牌图 /api/uploads/xxx） */
function publicUrl(relPath) {
  const p = String(relPath || '').trim();
  if (!p) return '';
  if (/^https?:\/\//i.test(p)) return p; // 已是绝对地址
  return publicBaseUrl() + (p.startsWith('/') ? p : `/${p}`);
}

/**
 * 终端「对外地址」的稳健取值 —— **面向外部使用方**（远程部署安装命令、实例 Agent 回连地址、
 * 中台展示的「已连接终端」）时必须用这个，而不是裸的 `publicBaseUrl()`。
 *
 * 顺序：① 显式配置 `JAI_TERM_PUBLIC_URL`（非回环）→ 最权威；
 *      ② 由**请求头**推导（`Host` + `X-Forwarded-Proto`，nginx 已按此透传）→ 漏配时的兜底；
 *      ③ `publicBaseUrl()` 的回环兜底（本机开发：实例与终端同机，仍可用）。
 *
 * ⚠️ 2026-10-17 实测坑：漏配 `JAI_TERM_PUBLIC_URL` 时，远程部署安装命令会变成
 *    `curl -fsSL http://127.0.0.1:3200/install.sh` —— **指向目标机自己**，必然失败，
 *    且报错是 curl 连接被拒，很容易误判成网络问题。
 *
 * @param {object} [req] http.IncomingMessage（省略 → 退化为 publicBaseUrl()）
 */
function publicBaseFrom(req) {
  const configured = publicBaseUrl();
  if (configured && !/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(configured)) return configured;
  const h = (req && req.headers) || {};
  const host = String(h['x-forwarded-host'] || h.host || '').trim();
  if (!host) return configured;
  const proto = String(h['x-forwarded-proto'] || '').split(',')[0].trim()
    || ((req.socket && req.socket.encrypted) ? 'https' : 'http');
  return `${proto}://${host}`.replace(/\/+$/, '');
}

/** 业务域名（不含协议与端口；未配置返回空串） */
function publicDomain() {
  return String(process.env.JAI_PUBLIC_DOMAIN || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/+$/, '');
}

/** 实例对外主机名（未配置域名 → null） */
function instanceHost(slug) {
  const d = publicDomain();
  if (!d || !slug) return null;
  return `${String(slug).toLowerCase()}.${d}`;
}

// 无域名方案的端口规则（与 tools/sync-instance-ports.cjs 必须一致）：
//   实例对外端口 = EXT_BASE_PORT + N，其中 N 由内部 app 端口推导（app = APP_PORT_BASE + N）。
//   终端平台自身占 EXT_BASE_PORT（8443），故实例从 8444 起。
const EXT_BASE_PORT = 8443;
const APP_PORT_BASE = 4100;

/** 由内部 app 端口换算实例的**对外端口**；无法换算返回 null */
function instanceExternalPort(appPort) {
  const n = Number(appPort) - APP_PORT_BASE;
  return Number.isInteger(n) && n >= 1 && n <= 999 ? EXT_BASE_PORT + n : null;
}

/**
 * 本机开发「直连端口」模式（由 `start-all.cjs` 注入 `JAI_INSTANCE_DIRECT_PORTS=1`）。
 *
 * 为什么需要：本机**没有 nginx、没有 TLS**，实例前端只绑 `127.0.0.1:<4200+N>`（用户端 `<4100+N>`）；
 *   若仍按「域名方案」下发 `https://<slug>.<域名>/`（**无端口**），浏览器必然打不开。
 *   ⚠️ 2026-10-15 实测踩坑：终端页面给出 `https://bpqkz6hx.localhost/jaios/` → 打不开，
 *   实际应走 `http://<slug>.localhost:4201/jaios/`。
 * 生产**不设**该变量 → 行为与从前完全一致（零影响）。
 */
function directPorts() {
  return String(process.env.JAI_INSTANCE_DIRECT_PORTS || '').trim() === '1';
}

/**
 * 实例的**对外访问地址**（入口页 / 用户端 / 中台）。
 * 实例内路径恒定（第三版对外地址方案）：`/` 入口页、`/u` 用户端、`/admin/` 中台。
 * · 本机开发（directPorts）→ 直连实例端口：`http://127.0.0.1:<4100+N>/u`、`:<4200+N>/admin/`
 * · 已配业务域名        → 子域方案：`https://<slug>.<域名>/u`、`/admin/`
 * · 未配域名            → 无域名方案：终端 host + 对外端口（`8443+N`），路径同上
 *
 * ⚠️ 必须由**后端下发**，前端不可自己拼：实例内部端口只绑 `127.0.0.1`，
 *    且无域名下对外端口是 `8443+N`（不是内部的 4100+N）——前端自己拼会拼成
 *    `http://<host>:4201/jaios/` 这种**必然打不开**的地址（2026-10-15 实测踩坑）。
 */
function instanceUrls(slug, appPort, opts = {}) {
  const app = Number(appPort);
  // ⓪ **远程部署**（V2.1）：实例在**目标机**上，终端既不代理它、也拿不到它的凭据 ——
  //    地址只能来自**目标机自己上报的信息**（`instances.host_info_json.ip`）。
  //    ⚠️ 绝不能走 ② 的域名方案：`<slug>.<JAI_PUBLIC_DOMAIN>` 的 DNS 与 nginx 都在**终端**这台机器上，
  //    指的是终端而不是目标机 → 用户点开必然打不开（2026-10-17 实测：jonas 被推成
  //    `https://jonas.pickai.work`，而实例其实在 <prod-ip>）。
  //    目标机对外形态由 `tools/remote/install.sh` 决定：docker 直映射端口、**不动宿主 nginx**、
  //    用户端 `http://<ip>:<appPort>/u`、中台 `http://<ip>:<consolePort>/admin`（无证书）。
  if (opts.deployMode === 'remote' && opts.hostIp) {
    const ip = String(opts.hostIp).trim();
    if (ip) {
      const scheme = /^https?$/i.test(String(opts.scheme || '')) ? String(opts.scheme).toLowerCase() : 'http';
      const cPort = Number(opts.consolePort) || (Number.isInteger(app) && app > 0 ? app + 100 : 0);
      return {
        landing_url: `${scheme}://${ip}:${app}/`,
        app_url: `${scheme}://${ip}:${app}/u`,
        console_url: cPort ? `${scheme}://${ip}:${cPort}/admin/` : '',
      };
    }
  }
  // ① 本机开发：直连实例端口（http；实例前端只绑回环，无 nginx 参与）
  //    端口规则与 term-api 分配器一致：app = 4100+N、console = 4200+N（即 app + 100）
  //    ⚠️ 主机名用 `127.0.0.1` 而**不是** `<slug>.localhost`：本机无 nginx，子域不经过反代；
  //       且本机常配系统代理（HTTP_PROXY），`*.localhost` 会被代理劫持而打不开
  //       （2026-10-15 实测：curl 走代理访问 `<slug>.localhost` 返回 502）。不同端口即不同 origin，
  //       多实例不会串号，故 127.0.0.1 更稳。
  //    ⚠️ V22-S2 会把本机实例改为**单端口按路径分流**（届时 console_url 也用 app 端口）。
  if (directPorts() && Number.isInteger(app) && app > 0) {
    return {
      landing_url: `http://127.0.0.1:${app}/`,
      app_url: `http://127.0.0.1:${app}/u`,
      console_url: `http://127.0.0.1:${app + 100}/admin/`,
    };
  }
  // ② 生产 · 已配业务域名 → 子域方案（一个主机名 + 路径分端）
  const host = instanceHost(slug);
  if (host) {
    return {
      landing_url: `https://${host}/`,
      app_url: `https://${host}/u`,
      console_url: `https://${host}/admin/`,
    };
  }
  // ③ 生产 · 无域名 → 对外端口 8443+N（路径分端一致）
  const ext = instanceExternalPort(app);
  const m = /^(https?):\/\/([^/:]+)/i.exec(publicBaseUrl());
  if (!ext || !m) return { landing_url: '', app_url: '', console_url: '' };
  const origin = `${m[1]}://${m[2]}:${ext}`;
  return {
    landing_url: `${origin}/`,
    app_url: `${origin}/u`,
    console_url: `${origin}/admin/`,
  };
}

/** 实例行里的目标机 IP（远程部署时由 `host_info_json` 上报；本机部署为空） */
function hostIpOf(row) {
  try { return String((JSON.parse((row && row.host_info_json) || '{}') || {}).ip || '').trim(); } catch { return ''; }
}

/**
 * **从实例行直接算对外地址** —— 唯一的统一入口。
 *
 * 凡是要拿「某实例的用户端 / 中台地址」的地方都必须用它，**不要各处自己拼**：
 * 2026-10-17 实测就是有三处各拼各的（`publicInstance` / `resolveInstance` / `appUrlOf`），
 * 结果远程部署实例被拼成 `<slug>.<域名>`（DNS 与 nginx 都在终端机器上）→ 点开必然打不开。
 */
function instanceUrlsOf(row) {
  if (!row) return { landing_url: '', app_url: '', console_url: '' };
  return instanceUrls(row.slug, row.app_port, {
    deployMode: row.deploy_mode || 'local',
    hostIp: hostIpOf(row),
    consolePort: row.console_port,
  });
}

module.exports = {
  TERM_PORT,
  publicBaseUrl,
  publicBaseFrom,
  publicUrl,
  publicDomain,
  instanceHost,
  EXT_BASE_PORT,
  APP_PORT_BASE,
  instanceExternalPort,
  instanceUrls,
  instanceUrlsOf,
  hostIpOf,
};
