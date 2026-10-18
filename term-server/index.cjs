/**
 * pickai.work V2.0 · 终端管理平台 · 后端服务入口（独立进程 · 独立库）
 *
 * 职责：管理多套「中台 + 用户端」实例——实例台账 / 分组 / 菜单能力目录 / 配置下发 /
 *       授权签发与续期 / 心跳与健康 / 到期通知。**不碰任何实例的业务数据**。
 *
 * 端口：3200（可用环境变量 JAI_TERM_PORT 覆盖）
 * 库：  term-server/data/term.db（独立于所有业务实例的库）
 * 私钥：term-server/keys/（离线文件，**不进库 / 不进 git / 不进镜像**）
 *
 * 路由组织：声明式路由表（method + path 匹配）——所以 v1.0 那条
 *   「GET/DELETE 必须写在 405 守卫之前」的约束在本文件**天然满足**（不依赖书写顺序），
 *   但方法不匹配时仍返回 405（而不是含糊的 404）。
 *
 * 运行：node term-server/index.cjs（或根目录 node start-all.cjs --only=term）
 */

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const db = require('./db.cjs');
const logger = require('./logger.cjs');
const auth = require('./auth.cjs');
const captcha = require('./captcha.cjs');
const termApi = require('./term-api.cjs');
const packageApi = require('./package-api.cjs');
const catalog = require('./menu-catalog.cjs');
const agentApi = require('./agent-api.cjs');
const content = require('./content.cjs');   // V2.2 · 内容库（工作流 / Skill / 知识库）
const upgradeToken = require('./upgrade-token.cjs');   // V2.2 · 升级令牌（外部运维机手动触发升级）
const licenseApi = require('./license-api.cjs');
const licenseKeys = require('./license-keys.cjs');
const mail = require('./mail.cjs');
const notify = require('./notify.cjs');
const media = require('./media.cjs');
const siteApi = require('./site.cjs');   // V2.2 · 平台官网配置（终端独占）
const cfg = require('./config.cjs');
const nginxMap = require('./nginx-map.cjs');
const bootstrapMod = require('./bootstrap.cjs');   // V2.1 · 引导令牌（远程部署）
const { sendJson, readBody, readRaw, parseJson, errorResponse } = require('./http-kit.cjs');

/** V2.1 · 发布包存放目录（`tools/make-release.cjs` 产出；随终端一起备份） */
const RELEASES_DIR = path.join(__dirname, 'releases');
/** V2.1 · 目标机安装脚本（终端以 `GET /install.sh` 提供） */
const INSTALL_SH = path.join(__dirname, '..', 'tools', 'remote', 'install.sh');
/** V2.1 · 宿主 Agent 脚本（终端以 `GET /host-agent.sh` 提供） */
const HOST_AGENT_SH = path.join(__dirname, '..', 'tools', 'remote', 'host-agent.sh');

// 说明：终端「对外地址」的稳健取值统一走 `cfg.publicBaseFrom(req)`（见 config.cjs）——
// 漏配 JAI_TERM_PUBLIC_URL 时按请求头兜底，避免把回环地址写进远程部署命令与实例配置。

const PORT = Number(process.env.JAI_TERM_PORT) || 3200;
// 监听地址：默认仅本机回环 —— 终端是控制平面，外部一律经 nginx（8443）反代进来，
// 不该裸在所有网卡上。与实例后端 JAI_BIND 口径一致。
// 仅在「容器内运行、需被容器外访问」等场景显式设 JAI_TERM_HOST=0.0.0.0。
const HOST = String(process.env.JAI_TERM_HOST || '').trim() || '127.0.0.1';
const SERVICE = 'jai-term';
const VERSION = '2.3.0';
const STARTED_AT = Date.now();

/**
 * 菜单能力目录（终端勾选 → 下发到实例）。
 * 权威源在 ./menu-catalog.cjs（含每个菜单的「标准动作 + 扩展动作」，套餐配置依赖它）。
 * ⚠️ 必须与 v1.0 `server/admin-api.cjs` 的 `CONSOLE_MENUS` 白名单保持一致。
 */
const MENU_CATALOG = catalog.MENU_CATALOG;

// ---------------------------------------------------------------------------
// 公开接口限流（主域统一入口的实例解析）
// ---------------------------------------------------------------------------
/**
 * V2.2 · 实例解析接口按 IP 限流。
 *
 * 解析接口**免登录**且命中即返回实例地址 —— 不限流等于对外开了一个「实例地址枚举器」。
 * 口径：每 IP 每 60s 最多 60 次。
 *   · 真人使用每次点击仅 1 次请求，60/分完全够用；
 *   · 比注册接口（120 次 / 5 分钟）宽松 —— 因为同一出口 IP 背后可能是整个公司（NAT）；
 *   · 即便如此，枚举 8 位 Base32 的 `31^8 ≈ 8.5e11` 个标识在数学上不可能。
 * ⚠️ 计数依赖真实客户端 IP：nginx 侧必须以 `$remote_addr`（而非 `$proxy_add_x_forwarded_for`）
 *    写入 XFF，否则客户端可伪造 XFF 绕过（见 `.tools/deploy-ubuntu/nginx-jai-site.conf`）。
 * 实现与 `agent-api.regThrottle` 同构（固定窗口 + 惰性清理，零依赖）。
 */
const RESOLVE_WINDOW_MS = 60 * 1000;
const RESOLVE_MAX_HITS = 60;
const resolveHits = new Map(); // ip -> { n, until }
let resolveLastSweep = 0;

function resolveThrottle(ip) {
  const now = Date.now();
  if (resolveHits.size > 1000 && now - resolveLastSweep > RESOLVE_WINDOW_MS) {
    resolveLastSweep = now;
    for (const [k, rec] of resolveHits) if (now > rec.until) resolveHits.delete(k);
  }
  const key = String(ip || 'unknown');
  const rec = resolveHits.get(key);
  if (!rec || now > rec.until) {
    resolveHits.set(key, { n: 1, until: now + RESOLVE_WINDOW_MS });
    return { ok: true };
  }
  rec.n += 1;
  if (rec.n > RESOLVE_MAX_HITS) return { ok: false, retryAfterMs: rec.until - now };
  return { ok: true };
}

// ---------------------------------------------------------------------------
// 路由表
// ---------------------------------------------------------------------------
const ROUTES = [];

/** 注册路由：pattern 支持 ':param' 占位 */
function route(method, pattern, handler) {
  const keys = [];
  const re = new RegExp('^' + pattern.replace(/:([A-Za-z0-9_]+)/g, (_, k) => {
    keys.push(k);
    return '([^/]+)';
  }) + '$');
  ROUTES.push({ method, pattern, re, keys, handler });
}

function pathKnown(pathname) {
  return ROUTES.some((r) => r.re.test(pathname));
}

function matchRoute(method, pathname) {
  for (const r of ROUTES) {
    if (r.method !== method) continue;
    const m = r.re.exec(pathname);
    if (!m) continue;
    const params = {};
    r.keys.forEach((k, i) => { params[k] = decodeURIComponent(m[i + 1]); });
    return { handler: r.handler, params };
  }
  return null;
}

/** 鉴权守卫：未登录 → 401 并返回 null；登录 → 返回 { user }（滑动续期走响应头） */
function guard(req, res) {
  const a = auth.requireAuth(req);
  if (!a.ok) {
    sendJson(res, { error: a.error }, 401);
    return null;
  }
  if (a.renewed) res.setHeader('X-Renewed-Token', a.renewed);
  return a;
}

/** 统一业务结果 → HTTP（业务函数返回 { ok, status?, error? }） */
function reply(res, r, okStatus = 200) {
  if (r.ok) return sendJson(res, r, okStatus);
  return sendJson(res, { error: r.error || '操作失败' }, r.status || 400);
}

// ---------------------------------------------------------------------------
// GET 路由
// ---------------------------------------------------------------------------

/** 健康检查（探活用） */
route('GET', '/health', async (req, res) => {
  // 安全审计 2026-10-14 · L-3：公开探活接口**不回库表明细**（原返回 file / tables / missing）
  const sc = db.selfCheck();
  return sendJson(res, {
    ok: sc.ok,
    service: SERVICE,
    version: VERSION,
    uptimeSec: Math.round((Date.now() - STARTED_AT) / 1000),
  }, sc.ok ? 200 : 503);
});

