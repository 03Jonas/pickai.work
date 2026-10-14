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

module.exports = { TERM_PORT, publicBaseUrl, publicUrl, publicDomain, instanceHost };
