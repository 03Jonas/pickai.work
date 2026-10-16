/**
 * nginx 实例映射（host → 端口）· 生成与应用（设计说明 §6 / §7）
 *
 * 定案口径（2026-10-14 · 子域名地址方案）：
 *   · 实例对外地址 = `https://<slug>.<域名>/`（入口页）、`/u`（用户端）、`/admin/`（中台）
 *   · nginx 用**两张 map**（app / console）把 host 映射到实例端口；未知 host → default 0 → 上层 server 返 444
 *   · slug 为 8 位 Base32 去歧义随机码（31 字符集，约 8529 亿组合；设计说明 §4）
 *   · **渲染与执行分离**：`renderMap()` 是纯函数（可单测）；`applyForInstance()` 负责落盘 + `nginx -t` + reload
 *
 * 平台适配：
 *   · 任何系统都会把「期望配置」写到 `data/nginx-map.expected.conf`（部署时可直接拷贝）
 *   · 只有 Linux 且 nginx 可用时才真正写 `/etc/nginx/conf.d/jai-instances.conf` 并 reload
 *   · **`nginx -t` 不过就回滚**（还原旧内容），并把失败原因交给调用方记入部署任务
 */

const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const cfg = require('./config.cjs');
const logger = require('./logger.cjs');

/** 线上实际加载的映射文件（主 server 块不变，reload 不影响其它 server） */
const CONF_PATH = '/etc/nginx/conf.d/jai-instances.conf';
/** 期望配置落盘位置（任何系统都写，便于部署/排查） */
const EXPECTED_PATH = path.join(__dirname, 'data', 'nginx-map.expected.conf');
/** nginx 可执行文件（Linux） */
const NGINX_BIN = process.env.JAI_NGINX_BIN || 'nginx';

const isLinux = process.platform === 'linux';

/** 实例 → 对外主机名（未配置域名返回 null） */
function hostOf(inst) {
  return cfg.instanceHost(inst && inst.slug);
}

/**
 * 渲染映射段（纯函数）。instances 只取未删除且带 slug 的，按 slug 排序保证 diff 稳定。
 * @returns {{ok:true, text:string, hosts:number} | {ok:false, error:string}}
 */
function renderMap(instances, domain) {
  const d = String(domain || cfg.publicDomain() || '').trim().toLowerCase();
  if (!d) return { ok: false, error: '未配置业务域名（JAI_PUBLIC_DOMAIN）' };

  const rows = (instances || [])
    .filter((i) => i && i.slug && i.status !== 'deleted')
    .map((i) => ({
      host: `${String(i.slug).toLowerCase()}.${d}`,
      app: Number(i.app_port) || 0,
      console: Number(i.console_port) || 0,
    }))
    .sort((a, b) => (a.host < b.host ? -1 : 1));

  const dup = rows.find((r, i) => i > 0 && rows[i - 1].host === r.host);
  if (dup) return { ok: false, error: `映射表存在重复主机名：${dup.host}` };

  const line = (host, port) => `    ${host.padEnd(38)} ${port};`;
  const text = [
    '# pickai.work V2.0 · 实例 host → 端口映射（**由终端平台自动生成，勿手改**）',
    '# 改动路径：终端「实例管理」增删实例 / 改地址码 → term-server 重新渲染本文件 → nginx -t → reload',
    '',
    `map $host $inst_app_port {`,
    `    default              0;`,
    ...rows.map((r) => line(r.host, r.app || 0)),
    `}`,
    ``,
    `map $host $inst_console_port {`,
    `    default              0;`,
    ...rows.map((r) => line(r.host, r.console || 0)),
    `}`,
    ``,
  ].join('\n');

  return { ok: true, text, hosts: rows.length };
}

/** 读当前线上映射内容（不存在返回空串） */
function currentConf() {
  try { return fs.readFileSync(CONF_PATH, 'utf8'); } catch { return ''; }
}

function run(cmd, args) {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: 20000 }, (err, stdout, stderr) => {
      resolve({ code: err ? (err.code === undefined ? 1 : err.code) : 0, stdout: String(stdout || ''), stderr: String(stderr || '') });
    });
  });
}

/** nginx 配置自检（`nginx -t`）；不可用时返回 { ok:false, skipped:true } */
async function nginxTest() {
  const probe = await run(NGINX_BIN, ['-v']);
  if (probe.code !== 0) return { ok: false, skipped: true, error: 'nginx 不可用' };
  const t = await run(NGINX_BIN, ['-t']);
  return { ok: t.code === 0, error: t.code === 0 ? '' : (t.stderr || t.stdout).trim().slice(0, 300) };
}

/** reload nginx（systemd 优先，退回 service/直接信号） */
async function nginxReload() {
  const a = await run('systemctl', ['reload', 'nginx']);
  if (a.code === 0) return { ok: true, via: 'systemctl' };
  const b = await run('service', ['nginx', 'reload']);
  if (b.code === 0) return { ok: true, via: 'service' };
  const c = await run(NGINX_BIN, ['-s', 'reload']);
  return c.code === 0 ? { ok: true, via: 'signal' } : { ok: false, error: (c.stderr || c.stdout).trim().slice(0, 300) };
}

/**
 * 应用当前台账的映射（实例增删 / 改 slug 后调用）。
 * 域名未配置 → 跳过（本机开发常态）；内容无变化 → 跳过；失败 → 回滚并返回错误。
 * @returns {Promise<{ok:boolean, applied:boolean, reason?:string}>}
 */
async function applyAll(instances) {
  const rendered = renderMap(instances);
  if (!rendered.ok) return { ok: true, applied: false, reason: rendered.error };

  // ① 期望配置落盘（任何系统都写，部署/排查用）
  try { fs.writeFileSync(EXPECTED_PATH, rendered.text); } catch { /* 只读文件系统等，不阻塞 */ }

  if (!isLinux) {
    return { ok: true, applied: false, reason: `非 Linux（${process.platform}）：仅生成期望配置 ${EXPECTED_PATH}` };
  }

  const before = currentConf();
  if (before === rendered.text) return { ok: true, applied: false, reason: '映射无变化' };

  try {
    fs.mkdirSync(path.dirname(CONF_PATH), { recursive: true });
    fs.writeFileSync(CONF_PATH, rendered.text);
  } catch (e) {
    return { ok: false, applied: false, reason: `写入 ${CONF_PATH} 失败：${(e && e.message) || e}` };
  }

  const test = await nginxTest();
  if (!test.ok) {
    // 回滚：还原旧内容，绝不让坏配置留在线上
    try { fs.writeFileSync(CONF_PATH, before); } catch { /* 忽略 */ }
    return { ok: false, applied: false, reason: `nginx -t 未通过，已回滚：${test.error || test.reason || ''}` };
  }

  const rl = await nginxReload();
  if (!rl.ok) return { ok: false, applied: false, reason: `nginx reload 失败：${rl.error}` };
  logger.info('nginx 实例映射已更新', { hosts: rendered.hosts });
  return { ok: true, applied: true, hosts: rendered.hosts };
}

/** 单个实例变化后刷新映射（内部按全量台账渲染，保证与台账一致） */
async function applyForInstance(inst) {
  const db = require('./db.cjs'); // 延迟 require，避免与 db.cjs 形成环
  const rows = db.listInstances();
  if (inst && inst.id && !rows.some((r) => r.id === inst.id)) rows.push(inst);
  return applyAll(rows);
}

module.exports = {
  CONF_PATH, EXPECTED_PATH, isLinux,
  hostOf, renderMap, currentConf, applyAll, applyForInstance, nginxTest, nginxReload,
};