/** 终端平台自身信息（自检 / 排障用；**不回库表明细**，防信息泄露 · 安全审计 2026-10-14 · L-3） */
route('GET', '/api/term/health', async (req, res) => {
  const sc = db.selfCheck();
  return sendJson(res, { ok: sc.ok, service: SERVICE, version: VERSION }, sc.ok ? 200 : 503);
});

/** 会话校验（前端每次进入用它判断登录态是否有效） */
route('GET', '/api/term/me', async (req, res) => {
  const a = guard(req, res);
  if (!a) return undefined;
  return sendJson(res, { ok: true, user: a.user });
});

/** 菜单能力目录（终端配置套餐用）：菜单清单 + 各菜单的单功能按钮 + 四类配额定义 */
route('GET', '/api/term/menu-catalog', async (req, res) => {
  const a = guard(req, res);
  if (!a) return undefined;
  return sendJson(res, { ok: true, catalog: MENU_CATALOG, features: catalog.MENU_FEATURES, quotas: catalog.QUOTA_DEFS });
});

// ---------------------------------------------------------------------------
// 套餐管理（2026-10-14）：菜单 + 操作按钮权限 + 三类配额
// ⚠️ 具体路径（/packages/selectable）必须注册在 /packages/:id 之前，否则被段通配抢走
// ---------------------------------------------------------------------------
route('GET', '/api/term/packages', async (req, res) => {
  const a = guard(req, res);
  if (!a) return undefined;
  return reply(res, packageApi.listPackages());
});

route('GET', '/api/term/packages/selectable', async (req, res) => {
  const a = guard(req, res);
  if (!a) return undefined;
  return reply(res, packageApi.selectablePackages());
});

route('POST', '/api/term/packages', async (req, res) => {
  const a = guard(req, res);
  if (!a) return undefined;
  const body = await readBody(req);
  return reply(res, packageApi.createPackage(body || {}));
});

route('GET', '/api/term/packages/:id', async (req, res, params) => {
  const a = guard(req, res);
  if (!a) return undefined;
  return reply(res, packageApi.getPackage(params.id));
});

/** 该套餐占用的实例清单（列表「占用实例」列点击 → 侧拉查看） */
route('GET', '/api/term/packages/:id/instances', async (req, res, params) => {
  const a = guard(req, res);
  if (!a) return undefined;
  return reply(res, packageApi.listPackageInstances(params.id));
});

route('POST', '/api/term/packages/:id', async (req, res, params) => {
  const a = guard(req, res);
  if (!a) return undefined;
  const body = await readBody(req);
  return reply(res, packageApi.updatePackage(params.id, body || {}));
});

/** 启停套餐（body: { status: active | disabled }） */
route('POST', '/api/term/packages/:id/status', async (req, res, params) => {
  const a = guard(req, res);
  if (!a) return undefined;
  const body = await readBody(req);
  return reply(res, packageApi.setPackageStatus(params.id, body && body.status));
});

route('DELETE', '/api/term/packages/:id', async (req, res, params) => {
  const a = guard(req, res);
  if (!a) return undefined;
  return reply(res, packageApi.removePackage(params.id));
});

// ---------------------------------------------------------------------------
// V2.2 · 内容库（工作流 / Skill / 知识库）—— 终端侧定位：**看 / 改 / 推**（不做「新建」）
// 内容只从中台上传而来（POST /api/agent/upload-content）；分配写入 content_assignments，
// 「推送」= 重算受影响实例的期望态 + bump 版本 → 由既有心跳对账送达（≤60s、离线不丢、幂等）。
// ---------------------------------------------------------------------------

/**
 * C5 · 把某内容的分配结果推送到受影响实例（重算期望态 + bump 版本）。
 * @returns {string[]} 已刷新的实例 id 列表
 */
function pushContentToTargets(type, id) {
  const ids = content.affectedInstances(type, id);
  const done = [];
  for (const iid of ids) {
    try {
      if (termApi.refreshInstanceConfig(iid)) done.push(iid);
    } catch (err) {
      logger.warn('内容推送失败', { content: `${type}:${id}`, instance: iid, err: String(err.message || err) });
    }
  }
  return done;
}

route('GET', '/api/term/content/:type', async (req, res, params) => {
  const a = guard(req, res);
  if (!a) return undefined;
  return reply(res, content.listContent(params.type));
});

route('GET', '/api/term/content/:type/:id', async (req, res, params) => {
  const a = guard(req, res);
  if (!a) return undefined;
  const item = content.getContent(params.type, params.id);
  if (!item) return reply(res, { ok: false, status: 404, error: '内容不存在' });
  // 详情一并给出「已分配目标」——分发弹窗回显当前目标用
  return reply(res, { ok: true, item, assignments: content.listContentAssignments(params.type, params.id) });
});

// ⚠️ 批量路由必须注册在 `POST /api/term/content/:type/:id` **之前** ——
//    `/content/workflow/batch-delete` 同样只有三段，按注册顺序会被 `:id` 抢先吃掉
/** 批量删除（对齐中台「知识库批量删除」：工具行进按钮 → 列表勾选 → 确认弹窗一次删） */
route('POST', '/api/term/content/:type/batch-delete', async (req, res, params) => {
  const a = guard(req, res);
  if (!a) return undefined;
  const body = await readBody(req);
  return reply(res, content.batchDelete(params.type, body && body.ids));
});

/** 批量移动到分组（对齐中台「工作流批量调整分组」：工具栏进按钮 → 列表勾选 → 弹窗选目标组） */
route('POST', '/api/term/content/:type/batch-group', async (req, res, params) => {
  const a = guard(req, res);
  if (!a) return undefined;
  const body = await readBody(req);
  return reply(res, content.batchMoveToGroup(params.type, body && body.ids, body && body.groupId));
});

/** 批量分发（同一组目标，**replace 语义**）→ 受影响实例**去重后统一推送**（版本只 bump 一次） */
route('POST', '/api/term/content/:type/batch-assign', async (req, res, params) => {
  const a = guard(req, res);
  if (!a) return undefined;
  const body = await readBody(req);
  const r = content.batchAssign(params.type, body && body.ids, body && body.targets, { operator: a.user && a.user.username });
  const pushed = [];
  if (r.ok) {
    for (const iid of (r.affected || [])) {
      try { if (termApi.refreshInstanceConfig(iid)) pushed.push(iid); }
      catch (err) { logger.warn('内容批量分发推送失败', { instance: iid, err: String(err.message || err) }); }
    }
  }
  const { affected, ...rest } = r;   // `affected` 是内部字段，不外泄
  return reply(res, { ...rest, pushed });
});

/**
 * 批量上架 / 下架（工作流市场）。
 * ⚠️ 与分发**正交** —— 只改市场可见性，不动任何 assignment，故**无需推送**（不 bump 版本）。
 */
route('POST', '/api/term/content/:type/batch-market', async (req, res, params) => {
  const a = guard(req, res);
  if (!a) return undefined;
  const body = await readBody(req);
  return reply(res, content.batchSetContentMarketVisible(params.type, body && body.ids, body && body.visible));
});

/** 单条上架 / 下架（工作流市场） */
route('POST', '/api/term/content/:type/:id/market', async (req, res, params) => {
  const a = guard(req, res);
  if (!a) return undefined;
  const body = await readBody(req);
  return reply(res, content.setContentMarketVisible(params.type, params.id, body && body.visible));
});

/** 编辑（**元信息级**：名称/描述/启用/挂载关系/正文；节点配置本体不在可改范围） */
route('POST', '/api/term/content/:type/:id', async (req, res, params) => {
  const a = guard(req, res);
  if (!a) return undefined;
  const body = await readBody(req);
  return reply(res, content.updateContent(params.type, params.id, body || {}));
});

route('DELETE', '/api/term/content/:type/:id', async (req, res, params) => {
  const a = guard(req, res);
  if (!a) return undefined;
  return reply(res, content.deleteContent(params.type, params.id));
});

/** 分配（**replace 语义**：body.targets = [{targetType:'instance'|'group', targetId}] 为最终结果集）→ 分配后立即推送 */
route('POST', '/api/term/content/:type/:id/assign', async (req, res, params) => {
  const a = guard(req, res);
  if (!a) return undefined;
  const body = await readBody(req);
  const r = content.assign(params.type, params.id, body && body.targets, { operator: a.user && a.user.username });
  const pushed = r.ok ? pushContentToTargets(params.type, params.id) : [];
  return reply(res, { ...r, pushed });
});

