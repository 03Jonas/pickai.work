/**
 * 终端平台 · 运行配置（轻量，读环境变量，集中管理）
 *
 * `JAI_TERM_PUBLIC_URL`：终端平台自身的**对外地址**（供实例 Agent 心跳 + 品牌图绝对地址使用）。
 * 本机开发默认 http://127.0.0.1:<端口>；生产部署务必在 systemd 单元里设置（如 https://term.example.com）。
 *
 * `JAI_PUBLIC_DOMAIN`：**对外地址方案的业务域名**（设计说明 §0，如 `example.com`）。
 *   实例对外地址 = `https://<slug>.<JAI_PUBLIC_DOMAIN>`；未设置时终端不生成 nginx 映射、界面只提示"未配置域名"。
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
 * 实例的**对外访问地址**（用户端 / 中台）。
 * · 已配业务域名 → 子域方案：`https://<slug>.<域名>/` 与 `/jaios/`
 * · 未配域名     → 无域名方案：终端 host + 对外端口（`8443+N`）
 *
 * ⚠️ 必须由**后端下发**，前端不可自己拼：实例内部端口只绑 `127.0.0.1`，
 *    且无域名下对外端口是 `8443+N`（不是内部的 4100+N）——前端自己拼会拼成
 *    `http://<host>:4201/jaios/` 这种**必然打不开**的地址（2026-10-15 实测踩坑）。
 */
function instanceUrls(slug, appPort) {
  const host = instanceHost(slug);
  if (host) return { app_url: `https://${host}/`, console_url: `https://${host}/jaios/` };
  const ext = instanceExternalPort(appPort);
  const m = /^(https?):\/\/([^/:]+)/i.exec(publicBaseUrl());
  if (!ext || !m) return { app_url: '', console_url: '' };
  const origin = `${m[1]}://${m[2]}:${ext}`;
  return { app_url: `${origin}/`, console_url: `${origin}/jaios/` };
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
