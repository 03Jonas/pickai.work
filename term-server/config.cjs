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

function publicBaseUrl() {
  const env = String(process.env.JAI_TERM_PUBLIC_URL || '').trim();
  return (env || `http://127.0.0.1:${TERM_PORT}`).replace(/\/+$/, '');
}

/** 对外绝对地址（拼相对路径，如品牌图 /api/uploads/xxx） */
function publicUrl(relPath) {
  const p = String(relPath || '').trim();
  if (!p) return '';
  if (/^https?:\/\//i.test(p)) return p; // 已是绝对地址
  return publicBaseUrl() + (p.startsWith('/') ? p : `/${p}`);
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
function instanceUrls(slug, appPort) {
  const app = Number(appPort);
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

module.exports = {
  TERM_PORT,
  publicBaseUrl,
  publicUrl,
  publicDomain,
  instanceHost,
  EXT_BASE_PORT,
  APP_PORT_BASE,
  instanceExternalPort,
  instanceUrls,
};