/**
 * 撤回**单条分发记录**（2026-10-17；一次撤「内容 × 目标」这一条，分组目标则摘除其展开的全部实例）
 * → 撤回同样要推送（让实例期望态摘掉这些内容）。**不删实例本地内容**（设计说明 §4.4）。
 * ⚠️ 路径 5 段（/content/dispatch-logs/:id/revoke），不会被 4 段的 `/content/:type/:id/...` 抢先匹配。
 */
route('POST', '/api/term/content/dispatch-logs/:id/revoke', async (req, res, params) => {
  const a = guard(req, res);
  if (!a) return undefined;
  const r = content.revokeDispatchLog(params.id, { operator: a.user && a.user.username });
  const pushed = [];
  if (r.ok) {
    for (const iid of r.affected || []) {
      try { if (termApi.refreshInstanceConfig(iid)) pushed.push(iid); }
      catch (err) { logger.warn('内容撤回推送失败', { log: params.id, instance: iid, err: String(err.message || err) }); }
    }
  }
  return reply(res, { ...r, pushed });
});

/** 移动到分组（body.groupId；空 / 未分组哨兵 → 归未分组） */
route('POST', '/api/term/content/:type/:id/group', async (req, res, params) => {
  const a = guard(req, res);
  if (!a) return undefined;
  const body = await readBody(req);
  return reply(res, content.moveToGroup(params.type, params.id, body && body.groupId));
});

/** 目标（实例 / 分组）已分配的内容清单 */
route('GET', '/api/term/content-targets/:targetType/:targetId', async (req, res, params) => {
  const a = guard(req, res);
  if (!a) return undefined;
  return reply(res, content.assignmentsOfTarget(params.targetType, params.targetId));
});

// 内容分组（**仅终端内整理用**：不参与推送、不带去实例、不与中台同步）
route('GET', '/api/term/content-groups/:type', async (req, res, params) => {
  const a = guard(req, res);
  if (!a) return undefined;
  return reply(res, content.listGroups(params.type));
});

/**
 * 中台菜单顺序（2026-10-17；**全局一套**，所有实例共用，与套餐无关）。
 * GET 读当前配置；POST 保存后**遍历所有实例**重算配置（bump config_version）→ 下次心跳即生效。
 * ⚠️ 实例中台侧对应功能已设为只读（`MenuConfigDialog` 的 source==='terminal'），统一在这里配。
 */
route('GET', '/api/term/console-menu', async (req, res) => {
  const a = guard(req, res);
  if (!a) return undefined;
  return reply(res, { ok: true, items: db.listConsoleMenuSettings() });
});

route('POST', '/api/term/console-menu', async (req, res) => {
  const a = guard(req, res);
  if (!a) return undefined;
  const body = await readBody(req);
  const r = db.saveConsoleMenuSettings(body && body.items);
  if (!r.ok) return reply(res, r, r.status || 400);
  // 全局配置 → 所有实例都要重新拉一次（刷新失败的只记日志，不阻断保存）
  let refreshed = 0;
  for (const inst of db.listInstances()) {
    try { if (termApi.refreshInstanceConfig(inst.id)) refreshed += 1; }
    catch (err) { logger.warn('菜单顺序：实例配置刷新失败', { instance: inst.id, err: String(err.message || err) }); }
  }
  return reply(res, { ...r, refreshed });
});

route('POST', '/api/term/content-groups/:type', async (req, res, params) => {
  const a = guard(req, res);
  if (!a) return undefined;
  const body = await readBody(req);
  return reply(res, content.saveGroup(params.type, body || {})); // {id?} 有 id 改名，无 id 新建
});

route('DELETE', '/api/term/content-groups/:id', async (req, res, params) => {
  const a = guard(req, res);
  if (!a) return undefined;
  return reply(res, content.deleteGroup(params.id));
});

/**
 * 分发操作日志（**只增不改**的流水）：什么内容 · 何时 · 分发/撤回 · 给了哪个目标 · 实际落到哪些实例。
 * ⚠️ 独立前缀 `content-logs` —— 若写成 `/content/:type` 会被内容列表路由吃掉（返回「未知内容类型」）。
 */
route('GET', '/api/term/content-logs', async (req, res) => {
  const a = guard(req, res);
  if (!a) return undefined;
  return reply(res, content.listDispatchLogs(500));
});

/** 分组树（两级 + 未分组虚拟组 + 各组实例计数） */
route('GET', '/api/term/groups', async (req, res) => {
  const a = guard(req, res);
  if (!a) return undefined;
  return sendJson(res, { ok: true, ...termApi.listGroupTree() });
});

/** 实例列表（?groupId=all|__ungrouped__|<gid>） */
route('GET', '/api/term/instances', async (req, res, params) => {
  const a = guard(req, res);
  if (!a) return undefined;
  const url = new URL(req.url, `http://localhost:${PORT}`);
  const groupId = url.searchParams.get('groupId') || 'all';
  return sendJson(res, { ok: true, instances: termApi.listInstances({ groupId }) });
});

/**
 * 回收站（2026-10-15）：已软删除的实例（数据完整保留，可恢复 / 可物理删除）。
 * ⚠️ 注册在 `:id` 单段路由之前更稳——虽然当前 GET 没有 `/instances/:id`，
 *    但 `pathKnown`（405 守卫）按整表匹配，字面量优先更符合直觉。
 */
route('GET', '/api/term/instances/trash', async (req, res) => {
  const a = guard(req, res);
  if (!a) return undefined;
  return sendJson(res, { ok: true, instances: termApi.listTrashInstances() });
});

/**
 * 终端平台**自身品牌**的公开只读子集（未登录可读）。
 *
 * 为什么单独开这个口：终端登录页与浏览器标签在**登录前**就要展示品牌（背景 / logo / 名称 / 版权 / 备案），
 * 而下面 /api/term/brand 需要鉴权 → 未登录一律 401，前端只能退化成内置默认样式。
 *
 * ⚠️ 只返回 TERMINAL_BRAND_KEYS（终端自己的界面字段），刻意**不含**：
 *    · 实例默认品牌（console_* / app_*）—— 属实例侧配置，不该由控制平面公开；
 *    · keys（字段清单）与 meta（默认固化状态）—— 属内部信息。
 * 管理页（BrandPage）仍走鉴权接口取全量 + keys + meta。
 */
route('GET', '/api/term/brand/public', async (req, res) => {
  const all = termApi.getBrand();
  const brand = {};
  for (const k of termApi.TERMINAL_BRAND_KEYS) brand[k] = all[k] || '';
  return sendJson(res, { ok: true, brand });
});

/**
 * V2.2 · 主域统一入口的实例解析（**公开 · 免登录**）
 *
 * `pickai.work/u` 与 `pickai.work/admin` 输入「实例标识（slug）」或「实例名称」
 * → 返回该实例用户端 / 中台的**对外绝对地址**（由后端算，前端不拼 —— 无域名形态下
 *   对外端口是 `8443+N`，前端拼不出来）。
 *
 * 约束（理由见 `term-api.resolveInstanceUrl` 注释与设计说明 §2.2）：
 *   精确匹配 / 只回 URL / 失败文案统一 / 按 IP 限流 / 用 POST（不进 URL 日志与浏览器历史）。
 */
route('POST', '/api/term/resolve', async (req, res) => {
  const gate = resolveThrottle(auth.clientIp(req));
  if (!gate.ok) {
    return sendJson(res, { ok: false, error: `请求过于频繁，请 ${Math.ceil(gate.retryAfterMs / 1000)} 秒后再试` }, 429);
  }
  const body = await readBody(req);
  const r = termApi.resolveInstanceUrl(body && body.key, body && body.target);
  // ⚠️ 失败响应**必须带 `ok: false`**：官网靠它区分「本接口的业务失败」与
  //    「接口本身不存在」（终端未升级时返 404 `{"error":"未知接口"}`）——
  //    否则会把「后端没升级」误报成「未找到该实例」，排查时会以为是标识输错。
  if (!r.ok) return sendJson(res, { ok: false, error: r.error }, r.status || 404);
  // 地址随配置可改 → 禁缓存
  return sendJsonNoStore(res, { ok: true, url: r.url });
});

/** 母品牌默认档（实例首建时继承为默认值） */
route('GET', '/api/term/brand', async (req, res) => {
  const a = guard(req, res);
  if (!a) return undefined;
  return sendJson(res, {
    ok: true,
    brand: termApi.getBrand(),
    keys: termApi.BRAND_KEYS,
    meta: termApi.brandMeta(),   // { frozen, frozenAt, frozenCount }：默认配置来源
  });
});

/** 当前部署方式（容器 / 本机多进程）+ 运行环境自检 */
route('GET', '/api/term/driver', async (req, res) => {
  const a = guard(req, res);
  if (!a) return undefined;
  return sendJson(res, { ok: true, ...(await termApi.driverInfo()) });
});

/** 实例实时运行状态（顺带纠正台账状态） */
route('GET', '/api/term/instances/:id/status', async (req, res, params) => {
  const a = guard(req, res);
  if (!a) return undefined;
  return reply(res, await termApi.instanceRuntimeStatus(params.id));
});

/** 实例日志尾部（?which=server|web） */
route('GET', '/api/term/instances/:id/log', async (req, res, params) => {
  const a = guard(req, res);
  if (!a) return undefined;
  const url = new URL(req.url, `http://localhost:${PORT}`);
  return reply(res, await termApi.instanceLog(params.id, url.searchParams.get('which') || 'server'));
});

/** 实例操作历史（部署 / 启停 / 重启） */
route('GET', '/api/term/instances/:id/jobs', async (req, res, params) => {
  const a = guard(req, res);
  if (!a) return undefined;
  return reply(res, termApi.instanceJobs(params.id));
});

/** 母品牌图片（**公开静态**，无需登录——品牌图要能在登录页等位置直接引用）。
 *  路径语义与 v1.0 一致（/api/uploads/xxx）：uploads → assets/ 回退（内置 logo 与壁纸）。 */
route('GET', '/api/uploads/:file', async (req, res, params) => {
  const fp = media.readUpload(params.file);
  if (!fp) return sendJson(res, { error: '文件不存在' }, 404);
  try {
    const buf = fs.readFileSync(fp);
    res.statusCode = 200;
    res.setHeader('Content-Type', media.contentTypeOf(params.file));
    // 文件名由服务端生成（唯一），可长缓存
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.end(buf);
  } catch (err) {
    logger.warn('读取图片失败', { file: params.file, err: String(err.message || err) });
    return sendJson(res, { error: '文件读取失败' }, 500);
  }
  return undefined;
});

// ---------------------------------------------------------------------------
// DELETE 路由
// ---------------------------------------------------------------------------

/** 删除分组（有子分组或有实例 → 拒绝） */
route('DELETE', '/api/term/groups/:id', async (req, res, params) => {
  const a = guard(req, res);
  if (!a) return undefined;
  return reply(res, termApi.deleteGroup(params.id));
});

/** 删除实例（软删除：标 deleted + 停容器释放端口，数据保留；物理删除走 POST /purge） */
route('DELETE', '/api/term/instances/:id', async (req, res, params) => {
  const a = guard(req, res);
  if (!a) return undefined;
  return reply(res, await termApi.softDeleteInstance(params.id));
});

// ---------------------------------------------------------------------------
// POST 路由
// ---------------------------------------------------------------------------

/** 登录图形验证码（与 v1.0 `server/captcha.cjs` 同构）：返回 { id, svg }；5 分钟有效、一次性 */
route('GET', '/api/term/auth/captcha', async (req, res) => {
  const c = captcha.generate();
  const payload = { ok: true, id: c.id, svg: c.svg };
  if (process.env.JAI_CAPTCHA_DEV === '1') payload.devText = c.text;
  return sendJson(res, payload);
});

/** 登录（账号 + 密码 + 图形验证码；失败锁定在 auth.cjs：同 IP + 账号连续失败 5 次锁 10 分钟） */
route('POST', '/api/term/auth/login', async (req, res) => {
  const body = await readBody(req);
  // 图形验证码在账号密码校验**之前**一次性消费（防撞库；无论密码对错都作废）
  //
  // ⚠️ `JAI_CAPTCHA_DEV=1` 时**整体跳过**验证码校验 —— 本机 QA 回归脚本（无验证码）才能直接登录。
  //    该开关只允许在**本机开发**使用：终端后端默认只绑 127.0.0.1，且生产 systemd 单元**不设置**它。
  if (process.env.JAI_CAPTCHA_DEV !== '1') {
    const cap = captcha.verify(body && body.captchaId, body && body.captcha);
    if (!cap.ok) return sendJson(res, { ok: false, error: cap.error }, 401);
  }
  const r = auth.login({
    username: body && body.username,
    password: body && body.password,
    ip: auth.clientIp(req),
  });
  return reply(res, r);
});

/** 自助修改密码（旧 token 随之失效，返回新 token 避免前端被迫重登） */
route('POST', '/api/term/auth/change-password', async (req, res) => {
  const a = guard(req, res);
  if (!a) return undefined;
  const body = await readBody(req);
  return reply(res, auth.changePassword(a.user.id, body && body.oldPassword, body && body.newPassword));
});

// ---------------------------------------------------------------------------
// 终端账号管理（2026-10-14）：多管理员；所有账号权限相同，仅区分启用 / 停用
// ---------------------------------------------------------------------------

/** 账号列表（对外裁剪，不含口令）；附带当前登录账号 id 供前端标「当前账号」 */
route('GET', '/api/term/accounts', async (req, res) => {
  const a = guard(req, res);
  if (!a) return undefined;
  return sendJson(res, { ok: true, accounts: auth.listAccounts(), currentId: a.user.id });
});

/** 新增账号（body: { username, password, nickname?, email? }） */
route('POST', '/api/term/accounts', async (req, res) => {
  const a = guard(req, res);
  if (!a) return undefined;
  const body = await readBody(req);
  return reply(res, auth.createAccount(body || {}), 201);
});

/** 编辑账号（body: { nickname?, email? }；用户名不可改） */
route('POST', '/api/term/accounts/:id', async (req, res, params) => {
  const a = guard(req, res);
  if (!a) return undefined;
  const body = await readBody(req);
  return reply(res, auth.updateAccount(params.id, body || {}));
});

/** 启用 / 停用（body: { status: 'active' | 'disabled' }） */
route('POST', '/api/term/accounts/:id/status', async (req, res, params) => {
  const a = guard(req, res);
  if (!a) return undefined;
  const body = await readBody(req);
  return reply(res, auth.setAccountStatus(params.id, body && body.status, { operatorId: a.user.id }));
});

/** 重置指定账号的密码（body: { password }） */
route('POST', '/api/term/accounts/:id/password', async (req, res, params) => {
  const a = guard(req, res);
  if (!a) return undefined;
  const body = await readBody(req);
  return reply(res, auth.resetAccountPassword(params.id, body && body.password));
});

/** 新建 / 改名分组（body: { id?, name, parentId? }） */
route('POST', '/api/term/groups', async (req, res) => {
  const a = guard(req, res);
  if (!a) return undefined;
  const body = await readBody(req);
  return reply(res, termApi.saveGroup(body || {}));
});

/** 新建实例（body: { name, groupId?, adminEmail?, expiresAt?, graceDays?, menuKeys? }） */
route('POST', '/api/term/instances', async (req, res) => {
  const a = guard(req, res);
  if (!a) return undefined;
  const body = await readBody(req);
  return reply(res, await termApi.createInstance(body || {}), 201);
});

/** 批量调整实例分组（多选）body: { ids: [...], groupId }（空 = 未分组） */
route('POST', '/api/term/instances/batch-group', async (req, res) => {
  const a = guard(req, res);
  if (!a) return undefined;
  const body = await readBody(req);
  return reply(res, termApi.batchMoveInstances(body && body.ids, body && body.groupId));
});

/**
 * 从回收站恢复实例（2026-10-15；软删除的逆操作）。
 * 端口被新实例占用 → 409 拒绝；slug 被复用 → 自动重生成。恢复后重算期望配置并刷新 nginx 映射。
 */
route('POST', '/api/term/instances/:id/restore', async (req, res, params) => {
  const a = guard(req, res);
  if (!a) return undefined;
  return reply(res, await termApi.restoreInstance(params.id));
});

/** 编辑实例（body: 同上任一字段） */
route('POST', '/api/term/instances/:id', async (req, res, params) => {
  const a = guard(req, res);
  if (!a) return undefined;
  const body = await readBody(req);
  return reply(res, termApi.updateInstance(params.id, body || {}));
});

/**
 * 修改实例对外地址码（slug）—— 设计说明 §4/§7。
 * body: { slug }：留空 = 重新随机生成；给了则按自定义规则校验（保留字/唯一性）。
 * 改完重算期望配置并刷新 nginx 映射（本机非 Linux 时只落期望配置）。
 */
route('POST', '/api/term/instances/:id/slug', async (req, res, params) => {
  const a = guard(req, res);
  if (!a) return undefined;
  const body = await readBody(req);
  return reply(res, termApi.changeInstanceSlug(params.id, body && body.slug));
});

/** nginx 实例映射状态（域名是否配置 / 当前生效内容 / 期望内容 / 平台支持情况） */
route('GET', '/api/term/nginx-map', async (req, res) => {
  const a = guard(req, res);
  if (!a) return undefined;
  const rendered = nginxMap.renderMap(db.listInstances());
  return sendJson(res, {
    ok: true,
    domain: cfg.publicDomain() || null,
    platform: process.platform,
    linuxSupported: nginxMap.isLinux,
    hosts: rendered.ok ? rendered.hosts : 0,
    renderError: rendered.ok ? null : rendered.error,
    current: nginxMap.currentConf() || null,
    expected: rendered.ok ? rendered.text : null,
  });
});

/** 保存母品牌默认档（白名单字段，逐字段写） */
route('POST', '/api/term/brand', async (req, res) => {
  const a = guard(req, res);
  if (!a) return undefined;
  const body = await readBody(req);
  return reply(res, termApi.saveBrand(body || {}));
});

/**
 * 「设为默认」：把**当前生效的整套品牌**全量固化为默认配置。
 * 今后新建实例的初始品牌、以及各区块「恢复默认」的取值，都以这套为准。
 * ⚠️ 不影响已部署实例（设计上「品牌只做默认」，实例侧写一次后各自管理）。
 */
route('POST', '/api/term/brand/freeze-default', async (req, res) => {
  const a = guard(req, res);
  if (!a) return undefined;
  return reply(res, termApi.freezeBrandDefault({ createdBy: a.user.id }));
});

/** 清除固化 → 回到代码里的出厂默认 */
route('POST', '/api/term/brand/clear-default', async (req, res) => {
  const a = guard(req, res);
  if (!a) return undefined;
  return reply(res, termApi.clearBrandDefault());
});

/** 上传母品牌图片（body: { dataUrl }；2MB 图 → base64 约 2.7MB，故单独放宽请求体上限） */
route('POST', '/api/term/brand/upload', async (req, res) => {
  const a = guard(req, res);
  if (!a) return undefined;
  const body = await readBody(req, { maxBytes: 4 * 1024 * 1024 });
  return reply(res, media.uploadBrandImage(body && body.dataUrl, 'brand'));
});

// ---------------------------------------------------------------------------
// V2.2 · 平台官网配置（**终端独占**）
//   公开只读 /api/term/site/public（首页）与 /api/term/site/page/:slug（按页）供平台官网静态站取数；其余全部需终端账号。
//   ⚠️ `/site/public` 必须注册在 `/site/:id` 之前（声明式路由按注册顺序匹配）。
// ---------------------------------------------------------------------------

/** 公开只读：官网首页配置（未登录可读；无首页 → config: null） */
route('GET', '/api/term/site/public', async (req, res) => reply(res, siteApi.publicSite()));

/**
 * 公开只读：**按设计 id** 取官网某一页（未登录可读；官网 `?p=<id>` 用）。
 * ⚠️ 与 `/site/:id`（三段）不冲突（本路由四段）；也不会被 `/site/:id` 吃掉。
 */
route('GET', '/api/term/site/page/:id', async (req, res, params) => reply(res, siteApi.publicSiteById(params.id)));

/** 设计列表（不含 config 本体） */
route('GET', '/api/term/site', async (req, res) => {
  const a = guard(req, res);
  if (!a) return undefined;
  return reply(res, siteApi.listSites());
});

/** 单个设计（含 config） */
route('GET', '/api/term/site/:id', async (req, res, params) => {
  const a = guard(req, res);
  if (!a) return undefined;
  return reply(res, siteApi.getSite(params.id));
});

/** 新建 / 保存设计（body: { id?, name, config }） */
route('POST', '/api/term/site', async (req, res) => {
  const a = guard(req, res);
  if (!a) return undefined;
  const body = await readBody(req, { maxBytes: 1024 * 1024 });
  return reply(res, siteApi.saveSite(body));
});

/** 上传官网图片（body: { dataUrl }）→ 复用终端既有公开图片通道 /api/uploads/site-*.png */
route('POST', '/api/term/site/upload', async (req, res) => {
  const a = guard(req, res);
  if (!a) return undefined;
  const body = await readBody(req, { maxBytes: 4 * 1024 * 1024 });
  return reply(res, media.uploadBrandImage(body && body.dataUrl, 'site'));
});

/** 启用设计（唯一 active） */
route('POST', '/api/term/site/:id/activate', async (req, res, params) => {
  const a = guard(req, res);
  if (!a) return undefined;
  return reply(res, siteApi.activateSite(params.id));
});

/** 复制设计（副本不启用） */
route('POST', '/api/term/site/:id/duplicate', async (req, res, params) => {
  const a = guard(req, res);
  if (!a) return undefined;
  return reply(res, siteApi.duplicateSite(params.id));
});

/** 删除设计（启用中的不可删 → 409） */
route('DELETE', '/api/term/site/:id', async (req, res, params) => {
  const a = guard(req, res);
  if (!a) return undefined;
  return reply(res, siteApi.removeSite(params.id));
});

/** 部署实例（body: { recreate? }；recreate = 重建，保留数据） */
route('POST', '/api/term/instances/:id/deploy', async (req, res, params) => {
  const a = guard(req, res);
  if (!a) return undefined;
  const body = await readBody(req);
  return reply(res, await termApi.deployInstance(params.id, {
    recreate: !!(body && body.recreate),
    createdBy: a.user.id,
  }));
});

/** 实例启停 / 重启（body: { action: start | stop | restart }） */
route('POST', '/api/term/instances/:id/lifecycle', async (req, res, params) => {
  const a = guard(req, res);
  if (!a) return undefined;
  const body = await readBody(req);
  return reply(res, await termApi.lifecycleInstance(params.id, body && body.action, { createdBy: a.user.id }));
});

/** 单实例心跳健康（看板：最后心跳 / 在线判定 / 版本 / 健康摘要 / 心跳历史） */
route('GET', '/api/term/instances/:id/health', async (req, res, params) => {
  const a = guard(req, res);
  if (!a) return undefined;
  return reply(res, agentApi.instanceHealth(params.id));
});

/** 重置实例管理员密码（终端 → 期望态下发 → 实例改密 → 回执；body: { password }） */
route('POST', '/api/term/instances/:id/reset-admin-password', async (req, res, params) => {
  const a = guard(req, res);
  if (!a) return undefined;
  const body = await readBody(req);
  return reply(res, agentApi.setPendingAdminReset(params.id, body && body.password));
});

// ---------------------------------------------------------------------------
// M4 · 授权与期限
// ---------------------------------------------------------------------------

/** 签名密钥信息（公钥 / 指纹 / 存放位置；前端展示 + 轮换核对） */
route('GET', '/api/term/license/key', async (req, res) => {
  const a = guard(req, res);
  if (!a) return undefined;
  return sendJson(res, { ok: true, key: licenseKeys.keyInfo() });
});

/** 单实例授权概览（最近记录 + 完整历史） */
route('GET', '/api/term/instances/:id/license', async (req, res, params) => {
  const a = guard(req, res);
  if (!a) return undefined;
  const inst = db.findInstance(params.id);
  if (!inst) return sendJson(res, { error: '实例不存在' }, 404);
  return sendJson(res, {
    ok: true,
    overview: licenseApi.overview(inst),
    history: db.listLicenses(params.id),
    keyFingerprint: licenseKeys.keyInfo().fingerprint,
  });
});

/** 签发 / 续期（body: { expiresAt, graceDays? }）——续期 = 再签一次（新增一条记录） */
route('POST', '/api/term/instances/:id/license/issue', async (req, res, params) => {
  const a = guard(req, res);
  if (!a) return undefined;
  const body = await readBody(req);
  const r = licenseApi.issue(params.id, {
    expiresAt: body && body.expiresAt,
    graceDays: body && body.graceDays,
    createdBy: a.user.id,
    note: body && body.note,
  });
  if (!r.ok) return reply(res, r);
  // 续期确认通知（旁路；失败不影响签发结果）
  const inst = db.findInstance(params.id);
  if (inst) notify.notifyRenewed(inst, r.license.expires_at).catch((e) => {
    logger.warn('续期通知发送失败', { instanceId: params.id, err: String((e && e.message) || e) });
  });
  return sendJson(res, { ok: true, license: r.license, file: r.file, overview: licenseApi.overview(inst) });
});

/** 吊销某条授权（body: { licenseId }） */
route('POST', '/api/term/license/revoke', async (req, res) => {
  const a = guard(req, res);
  if (!a) return undefined;
  const body = await readBody(req);
  return reply(res, licenseApi.revoke(body && body.licenseId, { createdBy: a.user.id }));
});

// ---------------------------------------------------------------------------
// M4 · 到期通知流水
// ---------------------------------------------------------------------------

route('GET', '/api/term/notify-logs', async (req, res) => {
  const a = guard(req, res);
  if (!a) return undefined;
  const u = new URL(req.url, `http://localhost:${PORT}`);
  const instanceId = u.searchParams.get('instanceId');
  const logs = instanceId ? db.listNotifyLogs(instanceId, 200) : db.listNotifyLogsAll(200);
  return sendJson(res, { ok: true, logs });
});

/** 手动重发（body: { instanceId, node, expiresAtKey? }） */
route('POST', '/api/term/notify-logs/resend', async (req, res) => {
  const a = guard(req, res);
  if (!a) return undefined;
  const body = await readBody(req);
  return reply(res, await notify.resend(body && body.instanceId, body && body.node, body && body.expiresAtKey));
});

/** 立即全量扫描一次（补发「该发未发」） */
route('POST', '/api/term/notify-logs/scan', async (req, res) => {
  const a = guard(req, res);
  if (!a) return undefined;
  const r = await notify.scanAll({ logger });
  return sendJson(res, { ok: true, result: r });
});

// ---------------------------------------------------------------------------
// M4 · 终端邮件服务（SMTP 配置 + 模板 + 测试发信）
// ---------------------------------------------------------------------------

route('GET', '/api/term/mail', async (req, res) => {
  const a = guard(req, res);
  if (!a) return undefined;
  return sendJson(res, { ok: true, config: mail.publicConfig(), hint: mail.configHint() });
});

route('POST', '/api/term/mail', async (req, res) => {
  const a = guard(req, res);
  if (!a) return undefined;
  const body = await readBody(req);
  return reply(res, mail.saveConfig(body || {}));
});

/** 测试发信（body: { to, override? }）——可用页面上尚未保存的值直接试发 */
route('POST', '/api/term/mail/test', async (req, res) => {
  const a = guard(req, res);
  if (!a) return undefined;
  const body = await readBody(req);
  return reply(res, await mail.sendTest(body && body.to, (body && body.override) || {}));
});

route('GET', '/api/term/mail-templates', async (req, res) => {
  const a = guard(req, res);
  if (!a) return undefined;
  return sendJson(res, { ok: true, templates: mail.listTemplates(), keys: mail.TEMPLATE_KEYS, langs: mail.TEMPLATE_LANGS });
});

route('POST', '/api/term/mail-templates', async (req, res) => {
  const a = guard(req, res);
  if (!a) return undefined;
  const body = await readBody(req);
  return reply(res, mail.saveTemplate(body || {}));
});

route('POST', '/api/term/mail-templates/reset', async (req, res) => {
  const a = guard(req, res);
  if (!a) return undefined;
  const body = await readBody(req);
  return reply(res, mail.resetTemplate(body && body.key, body && body.lang));
});

// ---------------------------------------------------------------------------
// M4-10 · 物理删除（不可恢复；body 需 confirmName 与实例名一致）
// ---------------------------------------------------------------------------

route('POST', '/api/term/instances/:id/purge', async (req, res, params) => {
  const a = guard(req, res);
  if (!a) return undefined;
  const body = await readBody(req);
  return reply(res, await termApi.purgeInstance(params.id, {
    confirmName: body && body.confirmName,
    createdBy: a.user.id,
  }));
});

// ---------------------------------------------------------------------------
// V2.1 · 升级记录（S3-04）：当前版本 / 目标版本 / 最近若干次升级结果与日志
// ---------------------------------------------------------------------------
route('GET', '/api/term/instances/:id/upgrades', async (req, res, params) => {
  const a = guard(req, res);
  if (!a) return undefined;
  const inst = db.findInstance(params.id);
  if (!inst) return sendJson(res, { error: '实例不存在' }, 404);
  return sendJson(res, {
    ok: true,
    currentVersion: inst.applied_pkg_version || inst.version || null,
    targetVersion: inst.target_version || null,
    jobs: db.listUpgradeJobs(inst.id, 20),
  });
});

// V2.1 · 升级按钮（2026-10-17 补齐前端入口）：可用版本清单 + 指定实例目标版本
route('GET', '/api/term/upgrade-versions', async (req, res) => {
  const a = guard(req, res);
  if (!a) return undefined;
  return sendJson(res, { ok: true, versions: termApi.listUpgradeVersions() });
});

// V2.2 · 版本管理（2026-10-18）：发布包列表 / 上传 / 删除
route('GET', '/api/term/releases', async (req, res) => {
  const a = guard(req, res);
  if (!a) return undefined;
  return sendJson(res, { ok: true, ...termApi.listReleasePackages() });
});

route('POST', '/api/term/releases', async (req, res) => {
  const a = guard(req, res);
  if (!a) return undefined;
  const name = String(req.headers['x-file-name'] || '').trim();
  const buf = await readRaw(req);
  const r = termApi.saveReleaseFile(name, buf);
  return sendJson(res, r, r.ok ? 200 : (r.status || 400));
});

route('POST', '/api/term/releases/:id/delete', async (req, res, params) => {
  const a = guard(req, res);
  if (!a) return undefined;
  const r = termApi.deleteReleasePackage(params.id);
  return sendJson(res, r, r.ok ? 200 : (r.status || 400));
});

// V2.2 · 升级令牌（2026-10-18）：生成 / 查状态 / 吊销，均在终端登录态下操作
route('GET', '/api/term/instances/:id/upgrade-token', async (req, res, params) => {
  const a = guard(req, res);
  if (!a) return undefined;
  const r = upgradeToken.status(params.id);
  return sendJson(res, r, r.ok ? 200 : (r.status || 400));
});

route('POST', '/api/term/instances/:id/upgrade-token', async (req, res, params) => {
  const a = guard(req, res);
  if (!a) return undefined;
  const body = await readBody(req);
  const r = upgradeToken.issue(params.id, { version: body && body.version, ttlHours: body && body.ttlHours });
  return sendJson(res, r, r.ok ? 200 : (r.status || 400));
});

route('POST', '/api/term/instances/:id/upgrade-token/revoke', async (req, res, params) => {
  const a = guard(req, res);
  if (!a) return undefined;
  const r = upgradeToken.revoke(params.id);
  return sendJson(res, r, r.ok ? 200 : (r.status || 400));
});

/**
 * V2.2 · **升级令牌换一次升级**（`/api/agent/upgrade`，**免登录** —— 令牌即凭证）。
 * 供实施/运维人员在**另一台服务器**上手动触发：不需要终端账号，也不需要通道密钥。
 * 令牌**只授权升到签发时锁定的版本**，TTL 内可重复调用。
 */
route('POST', '/api/agent/upgrade', async (req, res) => {
  const body = await readBody(req);
  const r = upgradeToken.consume(body && body.token, { version: body && body.version });
  return sendJson(res, r, r.ok ? 200 : (r.status || 401));
});

route('POST', '/api/term/instances/:id/upgrade', async (req, res, params) => {
  const a = guard(req, res);
  if (!a) return undefined;
  const body = await readBody(req);
  const r = termApi.requestUpgrade(params.id, body && body.version);
  return sendJson(res, r, r.ok ? 200 : (r.status || 400));
});

// ---------------------------------------------------------------------------
// V2.1 · 远程部署 · 引导令牌（终端侧，需登录）
// ⚠️ 明文令牌**只在 POST 响应里出现一次**；此后任何接口都取不回（库里只有哈希）。
// ---------------------------------------------------------------------------

route('GET', '/api/term/instances/:id/bootstrap', async (req, res, params) => {
  const a = guard(req, res);
  if (!a) return undefined;
  const st = bootstrapMod.status(params.id);
  if (!st.ok) return reply(res, st);
  return sendJson(res, {
    ...st,
    publicKeyFingerprint: licenseKeys.keyInfo().fingerprint,
    // 已生成但未使用 → 给出「重新生成」提示所需的元信息（**不含明文**）
    installHint: st.usable ? '令牌已生成，明文只在生成时展示一次；如需重新获取请点击「重新生成」' : null,
  });
});

route('POST', '/api/term/instances/:id/bootstrap', async (req, res, params) => {
  const a = guard(req, res);
  if (!a) return undefined;
  const body = await readBody(req);
  const r = bootstrapMod.issue(params.id, { ttlDays: body && body.ttlDays });
  if (!r.ok) return reply(res, r);
  // ⚠️ 安装命令里的终端地址必须**目标机可达**：漏配 JAI_TERM_PUBLIC_URL 时回落到请求头推导
  const terminalBase = cfg.publicBaseFrom(req);
  return sendJson(res, {
    ok: true,
    token: r.token,                 // ⚠️ 明文，仅此一次
    expiresAt: r.expiresAt,
    ttlDays: r.ttlDays,
    installCommand: bootstrapMod.installCommand(r.token, { terminalUrl: terminalBase }),
    publicKeyFingerprint: licenseKeys.keyInfo().fingerprint,
    terminalUrl: terminalBase,
  });
});

route('DELETE', '/api/term/instances/:id/bootstrap', async (req, res, params) => {
  const a = guard(req, res);
  if (!a) return undefined;
  return reply(res, bootstrapMod.revoke(params.id));
});

// ---------------------------------------------------------------------------
// 实例 Agent 接入（M3 · 免登录，用通道密钥 HMAC 自认证）
// 注意：这三个接口**不经过 guard**——实例侧没有终端账号，身份由签名保证。
// ---------------------------------------------------------------------------
route('POST', '/api/agent/register', async (req, res) => {
  // 安全审计 2026-10-14 · M-3：免登录接口 → 按 IP 限流（防实例 id 枚举 / 无节流打点）。
  // 阈值刻意宽松（120/分钟）：本机 process 驱动下**多实例共用同一出口 IP**，收紧会误伤批量注册。
  const gate = agentApi.regThrottle(auth.clientIp(req));
  if (!gate.ok) {
    return sendJson(res, { error: `请求过于频繁，请 ${Math.ceil(gate.retryAfterMs / 1000)} 秒后再试` }, 429);
  }
  const raw = await readRaw(req);
  return reply(res, agentApi.register(parseJson(raw), { baseUrl: cfg.publicBaseFrom(req) }));
});

route('POST', '/api/agent/heartbeat', async (req, res) => {
  const raw = await readRaw(req);
  const authR = agentApi.authAgent(req, raw);
  if (!authR.ok) return sendJson(res, { error: authR.error }, authR.status || 401);
  return reply(res, agentApi.heartbeat(authR.instance, parseJson(raw)));
});

route('POST', '/api/agent/apply-result', async (req, res) => {
  const raw = await readRaw(req);
  const authR = agentApi.authAgent(req, raw);
  if (!authR.ok) return sendJson(res, { error: authR.error }, authR.status || 401);
  return reply(res, agentApi.applyResult(authR.instance, parseJson(raw)));
});

// V2.2 · 内容上传：中台「上传到终端」→ 打包工作流 + 引用的 Skill 与知识库 → 出站 POST 到这里
// 同步接口（即时成功/失败与内容 id 回执），**不捎带在心跳里**
route('POST', '/api/agent/upload-content', async (req, res) => {
  const raw = await readRaw(req);
  const authR = agentApi.authAgent(req, raw);
  if (!authR.ok) return sendJson(res, { error: authR.error }, authR.status || 401);
  return reply(res, agentApi.uploadContent(authR.instance, parseJson(raw)));
});

// ---------------------------------------------------------------------------
// 工作流市场（实例 Agent 鉴权）—— 实例中台「工作流市场」浏览 / 下载的落点
// ---------------------------------------------------------------------------

/**
 * 市场货架列表（已上架工作流的 id / name / desc + 本实例已下载集）。
 * ⚠️ GET 无请求体 → 与 `/api/agent/release/:file` 同约定：签名对象是**空字符串的 sha256**。
 */
route('GET', '/api/agent/market/workflows', async (req, res) => {
  const raw = await readRaw(req);
  const authR = agentApi.authAgent(req, raw);
  if (!authR.ok) return sendJson(res, { error: authR.error }, authR.status || 401);
  return reply(res, agentApi.marketWorkflows(authR.instance));
});

/** 从市场下载一份工作流到本实例（写 assignment + 记 `download` 动作日志） */
route('POST', '/api/agent/market/workflows/:id/download', async (req, res, params) => {
  const raw = await readRaw(req);
  const authR = agentApi.authAgent(req, raw);
  if (!authR.ok) return sendJson(res, { error: authR.error }, authR.status || 401);
  const r = agentApi.downloadMarketWorkflow(authR.instance, params.id);
  // 下载写了一条新 assignment → 立刻重算该实例期望态并 bump 版本（心跳 ≤60s 送达）
  if (r.ok && !r.already) {
    try { termApi.refreshInstanceConfig(String(authR.instance.id)); }
    catch (err) { logger.warn('市场下载推送失败', { instance: authR.instance.id, content: params.id, err: String(err.message || err) }); }
  }
  const { affected, ...rest } = r;   // `affected` 是内部字段，不外泄
  return reply(res, rest);
});

// ---------------------------------------------------------------------------
// V2.1 · 远程部署与升级通道（S1 / S3）
// ---------------------------------------------------------------------------

/** 响应体含敏感明文（通道密钥）时用：显式禁止任何缓存 */
function sendJsonNoStore(res, obj, status = 200) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
  return undefined;
}

/**
 * S1 · 引导令牌换身份（**免登录**：令牌即凭证）。
 * 限流复用注册同款内存桶（防令牌爆破 / 无节流打点）；失败响应统一文案（防枚举）。
 */
route('POST', '/api/agent/bootstrap', async (req, res) => {
  const gate = agentApi.regThrottle(auth.clientIp(req));
  if (!gate.ok) {
    return sendJson(res, { error: `请求过于频繁，请 ${Math.ceil(gate.retryAfterMs / 1000)} 秒后再试` }, 429);
  }
  const raw = await readRaw(req);
  const r = agentApi.bootstrap(parseJson(raw), { ip: auth.clientIp(req) }, { baseUrl: cfg.publicBaseFrom(req) });
  if (!r.ok) return sendJson(res, { error: r.error }, r.status || 401);
  return sendJsonNoStore(res, r);   // ⚠️ 含通道密钥明文 → 禁止缓存
});

/**
 * S3 · 宿主 Agent 心跳（HMAC，与容器内实例**共用通道密钥**、按路径分角色）。
 * 上报版本 / 容器态 / 磁盘 → 取升级指令 + 回执上一次升级结果。
 */
route('POST', '/api/agent/host', async (req, res) => {
  const raw = await readRaw(req);
  const authR = agentApi.authAgent(req, raw);
  if (!authR.ok) return sendJson(res, { error: authR.error }, authR.status || 401);
  return reply(res, agentApi.hostHeartbeat(authR.instance, parseJson(raw), { baseUrl: cfg.publicBaseFrom(req) }));
});

/**
 * S1 / S3 · 发布包下载（HMAC）。流式返回，不把整包读进内存。
 * ⚠️ GET 无请求体 → 签名对象是**空字符串的 sha256**（两端唯一约定）。
 */
route('GET', '/api/agent/release/:file', async (req, res, params) => {
  const raw = await readRaw(req);
  const authR = agentApi.authAgent(req, raw);
  if (!authR.ok) return sendJson(res, { error: authR.error }, authR.status || 401);

  const name = decodeURIComponent(String(params.file || ''));
  const row = db.findReleaseByFileName(name);
  if (!row) return sendJson(res, { error: '发布包不存在' }, 404);
  // 防目录穿越：只允许 releases/ 下的**文件名**（不含路径分隔符）
  if (name.includes('/') || name.includes('\\') || name.includes('..')) {
    return sendJson(res, { error: '非法文件名' }, 400);
  }
  const file = path.join(RELEASES_DIR, row.file_name);
  if (!fs.existsSync(file)) return sendJson(res, { error: '发布包文件缺失（请重新生成）' }, 404);

  const size = fs.statSync(file).size;
  res.writeHead(200, {
    'Content-Type': 'application/gzip',
    'Content-Length': size,
    'Content-Disposition': `attachment; filename="${row.file_name}"`,
    'Cache-Control': 'no-store',
  });
  fs.createReadStream(file).pipe(res);
  return undefined;
});

/**
 * S1 · 目标机安装脚本（静态内容，参数由调用方以 `bash -s --` 传入）。
 * 客户机器一行命令即可执行：`curl -fsSL <终端>/install.sh | sudo bash -s -- --token xxx`
 */
route('GET', '/install.sh', async (req, res) => {
  if (!fs.existsSync(INSTALL_SH)) return sendJson(res, { error: '安装脚本缺失' }, 404);
  const body = fs.readFileSync(INSTALL_SH);
  res.writeHead(200, {
    'Content-Type': 'text/x-shellscript; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
  });
  res.end(body);
  return undefined;
});

/** S3 · 宿主 Agent 脚本（install.sh 会下载它并装成 systemd 服务） */
route('GET', '/host-agent.sh', async (req, res) => {
  if (!fs.existsSync(HOST_AGENT_SH)) return sendJson(res, { error: '宿主 Agent 脚本缺失' }, 404);
  const body = fs.readFileSync(HOST_AGENT_SH);
  res.writeHead(200, {
    'Content-Type': 'text/x-shellscript; charset=utf-8',
    'Content-Length': body.length,
    'Cache-Control': 'no-store',
  });
  res.end(body);
  return undefined;
});

// ---------------------------------------------------------------------------
// HTTP 服务
// ---------------------------------------------------------------------------
const server = http.createServer(async (req, res) => {
  const traceId = Math.random().toString(36).slice(2, 10);
  let pathname = '/';
  try {
    const u = new URL(req.url, `http://localhost:${PORT}`);
    pathname = u.pathname.replace(/\/+$/, '') || '/';
  } catch {
    return sendJson(res, { error: '非法请求路径' }, 400);
  }

  try {
    if (req.method === 'OPTIONS') {
      res.statusCode = 204;
      res.end();
      return undefined;
    }

    const hit = matchRoute(req.method, pathname);
    if (hit) return await hit.handler(req, res, hit.params);

    // 路径存在但方法不对 → 405（而不是含糊的 404）
    if (pathKnown(pathname)) {
      return sendJson(res, { error: `该接口不支持 ${req.method} 方法` }, 405);
    }

    // 非 /api 路径：终端后端**只提供 API**，前端由 nginx / Vite 提供
    if (!pathname.startsWith('/api') && pathname !== '/health') {
      return sendJson(res, { error: '终端后端只提供 API；前端请访问终端平台地址' }, 404);
    }

    return sendJson(res, { error: '未知接口' }, 404);
  } catch (err) {
    return errorResponse(res, err, traceId);
  }
});

// ---------------------------------------------------------------------------
// 启动
// ---------------------------------------------------------------------------
function hardenDataDir() {
  if (process.platform !== 'linux') return;
  try {
    fs.chmodSync(db.DATA_DIR, 0o750);
  } catch (err) {
    logger.warn('数据目录权限收紧失败（可忽略，但生产建议排查）', { err: String(err.message || err) });
  }
}

function bootstrap() {
  const sc = db.selfCheck();
  if (!sc.ok) {
    logger.error('终端数据库自检失败：缺表', { missing: sc.missing });
    logger.error('（通常是 db.cjs 的建表 SQL 被改动过；删掉 data/term.db 重新启动可重建）');
    process.exit(1);
  }
  hardenDataDir();
  auth.ensureAdminSeed(); // 仅当终端账号表为空时播种

  // M4-01：确保授权签名密钥对存在（首次启动生成）。⚠️ 私钥只落盘到 keys/，不进库；
  // 每次启动都提示备份，因为一旦丢失且无离线备份 → 已签发授权无法续签。
  try {
    const ki = licenseKeys.ensureKeys();
    if (ki.created) {
      logger.warn('============================================================');
      logger.warn('已生成授权签名密钥对（Ed25519）——请**立即离线备份**并妥善保管：');
      logger.warn(`  ${licenseKeys.PRIV_FILE}`);
      logger.warn('（与 term.db 分开存放；不进 git / 不进镜像。丢失后只能用轮换流程重签所有实例）');
      logger.warn('============================================================');
    }
  } catch (e) {
    logger.error('授权密钥初始化失败（签发接口将不可用）', { err: String((e && e.message) || e) });
  }

  // 套餐：首次启动（packages 表为空）生成内置「标准版」并挂到未绑定的存量实例；幂等。
  try {
    const r = termApi.ensureDefaultPackage();
    if (r.created) logger.info(`套餐初始化：已生成内置「标准版」（${r.menus} 个菜单），并为 ${r.bound} 套存量实例完成绑定`);
    // 旧形状（菜单+动作细分）/ 旧配额默认 → 新口径；按特征幂等（用户手改过的值不会被覆盖）
    const m = termApi.migratePackages();
    if (m.migrated) logger.info(`套餐迁移：${m.migrated} 个套餐已对齐「菜单开关 + 单功能 + 新配额默认」`);
  } catch (e) {
    logger.warn('套餐初始化失败（不影响终端运行，可稍后在界面手工建套餐）', { err: String((e && e.message) || e) });
  }

  // 对外地址码（设计说明 §4）：为没有 slug 的存量实例补齐随机地址码；幂等。
  try {
    const s = termApi.ensureInstanceSlugs();
    if (s.filled) logger.info(`地址码补齐：已为 ${s.filled} 套存量实例生成 slug`);
  } catch (e) {
    logger.warn('地址码补齐失败（不影响终端运行，可稍后在界面为实例指定）', { err: String((e && e.message) || e) });
  }

  // 品牌图下发（V2.2 · 2026-10-17）：把品牌 / 邮件样式引用的图片补齐到每个实例的本地 uploads。
  // 画面统一用相对路径 `/api/uploads/<file>`（走实例自己的 origin）→ 同源、不受实例站点
  // CSP `img-src 'self'` 限制、无混合内容、实例交付后不依赖终端可达。幂等：已在则跳过。
  try {
    const b = termApi.ensureBrandAssets();
    if (b.copied) logger.info(`品牌图下发：${b.copied} 个文件已同步到 ${b.touched} 套实例本地`);
    if (b.missing && b.missing.length) logger.warn('品牌图下发：部分图片在终端侧找不到源文件', { missing: b.missing });
  } catch (e) {
    logger.warn('品牌图下发失败（不影响终端运行）', { err: String((e && e.message) || e) });
  }

  // nginx 实例映射（设计说明 §6/§7）：按当前台账渲染一次。
  // 域名未配置 → 仅落期望配置；Linux 且 nginx 可用 → 写 /etc/nginx/conf.d 并 reload（nginx -t 不过会回滚）。
  try {
    nginxMap.applyAll(db.listInstances()).then((r) => {
      if (r.applied) logger.info(`nginx 实例映射已生效（${r.hosts} 个主机名）`);
      else if (r.reason) logger.info(`nginx 实例映射未应用：${r.reason}`);
    }).catch(() => {});
  } catch (e) {
    logger.warn('nginx 映射渲染失败（不影响终端运行）', { err: String((e && e.message) || e) });
  }

  server.listen(PORT, HOST, () => {
    logger.info(`${SERVICE} ${VERSION} 已启动`);
    logger.info(`  监听：http://${HOST}:${PORT}`);
    logger.info(`  健康：http://${HOST}:${PORT}/health`);
    logger.info(`  数据库：${db.DB_FILE}`);
    logger.info(`  业务表：${db.EXPECTED_TABLES.length} 张（${Object.entries(sc.counts).map(([k, v]) => `${k}=${v}`).join(' ')}）`);

    // M2-07 启动自愈：延迟几秒（等端口/进程状态稳定）后，把「台账 running 但已下线」的实例自动拉起。
    // 不阻塞启动；失败只记日志。
    setTimeout(() => {
      termApi.autoRecover({ logger }).catch((e) => {
        logger.warn('启动自愈失败（不影响终端运行）', { err: String((e && e.message) || e) });
      });
    }, 3000);

    // M4-08 漏发补偿：启动时全量扫一遍「该发未发」的到期通知（终端是发信单点，不能只靠心跳触发）。
    setTimeout(() => {
      notify.scanAll({ logger }).catch((e) => {
        logger.warn('到期通知扫描失败（不影响终端运行）', { err: String((e && e.message) || e) });
      });
    }, 8000);
  });
}

server.on('error', (err) => {
  if (err && err.code === 'EADDRINUSE') {
    logger.error(`端口 ${PORT} 已被占用——可能已有一个终端后端在跑；先停掉旧进程再启动`);
  } else {
    logger.error('终端后端启动失败', { err: err && (err.stack || err.message) });
  }
  process.exit(1);
});

function shutdown(sig) {
  logger.info(`收到 ${sig}，关闭终端后端…`);
  server.close(() => {
    try { db.db.close(); } catch { /* 已关或不存在，忽略 */ }
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 2000);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

bootstrap();
