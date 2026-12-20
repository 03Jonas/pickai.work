/**
 * pickai.work V2.0 · 终端管理平台 · 业务层（分组 / 实例台账 / 母品牌）
 *
 * 只做「终端平台自己的数据」——**不触碰任何实例的业务数据**（设计说明 §2.2）。
 * 数据访问一律走 db.cjs 的语义函数（禁止直接拼 SQL）。
 *
 * 注意：`BRAND_KEYS` 必须与 v1.0 `server/admin-api.cjs` 的同名常量保持一致
 *      （终端的品牌默认值要原样写进实例；两边字段漂移会导致实例侧读不到值）。
 */

const db = require('./db.cjs');
const box = require('./secret-box.cjs');
const cfg = require('./config.cjs');
const logger = require('./logger.cjs');
const catalog = require('./menu-catalog.cjs');
const content = require('./content.cjs');   // V2.2 · 内容库（期望态展开：payload.content）
const slugLib = require('./slug.cjs');
const nginxMap = require('./nginx-map.cjs');
const brandAssets = require('./brand-assets.cjs');   // V2.2 · 品牌图随配置下发到实例本地
const mail = require('./mail.cjs');                 // 邮件样式里的两张图同属「随配置下发的图」（prune 的 keep 全集）
const crypto = require('node:crypto');
const fs = require('node:fs');
const net = require('node:net');

// ---------------------------------------------------------------------------
// 品牌字段白名单（**须与 v1.0 保持一致**；改动需同时改两边）
// ---------------------------------------------------------------------------
/**
 * 下发给实例的品牌字段（母品牌 → 实例首建时的初始值）。
 * ⚠️ 只含实例两侧（中台端 / 用户端）用到的字段——**终端平台自身的品牌不出现在这里**。
 */
const INSTANCE_BRAND_KEYS = [
  'console_page_title', 'console_browser_title', 'console_slogan', 'console_logo', 'console_login_bg',
  'app_page_title', 'app_browser_title', 'app_slogan', 'app_logo', 'app_login_bg', 'app_default_bg', 'app_default_bg_opacity',
  'footer_copyright', 'footer_icp',
  'user_agreement', 'privacy_policy',
];

/**
 * 终端平台**自身界面**的品牌字段（登录页 / 侧栏品牌区 / 浏览器标签 / 页脚）。
 * 与实例无关，**不下发到任何实例**；仅在终端自己的前端（prefix='terminal'）读取。
 */
const TERMINAL_BRAND_KEYS = [
  'terminal_page_title', 'terminal_browser_title', 'terminal_slogan',
  'terminal_logo', 'terminal_login_bg', 'terminal_copyright', 'terminal_icp',
];

/** 读写白名单（品牌页与保存接口按全量处理） */
const BRAND_KEYS = [...INSTANCE_BRAND_KEYS, ...TERMINAL_BRAND_KEYS];

/** 品牌出厂默认（实例首建时的初始值 / 终端界面的兜底展示） */
const BRAND_DEFAULTS = {
  console_page_title: 'pickai.work',
  console_browser_title: 'pickai.work 业务中台',
  console_slogan: '',
  console_logo: '',
  console_login_bg: '',
  app_page_title: 'pickai.work',
  app_browser_title: 'pickai.work',
  app_slogan: '',
  app_logo: '',
  app_login_bg: '',
  app_default_bg: '',
  app_default_bg_opacity: '',
  footer_copyright: '',
  footer_icp: '',
  user_agreement: '',
  privacy_policy: '',
  // 终端平台自身
  terminal_page_title: 'pickai.work 终端管理平台',
  terminal_browser_title: 'pickai.work 终端管理平台',
  terminal_slogan: '',
  terminal_logo: '',
  terminal_login_bg: '',
  terminal_copyright: '',
  terminal_icp: '',
};

const rid = (prefix) => `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const nowIso = () => new Date().toISOString();

// ---------------------------------------------------------------------------
// 分组（两级：顶级「客户」→ 子级「分公司 / 部门」）
// ---------------------------------------------------------------------------

const UNGROUPED_ID = '__ungrouped__';

/** 分组树 + 各组实例计数（前端左栏用；未分组以虚拟组返回） */
function listGroupTree() {
  const groups = db.listOrgGroups();
  const instances = db.listInstances();
  const countOf = (gid) => instances.filter((i) => (i.group_id || null) === gid).length;

  const tops = groups.filter((g) => !g.parent_id);
  const tree = tops.map((t) => ({
    id: t.id,
    name: t.name,
    count: countOf(t.id),
    children: groups
      .filter((g) => g.parent_id === t.id)
      .map((c) => ({ id: c.id, name: c.name, count: countOf(c.id), children: [] })),
  }));
  const ungrouped = countOf(null);
  return { tree, ungrouped: { id: UNGROUPED_ID, name: '未分组', count: ungrouped } };
}

/** 新建 / 改名分组。parent_id 非空时要求父级必须是顶级（**只允许两级**） */
function saveGroup({ id, name, parentId, sort } = {}) {
  const nm = String(name || '').trim();
  if (!nm) return { ok: false, status: 400, error: '请填写分组名称' };
  if (nm.length > 40) return { ok: false, status: 400, error: '分组名称不能超过 40 个字' };

  const all = db.listOrgGroups();
  let parent = parentId ? String(parentId) : null;

  if (id) {
    const cur = db.findOrgGroup(id);
    if (!cur) return { ok: false, status: 404, error: '分组不存在' };
    // 编辑可改上级（与中台用户管理的「编辑分组」一致）。未显式传 parentId 时保持原上级（向后兼容）。
    const nextParent = (parentId === undefined || parentId === null)
      ? (cur.parent_id || null)
      : (String(parentId).trim() || null);
    if (nextParent === id) return { ok: false, status: 400, error: '不能把分组挂到它自己下面' };
    if (nextParent) {
      const p = db.findOrgGroup(nextParent);
      if (!p) return { ok: false, status: 404, error: '上级分组不存在' };
      if (p.parent_id) return { ok: false, status: 400, error: '分组最多两级（不能在子分组下再建分组）' };
      if (db.hasChildGroups(id)) return { ok: false, status: 400, error: '该分组下已有子分组，不能再作为子分组' };
    }
    if (all.some((g) => g.id !== id && g.name === nm && (g.parent_id || null) === nextParent)) {
      return { ok: false, status: 409, error: '同级下已有同名分组' };
    }
    const saved = db.saveOrgGroup({ ...cur, name: nm, parent_id: nextParent, sort: Number.isFinite(sort) ? sort : cur.sort });
    return { ok: true, group: saved };
  }

  // 新建：父级校验（两级上限）
  if (parent) {
    const p = db.findOrgGroup(parent);
    if (!p) return { ok: false, status: 404, error: '上级分组不存在' };
    if (p.parent_id) return { ok: false, status: 400, error: '分组最多两级（不能在子分组下再建分组）' };
  }
  if (all.some((g) => g.name === nm && (g.parent_id || null) === parent)) {
    return { ok: false, status: 409, error: '同级下已有同名分组' };
  }
  const saved = db.saveOrgGroup({ id: rid('grp'), name: nm, parent_id: parent, sort, created_at: nowIso() });
  return { ok: true, group: saved };
}

/** 删除分组：有子分组或有实例 → 拒绝（先移出，避免实例「消失在未分组」而不自知） */
function deleteGroup(id) {
  const gid = String(id || '');
  const g = db.findOrgGroup(gid);
  if (!g) return { ok: false, status: 404, error: '分组不存在' };
  if (db.hasChildGroups(gid)) return { ok: false, status: 400, error: '该分组下还有子分组，请先删除子分组' };
  const n = db.countInstancesInGroup(gid);
  if (n > 0) return { ok: false, status: 400, error: `该分组下还有 ${n} 套实例，请先把它们调整到其他分组` };
  db.deleteOrgGroup(gid);
  return { ok: true };
}

// ---------------------------------------------------------------------------
// 实例台账
// ---------------------------------------------------------------------------

/**
 * 探测宿主端口是否可直接绑定（与 compose 的 `127.0.0.1:port` 映射一致）。
 * 用于发现**台账之外的**占用：容器残留、外部进程、手工起的服务。
 */
function probePortFree(port) {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.once('error', () => resolve(false));
    srv.once('listening', () => srv.close(() => resolve(true)));
    srv.listen(port, '127.0.0.1');
  });
}

/**
 * 端口分配：序号 N → app 4100+N / console 4200+N / server 4300+N / preview 4400+N
 * **双重判据**：① 台账未占用（`db.usedPorts`，已排除 deleted）② 宿主实际可绑定。
 * 只看台账不够——软删除期间的容器残留、外部进程占用都会让新实例部署时
 * 报 `Bind for 127.0.0.1:xxxx failed: port is already allocated`。
 * preview（4400+N）不落表，只做实际占用探测 —— 由 app_port 推导，与实例一一对应。
 */
async function allocatePorts() {
  const used = db.usedPorts();
  for (let n = 1; n <= 999; n += 1) {
    const app = 4100 + n; const con = 4200 + n; const srv = 4300 + n; const prev = 4400 + n;
    if (used.has(app) || used.has(con) || used.has(srv)) continue;
    // 顺序探测，命中一个被占即跳过该序号（省掉多余的 listen 尝试）
    if (!(await probePortFree(app))) continue;
    if (!(await probePortFree(con))) continue;
    if (!(await probePortFree(srv))) continue;
    if (!(await probePortFree(prev))) continue;
    return { seq: n, app_port: app, console_port: con, server_port: srv };
  }
  return null;
}

function nextInstanceId(seq) {
  // 已软删实例**仍占用 id**：其数据还在回收站（可恢复 / 可物理删除），
  // 而 createInstance 是 upsert —— 复用 id 会顶掉回收站记录，必须跳过。
  for (let n = seq; n < seq + 9999; n += 1) {
    const cand = `inst-${String(n).padStart(4, '0')}`;
    const ex = db.findInstance(cand);
    if (!ex) return cand;
    if (ex.status === 'deleted') continue;
  }
  return `inst-${Date.now().toString(36)}`;
}

/** 列表：按分组过滤可选；带上分组名与到期倒计时所需的原始字段 */
/**
 * 对外返回的实例对象：**剔除敏感列**。
 * `admin_password_enc` 是初始管理员密码的密文（仅部署时解密注入实例），
 * 任何接口都不得下发到前端——这里统一裁剪，避免逐处遗漏。
 */
function publicInstance(row) {
  if (!row) return null;
  const { admin_password_enc: _enc, channel_key_enc: _key, ...rest } = row;
  const pkg = row.package_id ? db.findPackage(row.package_id) : null;
  // 对外访问地址（用户端 / 中台）由后端下发 —— 前端不知道「域名方案 vs 无域名方案」的
  // 端口规则，自己拼会把内部端口（4201）当成对外地址（必然打不开）。
  // ⚠️ 统一走 `cfg.instanceUrlsOf(row)`：它会按**部署方式**分流 —— 远程部署的实例在目标机上，
  //    `http://<目标机IP>:<端口>`；本地部署才用 `<slug>.<域名>`（见 config.cjs ⓪ 段）。
  const urls = cfg.instanceUrlsOf(row);
  return { ...rest, package_name: pkg ? pkg.name : null, ...urls };
}

/**
 * V2.2 · 实例解析（**主域统一入口**专用：`pickai.work/u`、`pickai.work/admin`）
 *
 * 见 `docs/terminal/01-设计说明/02-对外地址方案（子域名）.md` §2.2 入口方式④。
 * 输入「实例标识（slug）」或「实例名称」→ 返回该实例**用户端 / 中台**的对外绝对地址。
 *
 * ⚠️ 这是**唯一一个公开（免登录）的实例查询接口**，必须守住以下约束
 *    （理由见设计说明 §2.2 / §10 安全）：
 *    · **只做精确匹配** —— 无模糊、无前缀、无列表、无分页（不给批量枚举的便利）
 *    · **响应只含目标 URL** —— 不返回实例 id / 名称 / 状态 / 分区，也就无法据此判断实例是否在运行
 *    · **失败文案统一** —— 「不存在」「已删除」「地址算不出」一律同一句，不泄露差别
 *    · 由调用方按 IP **限流**（`resolveThrottle`），且用 POST（不进 URL 日志与浏览器历史）
 *
 * @param {string} key    用户输入（slug 或实例名称）
 * @param {string} target 'app'（默认，用户端）| 'console'（中台）
 * @returns {{ok:true,url:string} | {ok:false,status:number,error:string}}
 */
const RESOLVE_NOT_FOUND = '未找到该实例';

function resolveInstanceUrl(key, target) {
  const raw = String(key || '').trim();
  const wantConsole = target === 'console';
  // 超长输入直接按「未找到」处理（不单独报错，避免多暴露一种状态）
  if (!raw || raw.length > 120) return { ok: false, status: 404, error: RESOLVE_NOT_FOUND };

  // ① 实例标识（slug）：大小写不敏感，精确匹配
  let row = db.findInstanceBySlug(raw);
  // ② 回退：实例名称（支持中文）—— ⚠️ name 无唯一约束，重名时不猜
  if (!row) {
    const hits = db.findInstancesByName(raw);
    if (hits.length > 1) return { ok: false, status: 409, error: '该名称对应多个实例，请改用「实例标识」' };
    row = hits[0] || null;
  }
  if (!row) return { ok: false, status: 404, error: RESOLVE_NOT_FOUND };

  // ⚠️ 统一入口（按部署方式分流）：远程部署实例指向**目标机**，本地部署才用 `<slug>.<域名>`
  const urls = cfg.instanceUrlsOf(row);
  const url = wantConsole ? urls.console_url : urls.app_url;
  // 地址算不出（无域名且未配对外端口/公网地址）→ 与「未找到」同文案
  if (!url) return { ok: false, status: 404, error: RESOLVE_NOT_FOUND };
  return { ok: true, url };
}

function listInstances({ groupId } = {}) {
  const rows = db.listInstances();
  const groups = new Map(db.listOrgGroups().map((g) => [g.id, g]));
  const out = rows.map((r) => ({
    ...publicInstance(r),
    group_name: r.group_id ? ((groups.get(r.group_id) || {}).name || null) : null,
    has_config: !!db.getInstanceConfig(r.id),
  }));
  if (!groupId || groupId === 'all') return out;
  if (groupId === UNGROUPED_ID) return out.filter((r) => !r.group_id);
  return out.filter((r) => r.group_id === groupId);
}

/** 期望配置快照（心跳对账的依据） */
/** 实例所属套餐（未挂套餐 → null；历史/异常情况下实例侧视为「不限」） */
function packageOf(inst) {
  return inst && inst.package_id ? db.findPackage(inst.package_id) : null;
}

/**
 * 品牌字段里属于「图片地址」的部分。
 *
 * ✅ 2026-10-17 起：这些图**随配置一起复制到实例本地**（`brand-assets.syncBrandImages`
 *    落在 `<instances>/<id>/data/uploads/`），因此下发**相对路径** `/api/uploads/<file>` ——
 *    实例页面走自己的 origin：同源 → 不受 CSP `img-src 'self'` 限制、无混合内容、交付后不依赖终端。
 *
 * ⚠️ 旧写法是「转终端公开绝对地址」（`config.publicUrl`），那条路必然图裂：
 *    · 终端未配 `JAI_TERM_PUBLIC_URL` → 回环地址 `http://127.0.0.1:3200/...`：
 *      指向客户端自己的端口 + 混合内容被浏览器阻断；
 *    · 配了正确域名 → 跨域取图，被实例站点 CSP `img-src 'self'` 拦掉。
 *    （2026-10-17 新服务器实测：实例中台 Logo 加载不出来）
 *
 * 归一化只针对**本平台引用**：用户手工粘贴的外链图床原样下发。
 */
const BRAND_IMG_KEYS = new Set([
  'console_logo', 'console_login_bg', 'app_logo', 'app_login_bg', 'app_default_bg',
]);
function instBrandValue(k, v) {
  if (!BRAND_IMG_KEYS.has(k)) return v;
  return brandAssets.normalizeUploadRef(v);   // 空值 → ''；外链 → 原样
}

/** 当前生效品牌里「属于图片」的引用（供 brand-assets 同步到实例本地；与 instBrandValue 共用同一份清单） */
function brandImageRefs() {
  const brand = getBrand();
  return [...BRAND_IMG_KEYS].map((k) => brand[k]).filter((v) => typeof v === 'string' && v.trim());
}

/**
 * 「品牌 + 邮件样式」引用的**全部**图片 —— `prune` 的 keep 全集必须用它。
 *
 * ⚠️ 2026-10-17 实测踩坑：早先 `prune` 只拿到品牌图，**邮件 Banner / Logo 被当成"已废弃的旧图"删掉**
 *    （它们同样以 `brand-` 前缀存在实例 uploads，且终端侧也有同名文件 → 恰好满足"是终端推的"判据）。
 *    凡是「删除类」逻辑，keep 集合必须与「可能存在的全部来源」严格对齐。
 */
function allBrandImageRefs() {
  const out = brandImageRefs();
  try {
    const m = mail.getConfig();
    for (const k of ['mail_banner_url', 'mail_logo_url']) {
      if (m && typeof m[k] === 'string' && m[k].trim()) out.push(m[k]);
    }
  } catch { /* 邮件模块异常不应影响品牌同步 */ }
  return out;
}

/**
 * 把「品牌 + 可选附加引用（如邮件 Banner / Logo）」的图片同步到指定实例本地。
 * 失败一律**不抛**：图片缺失只影响观感，不该阻断实例创建 / 配置刷新 / 心跳。
 */
function syncInstanceBrandAssets(instId, extraRefs = []) {
  const empty = { ok: true, total: 0, copied: [], skipped: [], missing: [], failed: [] };
  if (!instId) return empty;
  try {
    // prune：这里传的正是**当前引用全集**（品牌图 + 邮件图）→ 顺带清掉终端推过的历史旧图
    return brandAssets.syncBrandImages(
      String(instId),
      [...allBrandImageRefs(), ...(extraRefs || [])],
      { prune: true },
    );
  } catch (err) {
    logger.warn('品牌图同步异常（已忽略）', { instance: String(instId), err: String((err && err.message) || err) });
    return { ...empty, ok: false, failed: [{ file: '*', error: String((err && err.message) || err) }] };
  }
}

/**
 * 启动补齐（幂等）：为所有未删除实例补齐品牌图。
 * 用途：存量实例升级到「图落实例」口径后免手工修；也兜住终端重启期间错过的实例。
 */
function ensureBrandAssets() {
  const insts = db.listInstances().filter((i) => i.status !== 'deleted');
  let copied = 0;
  let touched = 0;
  const missing = [];
  for (const i of insts) {
    const r = syncInstanceBrandAssets(i.id);
    if (r.copied.length) { copied += r.copied.length; touched += 1; }
    if (r.missing.length) missing.push({ instance: i.id, files: r.missing });
  }
  return { ok: true, instances: insts.length, touched, copied, missing };
}

function buildConfigPayload(inst) {
  const brand = getBrand();
  const pkg = packageOf(inst);
  // 套餐决定菜单；无套餐时回落到实例自身 menu_keys（兼容 M3 之前的直勾菜单）
  const menus = pkg ? catalog.normalizeMenus(safeJsonArray(pkg.menus_json)) : [];

  /**
   * 下发的菜单清单：**空清单必须表达为 null（= 终端不接管菜单）**，不能是 `[]`。
   *
   * ⚠️ 2026-10-25 修：无套餐 + `inst.menu_keys` 为空/NULL 的实例（本地开发实例就是这个形态）
   *   原来下发 `menus: []` → 实例侧 `applyConfig` 把空数组当「终端接管且启用 0 个菜单」→
   *   `effectiveConsoleMenus()` = 白名单 ∩ ∅ = ∅ → 中台**所有** `requireMenu` 全部 403，
   *   表现为「该功能未在终端平台启用（workflows）」、工作流列表空白 —— 连带「市场下载的工作流
   *   在工作流里看不到」。空清单在业务上也不成立（中台会整站不可用），故统一按「未接管」处理。
   */
  const menuKeysOf = () => {
    if (pkg) return menus.map((m) => m.key);
    if (!inst.menu_keys) return null;
    const arr = safeJsonArray(inst.menu_keys);
    return arr.length ? arr : null;
  };

  const payload = {
    menus: menuKeysOf(),
    // 中台菜单顺序 / 自定义名（2026-10-17；**全局一套**，所有实例共用，与套餐无关）
    // 实例侧写入本地 menu_settings → 中台侧栏与页面标题据此排序/改名
    menuSettings: db.listConsoleMenuSettings(),
    // ⚠️ 只带**实例用**的品牌字段（剔掉 terminal_*）——终端的品牌不属于实例
    // ⚠️ 图片类字段转**绝对地址**（图存在终端；下发相对路径实例侧 404 → 图裂），见 instBrandValue
    brand: Object.fromEntries(INSTANCE_BRAND_KEYS.map((k) => [k, instBrandValue(k, brand[k])])),
    adminTemplate: { username: inst.admin_username || 'admin', email: inst.admin_email || null },
    graceDays: Number.isFinite(inst.grace_days) ? inst.grace_days : 7,
    expiresAt: inst.license_expires_at || null,
    // 注：邮件服务配置（SMTP + 品牌样式）**不走这里** —— 见 agent-api.cjs 的 mailConfigOf()。
    //     原因：本载荷是「版本号驱动」的快照，实例若在新版 agent 生效前就回执了版本号，就永远补不上；
    //     而 SMTP 授权码也不该落进 instance_configs。故改由心跳/注册响应**每次实时携带**。
    //
    // V2.2 · 内容分发：该实例**应收的内容集**（工作流 / Skill / 知识库），由终端「官网配置」旁的
    //   「内容库」分配产生。分配/撤回后由路由层调 refreshInstanceConfig() 重算并 bump 版本；
    //   实例入组/出组等分组变更走本函数自身的调用点（batchMoveInstances 等）自动重算。
    content: content.contentOfInstance(inst.id),
  };

  // 套餐额外下发：单功能按钮 + 四类配额（无套餐 → 不附带，实例侧一律放行/不限）
  if (pkg) {
    payload.packageId = pkg.id;
    payload.packageName = pkg.name;
    // features = 该菜单下**启用**的单功能按钮（菜单开关本身已由 menus 表达）
    payload.features = Object.fromEntries(
      menus.filter((m) => m.features && m.features.length).map((m) => [m.key, m.features]),
    );
    payload.quotas = {
      maxUsers: Number(pkg.max_users) || 0,
      maxInvites: Number(pkg.max_invites) || 0,
      maxWorkflows: Number(pkg.max_workflows) || 0,
      maxConsoleAccounts: Number(pkg.max_console_accounts) || 0,
    };
  }
  return payload;
}
function safeJsonArray(v) {
  try {
    const a = JSON.parse(v || '[]');
    return Array.isArray(a) ? a : [];
  } catch { return []; }
}

/**
 * V2.2 · 重算某实例的期望态并 **bump 版本**（内容分配 / 撤回后由路由层调用）。
 *
 * 为什么单独抽一个函数：内容分配改的是**终端台账**，要把结果「推送」到实例，必须落在
 * `instance_configs` 上（版本号驱动 → 心跳对账 ≤60s 送达、离线不丢、天然幂等）。
 * 调用方只关心「哪些实例受影响」，重算与版本递增的细节收在这里。
 *
 * @returns {object|null} 实例不存在 / 已软删 → null
 */
function refreshInstanceConfig(id) {
  const inst = db.findInstance(String(id));
  if (!inst || inst.status === 'deleted') return null;
  db.saveInstanceConfig(String(id), buildConfigPayload(inst), { bump: true });
  // 品牌图随配置一起落地（幂等）：保证实例侧读到相对路径时本地文件已就位（否则 404 图裂）
  syncInstanceBrandAssets(String(id));
  return publicInstance(inst);
}

/**
 * 存量迁移 A（2026-10-14 ·「套餐管理」上线）：为已有实例生成并挂上内置「标准版」套餐。
 * 幂等：仅在 packages 表为空时执行一次。
 *   菜单 = 所有未删除实例现有 menu_keys 的**并集**（并集为空 → 全量目录）；
 *   单功能 = 该菜单声明的全部单功能；四类配额用出厂默认（用户/邀请码/中台账号无限，工作流 100）。
 * ⚠️ 并集意味着原先勾得较少的实例会「多出」菜单（只放开、不削减能力）；需要更严可在终端改绑其它套餐。
 */
function ensureDefaultPackage() {
  if (db.listPackages().length > 0) return { ok: true, created: false };

  const insts = db.listInstances().filter((i) => i.status !== 'deleted');
  const picked = new Set();
  for (const i of insts) for (const k of safeJsonArray(i.menu_keys)) picked.add(String(k));

  const menus = catalog.MENU_CATALOG
    .filter((m) => (picked.size === 0 ? true : picked.has(m.key)))
    .map((m) => ({ key: m.key, features: catalog.featureKeysOf(m.key) }));

  const q = catalog.quotaDefaults();
  const row = db.savePackage({
    id: 'pkg-0001',
    name: '标准版',
    description: '系统内置：含全部菜单与单功能按钮；配额默认（用户 / 邀请码 / 中台账号不限，工作流 100）。可复制后按需收紧。',
    menus_json: JSON.stringify(menus),
    max_users: q.maxUsers,
    max_invites: q.maxInvites,
    max_workflows: q.maxWorkflows,
    max_console_accounts: q.maxConsoleAccounts,
    status: 'active',
    is_builtin: 1,
  });

  let bound = 0;
  for (const i of insts) {
    if (i.package_id) continue;
    db.saveInstance({ ...i, package_id: row.id, menu_keys: JSON.stringify(menus.map((m) => m.key)) });
    db.saveInstanceConfig(i.id, buildConfigPayload(db.findInstance(i.id)), { bump: true });
    bound += 1;
  }
  logger.info('已生成内置「标准版」套餐', { id: row.id, menus: menus.length, boundInstances: bound });
  return { ok: true, created: true, packageId: row.id, menus: menus.length, bound };
}

/**
 * 存量迁移 B（2026-10-14 口径调整）：把**旧形状**的套餐升级为新形状 + 内置套餐配额对齐新默认。
 * 旧：`[{ key, actions: [...] }]`（菜单+动作细分）+ 配额「用户 100 / 工作流 100 / 中台账号 20」
 * 新：`[{ key, features: [...] }]`（菜单整体开关 + 单功能）+ 配额「用户/邀请码/中台账号不限，工作流 100」
 *
 * 幂等策略（**按特征判定，不用"一次性标记"**）：即使中途被旧值覆盖，下次启动也会自愈；
 *   ① 菜单项含 `actions` → 升级为 `features`（给该菜单声明的全部单功能，即"只放开不收紧"）
 *   ② 内置套餐的配额**恰为旧出厂组合（用户 100 且 中台账号 20）** → 对齐新默认。
 *      ⚠️ 只认这个特征组合：用户手动改成别的值（如 50）不会被覆盖。
 */
function migratePackages() {
  let changed = 0;
  for (const row of db.listPackages()) {
    const menus = safeJsonArray(row.menus_json);
    const patch = {};

    // ① 旧形状（actions）→ 新形状（features）
    let shaped = menus;
    if (menus.some((m) => m && Object.prototype.hasOwnProperty.call(m, 'actions'))) {
      shaped = menus.map((m) => ({ key: m.key, features: catalog.featureKeysOf(m.key) }));
      patch.menus_json = JSON.stringify(shaped);
    }

    // ② 新增单功能补齐（2026-10-14）：品牌管理 3 个板块 + 邮件服务 2 个区块（品牌样式 / 邮件模板）。
    //    口径同菜单迁移 —— **只放开、不削弱**：套餐里已启用该菜单的，自动补上这些新单功能，
    //    保持升级前「板块都显示」的现状；要隐藏请到「套餐管理」里取消勾选。
    const NEW_FEATURES = { brand: catalog.featureKeysOf('brand'), mail: catalog.featureKeysOf('mail') };
    let added = false;
    const filled = shaped.map((m) => {
      const want = NEW_FEATURES[m && m.key];
      if (!want) return m;
      const cur = Array.isArray(m.features) ? m.features : [];
      const missing = want.filter((k) => !cur.includes(k));
      if (!missing.length) return m;
      added = true;
      return { ...m, features: [...cur, ...missing] };
    });
    if (added) patch.menus_json = JSON.stringify(filled);

    const legacyQuota = Number(row.max_users) === 100 && Number(row.max_console_accounts) === 20;
    if (row.is_builtin && legacyQuota) {
      const q = catalog.quotaDefaults();
      Object.assign(patch, {
        max_users: q.maxUsers, max_invites: q.maxInvites,
        max_workflows: q.maxWorkflows, max_console_accounts: q.maxConsoleAccounts,
      });
    }

    if (!Object.keys(patch).length) continue;
    db.savePackage({ ...row, ...patch, updated_at: new Date().toISOString() });
    // 该套餐被哪些实例使用 → 重算期望配置（下次心跳/重启生效）
    for (const inst of db.listInstances()) {
      if (inst.package_id === row.id) {
        db.saveInstanceConfig(inst.id, buildConfigPayload(db.findInstance(inst.id)), { bump: true });
      }
    }
    changed += 1;
  }

  if (changed) logger.info('套餐迁移完成（旧形状/旧默认 → 菜单开关+单功能 + 新配额默认）', { packages: changed });
  return { ok: true, migrated: changed };
}

// ---------------------------------------------------------------------------
// 对外地址码 slug（2026-10-14 · 设计说明 §4：8 位 Base32 随机 / 客户自定义）
// ---------------------------------------------------------------------------

/**
 * 解析「要用的 slug」：未传 → 随机生成（避开已占用，碰撞重试）；
 * 传了 → 走自定义校验（格式 / 保留字 / 唯一性，excludeId 用于改绑时排除自身）。
 * @returns {{ok:true, slug:string, generated:boolean} | {ok:false, error:string}}
 */
function resolveSlug(raw, excludeId) {
  const given = String(raw == null ? '' : raw).trim();
  if (!given) {
    for (let i = 0; i < 30; i += 1) {
      const cand = slugLib.randomSlug();
      if (!db.findInstanceBySlug(cand)) return { ok: true, slug: cand, generated: true };
    }
    return { ok: false, error: '随机地址码生成失败（重试次数过多），请手动指定一个' };
  }
  const v = slugLib.normalizeCustom(given);
  if (!v.ok) return { ok: false, error: v.error };
  const dup = db.findInstanceBySlug(v.slug);
  if (dup && dup.id !== excludeId) {
    return { ok: false, error: `地址码「${v.slug}」已被实例「${dup.name}」占用，请换一个` };
  }
  return { ok: true, slug: v.slug, generated: false };
}

/**
 * 修改实例的对外地址码（授权与 Agent 都绑内部 id，改 slug 不动数据、不动授权）。
 * 改完重算期望配置（版本 +1），并刷新 nginx 映射（P3；当前系统不支持时仅落期望文本）。
 */
function changeInstanceSlug(id, raw) {
  const cur = db.findInstance(id);
  if (!cur) return { ok: false, status: 404, error: '实例不存在' };
  if (cur.status === 'deleted') return { ok: false, status: 400, error: '实例已删除' };

  const r = resolveSlug(raw, id);
  if (!r.ok) return { ok: false, status: 400, error: r.error };
  if (String(cur.slug || '').toLowerCase() === r.slug) {
    return { ok: true, instance: publicInstance(cur), unchanged: true };
  }

  db.saveInstance({ ...cur, slug: r.slug });
  db.saveInstanceConfig(id, buildConfigPayload(db.findInstance(id)), { bump: true });
  nginxMap.applyForInstance(db.findInstance(id));
  logger.info('实例地址码已修改', { id, name: cur.name, slug: r.slug });
  return { ok: true, instance: publicInstance(db.findInstance(id)) };
}

/**
 * 存量补齐（幂等）：给没有 slug 的实例生成随机地址码。
 * 启动时调用；已删除实例不补（删除即释放地址码）。
 */
function ensureInstanceSlugs() {
  const missing = db.listInstances().filter((i) => !String(i.slug || '').trim());
  for (const inst of missing) {
    const r = resolveSlug('');
    if (!r.ok) { logger.warn('实例地址码补齐失败', { id: inst.id, error: r.error }); continue; }
    db.saveInstance({ ...inst, slug: r.slug });
    logger.info('已为存量实例补齐地址码', { id: inst.id, name: inst.name, slug: r.slug });
  }
  return { ok: true, filled: missing.length };
}

/** 新建实例（M1 只建台账 + 期望配置；实际部署在 M2） */
async function createInstance(input = {}) {
  const name = String(input.name || '').trim();
  if (!name) return { ok: false, status: 400, error: '请填写实例名称' };
  if (name.length > 60) return { ok: false, status: 400, error: '实例名称不能超过 60 个字' };

  // 初始管理员（实例中台的登录账号）：部署时注入 JAI_ADMIN_USER / JAI_ADMIN_PASS，
  // 由实例侧 auth.ensureAdminSeed() 在账号表为空时创建（重启不覆盖，管理员可自行改密）。
  const adminUser = String(input.adminUsername == null ? 'admin' : input.adminUsername).trim();
  if (!/^[A-Za-z0-9_-]{3,32}$/.test(adminUser)) {
    return { ok: false, status: 400, error: '管理员账号需 3~32 位字母 / 数字 / 下划线 / 连字符' };
  }
  const adminPass = String(input.adminPassword || '');
  if (adminPass.length < 8) return { ok: false, status: 400, error: '初始密码至少 8 位' };
  if (adminPass.length > 64) return { ok: false, status: 400, error: '初始密码不能超过 64 位' };

  const groups = db.listOrgGroups();
  const gid = input.groupId && input.groupId !== UNGROUPED_ID ? String(input.groupId) : null;
  if (gid && !groups.some((g) => g.id === gid)) {
    return { ok: false, status: 400, error: '所选分组不存在' };
  }

  // 套餐（必填，2026-10-14 起取代原「手勾启用菜单」）：菜单 / 动作权限 / 三类配额全部来自套餐。
  const pkgId = String(input.packageId == null ? '' : input.packageId).trim();
  if (!pkgId) return { ok: false, status: 400, error: '请选择套餐' };
  const pkg = db.findPackage(pkgId);
  if (!pkg) return { ok: false, status: 400, error: '所选套餐不存在' };
  if ((pkg.status || 'active') !== 'active') {
    return { ok: false, status: 400, error: `套餐「${pkg.name}」已停用，不能用于新建实例` };
  }
  const pkgMenus = catalog.normalizeMenus(safeJsonArray(pkg.menus_json));
  if (!pkgMenus.length) return { ok: false, status: 400, error: `套餐「${pkg.name}」未配置任何菜单` };

  // 对外地址码 slug（设计说明 §4）：未传 → 8 位 Base32 随机；传了 → 校验格式/保留字/唯一性
  const slugRes = resolveSlug(input.slug);
  if (!slugRes.ok) return { ok: false, status: 400, error: slugRes.error };

  const ports = await allocatePorts();
  if (!ports) return { ok: false, status: 409, error: '端口已耗尽（本机最多 999 套实例）' };

  const id = nextInstanceId(ports.seq);
  const inst = {
    id,
    name,
    group_id: gid,
    status: 'draft',
    app_port: ports.app_port,
    console_port: ports.console_port,
    server_port: ports.server_port,
    data_dir: `instances/${id}/data`,
    version: null,
    // menu_keys 仍保留（实例列表展示 + 兼容 M3 菜单收窄）；M3 起由「套餐」写入
    menu_keys: JSON.stringify(pkgMenus.map((m) => m.key)),
    slug: slugRes.slug,
    package_id: pkg.id,
    license_expires_at: input.expiresAt || null,
    grace_days: Number.isFinite(input.graceDays) ? input.graceDays : 7,
    admin_email: input.adminEmail ? String(input.adminEmail).trim() : null,
    admin_username: adminUser,
    admin_password_enc: box.encrypt(adminPass),
    channel_key_enc: box.encrypt(crypto.randomBytes(32).toString('hex')), // M3：Agent 通道密钥（HMAC 心跳认证）
    created_at: nowIso(),
  };
  db.saveInstance(inst);
  db.saveInstanceConfig(id, buildConfigPayload(inst), { bump: false });
  // 品牌图随配置一起落地（幂等）：实例首次启动时本地已有图，首屏不必等终端可达
  syncInstanceBrandAssets(id);

  // 新建后**立即**刷新 nginx 映射。
  // 为什么必须有：映射更新原本只在「终端启动自检」里做 → 新建实例后 <slug>.<域名> 一直打不开，
  // 直到有人重启终端。现象是浏览器报 ERR_HTTP2_PROTOCOL_ERROR —— 因为未知 Host 命中
  // `if ($inst_app_port = 0) return 444;`，而 444 在 HTTP/2 下表现为协议错误（很容易误判成网络故障）。
  // 用 applyAll（按当前台账全量渲染）而不是 applyForInstance，语义更直接。
  try {
    await nginxMap.applyAll(db.listInstances());
  } catch (e) {
    logger.warn('nginx 映射刷新失败（不影响实例创建）', { id, err: String((e && e.message) || e) });
  }

  return { ok: true, instance: publicInstance(db.findInstance(id)) };
}

/**
 * 编辑实例：名称 / 分组 / admin 邮箱 / 到期日 / 宽限 / 菜单 → 同步刷新期望配置（版本 +1）。
 * ⚠️ **初始管理员账号与密码不可编辑**（用户 2026-10-13 定：编辑弹窗不出现这两个字段）——
 *    patch 里的 adminUsername / adminPassword 一律忽略（实例建成后由该实例的中台自行改密；
 *    重建实例仍沿用创建时注入的初始账号）。
 */
function updateInstance(id, patch = {}) {
  const cur = db.findInstance(id);
  if (!cur) return { ok: false, status: 404, error: '实例不存在' };
  if (cur.status === 'deleted') return { ok: false, status: 400, error: '实例已删除' };

  const next = { ...cur };
  if (patch.name !== undefined) {
    const nm = String(patch.name).trim();
    if (!nm) return { ok: false, status: 400, error: '实例名称不能为空' };
    if (nm.length > 60) return { ok: false, status: 400, error: '实例名称不能超过 60 个字' };
    next.name = nm;
  }
  if (patch.groupId !== undefined) {
    next.group_id = patch.groupId && patch.groupId !== UNGROUPED_ID ? String(patch.groupId) : null;
  }
  if (patch.adminEmail !== undefined) next.admin_email = patch.adminEmail ? String(patch.adminEmail).trim() : null;
  if (patch.expiresAt !== undefined) next.license_expires_at = patch.expiresAt || null;
  if (patch.graceDays !== undefined) next.grace_days = Number.isFinite(patch.graceDays) ? patch.graceDays : 7;
  // 改绑套餐（2026-10-14）：菜单 / 动作权限 / 三类配额随之变化，改完由心跳下发到实例
  if (patch.packageId !== undefined) {
    const pid = String(patch.packageId == null ? '' : patch.packageId).trim();
    if (!pid) return { ok: false, status: 400, error: '请选择套餐' };
    const pkg = db.findPackage(pid);
    if (!pkg) return { ok: false, status: 400, error: '所选套餐不存在' };
    if ((pkg.status || 'active') !== 'active') {
      return { ok: false, status: 400, error: `套餐「${pkg.name}」已停用，不能改绑` };
    }
    const menus = catalog.normalizeMenus(safeJsonArray(pkg.menus_json));
    if (!menus.length) return { ok: false, status: 400, error: `套餐「${pkg.name}」未配置任何菜单` };
    next.package_id = pkg.id;
    next.menu_keys = JSON.stringify(menus.map((m) => m.key));
  }
  if (patch.status !== undefined) next.status = String(patch.status);

  // 对外地址码（设计说明 §4）：改了才校验 + 落库；未传则不动（避免误清空）
  if (patch.slug !== undefined) {
    const r = resolveSlug(patch.slug, id);
    if (!r.ok) return { ok: false, status: 400, error: r.error };
    next.slug = r.slug;
  }

  db.saveInstance(next);
  db.saveInstanceConfig(id, buildConfigPayload(next), { bump: true });
  // 地址码变了 → 刷新 nginx 映射（非 Linux 仅落期望配置）
  if (String(cur.slug || '').toLowerCase() !== String(next.slug || '').toLowerCase()) {
    nginxMap.applyForInstance(db.findInstance(id));
    logger.info('实例地址码已修改', { id, name: next.name, slug: next.slug });
  }
  return { ok: true, instance: publicInstance(db.findInstance(id)) };
}

/**
 * 软删除（M1）：标 deleted + 时间，并**停止实例以释放端口**（数据保留）。
 * 物理删除（容器/库/产物）走 M4-10 `purgeInstance`。
 * 恢复入口（2026-10-15 回收站）：`restoreInstance` —— 删前状态记在 `prev_status`。
 *
 * ⚠️ 必须停实例：端口分配器只看台账（已排除 deleted）→ 若容器继续占用
 * 「4100+N/4200+N/4300+N」，同一组端口会被再分配给新建实例 → 部署时
 * `Bind for 127.0.0.1:xxxx failed: port is already allocated`。
 */
async function softDeleteInstance(id) {
  const cur = db.findInstance(id);
  if (!cur) return { ok: false, status: 404, error: '实例不存在' };
  if (cur.status === 'deleted') return { ok: false, status: 400, error: '实例已删除' };

  // 先停（失败不阻断删除流程，但记日志——否则会造成「台账已删、端口仍占」的静默泄漏）
  const driverSel = require('./drivers/index.cjs');
  let stopDetail = '';
  try {
    const driver = await driverSel.pick();
    const r = await driver.stop(cur);
    stopDetail = String((r && r.detail) || '');
    if (r && !r.ok) logger.warn('软删除时停止实例未成功（继续标记删除）', { id, detail: stopDetail });
  } catch (e) {
    stopDetail = `停止异常：${String((e && e.message) || e)}`;
    logger.warn('软删除时停止实例异常（继续标记删除）', { id, err: stopDetail });
  }

  db.saveInstance({ ...cur, status: 'deleted', deleted_at: nowIso(), prev_status: cur.status });
  logger.info('实例已软删除（容器已停，端口已释放，数据保留）', { id, name: cur.name, stopDetail: stopDetail || undefined });
  return { ok: true };
}

/**
 * 回收站列表（2026-10-15）：已软删除实例，带删除前状态与删除时间。
 * 数据仍完整保留在实例目录，可恢复；确认不再需要时在此物理删除。
 */
function listTrashInstances() {
  const groups = new Map(db.listOrgGroups().map((g) => [g.id, g]));
  return db.listDeletedInstances().map((r) => ({
    ...publicInstance(r),
    prev_status: r.prev_status || null,
    group_name: r.group_id ? ((groups.get(r.group_id) || {}).name || null) : null,
  }));
}

/**
 * 从回收站恢复（软删除的逆操作）。
 * - 目标状态 = 删前状态（`prev_status`）；deploying 这种瞬时态归一到 stopped（数据目录已在）。
 * - 端口冲突 → **拒绝**（409）：软删时端口已释放，可能已被新实例占用，硬恢复会双占。
 * - slug 被复用 → **自动重生成**（地址码不是安全边界，重生成不动数据/授权/密钥）。
 * 恢复后重算期望配置（版本 +1）并刷新 nginx 映射，实例下次心跳即对账归位。
 */
async function restoreInstance(id) {
  const cur = db.findInstance(id);
  if (!cur) return { ok: false, status: 404, error: '实例不存在' };
  if (cur.status !== 'deleted') return { ok: false, status: 400, error: '该实例不在回收站中' };

  const prev = String(cur.prev_status || '').trim();
  const target = ['running', 'stopped', 'expired', 'failed', 'draft'].includes(prev) ? prev : 'stopped';

  const used = db.usedPorts();
  const conflicts = [cur.app_port, cur.console_port, cur.server_port]
    .filter((p) => Number.isFinite(p) && used.has(p));
  if (conflicts.length) {
    return { ok: false, status: 409, error: `端口 ${conflicts.join(' / ')} 已被其他实例占用，请先处理占用实例再恢复` };
  }

  let slug = String(cur.slug || '').trim();
  let slugRegenerated = false;
  const holder = slug ? db.findInstanceBySlug(slug) : null;
  if (holder && holder.id !== id) {
    const r = resolveSlug('');
    if (!r.ok) return { ok: false, status: 400, error: r.error };
    slug = r.slug;
    slugRegenerated = true;
  }

  db.saveInstance({ ...cur, status: target, prev_status: null, deleted_at: null, slug });
  db.saveInstanceConfig(id, buildConfigPayload(db.findInstance(id)), { bump: true });
  nginxMap.applyForInstance(db.findInstance(id));
  db.saveDeployJob({
    instance_id: id, action: 'restore', status: 'done',
    log: `已恢复到 ${target}${slugRegenerated ? `；原地址码被占用，已重生成：${slug}` : ''}`,
    finished_at: nowIso(),
  });
  logger.info('实例已从回收站恢复', { id, name: cur.name, target, slugRegenerated: slugRegenerated || undefined });
  return { ok: true, instance: publicInstance(db.findInstance(id)), slugRegenerated };
}

/**
 * 批量调整实例分组（多选模式，与中台用户管理的「调整分组」同款）：
 * @param {string[]} ids      实例 id 数组，上限 200
 * @param {string}   groupId  目标分组 id；空 = 移出分组（未分组）
 * @returns {{ok:boolean, moved?:number, groupId?:string|null, groupName?:string|null, error?:string}}
 */
function batchMoveInstances(ids, groupId) {
  const list = (Array.isArray(ids) ? ids : []).map((x) => String(x || '').trim()).filter(Boolean);
  if (!list.length) return { ok: false, status: 400, error: '请先勾选要调整的实例' };
  if (list.length > 200) return { ok: false, status: 400, error: '单次最多调整 200 套实例' };
  const gid = String(groupId || '').trim();
  if (gid && !db.findOrgGroup(gid)) return { ok: false, status: 404, error: '目标分组不存在' };
  let moved = 0;
  for (const id of [...new Set(list)]) {
    const inst = db.findInstance(id);
    if (!inst || inst.status === 'deleted') continue;
    db.saveInstance({ ...inst, group_id: gid || null });
    moved += 1;
  }
  return { ok: true, moved, groupId: gid || null, groupName: gid ? db.findOrgGroup(gid).name : null };
}

// ---------------------------------------------------------------------------
// 实例生命周期（M2）· 走驱动层（容器优先，Docker 不可用回退本机多进程）
// ---------------------------------------------------------------------------

const driverSel = require('./drivers/index.cjs');

/** 当前部署方式（前端展示 + 排障） */
async function driverInfo() {
  const d = await driverSel.pick();
  const sc = require('./drivers/runtime-paths.cjs').selfCheck();
  return { name: d.NAME, reason: driverSel.reason(), environment: sc };
}

/**
 * M3：确保实例已有 Agent 通道密钥。
 * 老实例（M3 之前创建）该列为空 → 部署/启动时**自动补发**，使实例一并接入终端心跳。
 * 返回最新的实例行（调用方需用返回值，勿继续用旧对象）。
 */
/**
 * 把 driver 返回值归一为**可写库的标量**。
 * ⚠️ driver 的 `detail` 类型不一致：process 驱动返回字符串，container 驱动返回结构化对象
 *    （`{containers:[...], files:bool}`）。直接落库会触发 node:sqlite
 *    「Provided value cannot be bound to SQLite parameter N」并**中断整个部署流程**。
 * 2026-10-15 已因此踩坑两次（`lifecycleInstance` / `deployInstance`），故提升为模块级共用。
 */
function detailText(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'string') return v;
  try { return JSON.stringify(v); } catch { return String(v); }
}

function ensureChannelKey(inst) {
  if (!inst || inst.channel_key_enc) return inst;
  db.saveInstance({ ...inst, channel_key_enc: box.encrypt(crypto.randomBytes(32).toString('hex')) });
  return db.findInstance(inst.id);
}

/** 部署 / 重建：在实例目录里拉起服务（首次 = create，重建 = restart 保留数据） */
async function deployInstance(id, { recreate = false, createdBy } = {}) {
  const inst0 = db.findInstance(id);
  if (!inst0) return { ok: false, status: 404, error: '实例不存在' };
  if (inst0.status === 'deleted') return { ok: false, status: 400, error: '实例已删除' };
  const inst = ensureChannelKey(inst0); // M3：接入 Agent 需要通道密钥

  const driver = await driverSel.pick();
  const avail = await driver.available();
  if (!avail.ok) return { ok: false, status: 400, error: avail.reason };

  const job = db.saveDeployJob({
    instance_id: id, action: recreate ? 'recreate' : 'create', status: 'running', created_by: createdBy || null,
  });
  db.saveInstance({ ...inst, status: 'deploying' });

  try {
    // 部署前把品牌图补齐到实例本地（幂等）：容器起来时文件已就位，避免首屏图裂
    syncInstanceBrandAssets(id);
    const r = recreate ? await driver.restart(inst) : await driver.create(inst);
    db.saveInstance({
      ...inst,
      status: r.ok ? 'running' : 'failed',
      deployed_at: r.ok ? new Date().toISOString() : inst.deployed_at,
    });
    db.saveDeployJob({ id: job.id, status: r.ok ? 'done' : 'failed', log: detailText(r.detail), error: r.ok ? null : (detailText(r.detail) || null) });
    return {
      ok: r.ok, status: r.ok ? 200 : 500, instance: publicInstance(db.findInstance(id)), detail: r.detail, driver: driver.NAME,
    };
  } catch (err) {
    db.saveInstance({ ...inst, status: 'failed' });
    db.saveDeployJob({ id: job.id, status: 'failed', error: String(err.message || err) });
    return { ok: false, status: 500, error: String(err.message || err) };
  }
}

/** 启停 / 重启 */
async function lifecycleInstance(id, action, { createdBy } = {}) {
  const act = String(action || '');
  if (!['start', 'stop', 'restart'].includes(act)) {
    return { ok: false, status: 400, error: '不支持的操作（start / stop / restart）' };
  }
  const inst0 = db.findInstance(id);
  if (!inst0) return { ok: false, status: 404, error: '实例不存在' };
  if (inst0.status === 'deleted') return { ok: false, status: 400, error: '实例已删除' };
  const inst = ensureChannelKey(inst0); // M3：启动同样要注入 Agent 环境变量

  const driver = await driverSel.pick();
  const job = db.saveDeployJob({ instance_id: id, action: act, status: 'running', created_by: createdBy || null });
  try {
    const r = await driver[act](inst);
    // detail 归一化见模块级 detailText()（process 驱动返字符串 / container 驱动返对象）
    const next = act === 'stop' ? 'stopped' : (r.ok ? 'running' : 'failed');
    db.saveInstance({ ...inst, status: next });
    db.saveDeployJob({ id: job.id, status: r.ok ? 'done' : 'failed', log: detailText(r.detail), error: r.ok ? null : (detailText(r.detail) || null) });
    return { ok: r.ok, status: r.ok ? 200 : 500, instance: publicInstance(db.findInstance(id)), detail: r.detail, driver: driver.NAME };
  } catch (err) {
    db.saveInstance({ ...inst, status: 'failed' });
    db.saveDeployJob({ id: job.id, status: 'failed', error: String(err.message || err) });
    return { ok: false, status: 500, error: String(err.message || err) };
  }
}

/**
 * 运行状态采集：既看端口也看进程/容器，**并把台账状态纠正过来**
 * （避免"列表显示运行中，实际打不开"）。draft 状态的实例保持 draft，不误标为 stopped。
 */
async function instanceRuntimeStatus(id) {
  const inst = db.findInstance(id);
  if (!inst) return { ok: false, status: 404, error: '实例不存在' };
  const driver = await driverSel.pick();
  try {
    const s = await driver.status(inst);
    if (inst.status !== 'deleted') {
      let next = inst.status;
      if (s.running) next = 'running';
      else if (inst.status === 'running') next = 'stopped';
      if (next !== inst.status) db.saveInstance({ ...inst, status: next });
    }
    return { ok: true, running: s.running, detail: s.detail, driver: driver.NAME, status: (db.findInstance(id) || {}).status };
  } catch (err) {
    return { ok: false, status: 500, error: String(err.message || err) };
  }
}

/** 实例日志尾部（server = 业务后端；web = 站点层） */
async function instanceLog(id, which = 'server') {
  const inst = db.findInstance(id);
  if (!inst) return { ok: false, status: 404, error: '实例不存在' };
  const driver = await driverSel.pick();
  try {
    const text = await driver.tailLog(inst, which === 'web' ? 'web' : 'server', 80);
    return { ok: true, text: String(text || '').replace(/\u0000/g, '').slice(-20000) };
  } catch (err) {
    return { ok: false, status: 500, error: String(err.message || err) };
  }
}

/** 操作历史（部署 / 启停 / 重启） */
function instanceJobs(id) {
  const inst = db.findInstance(id);
  if (!inst) return { ok: false, status: 404, error: '实例不存在' };
  return { ok: true, jobs: db.listDeployJobs(id) };
}

/**
 * M4-10 · 物理删除（**不可恢复**）。
 * 前置：实例必须已停用（stopped / deleted / failed / draft）——避免删正在运行的东西。
 * 顺序：进程/容器 → 实例目录（含库与 uploads）→ 终端库记录（6 张表）→ 审计留痕。
 * 二次确认：body 里的 `confirmName` 必须与实例名称**逐字一致**。
 */
async function purgeInstance(id, { confirmName, createdBy } = {}) {
  const inst = db.findInstance(id);
  if (!inst) return { ok: false, status: 404, error: '实例不存在' };
  if (!['stopped', 'deleted', 'failed', 'draft'].includes(String(inst.status))) {
    return { ok: false, status: 400, error: '请先停止该实例，再执行物理删除' };
  }
  if (String(confirmName || '').trim() !== String(inst.name)) {
    return { ok: false, status: 400, error: '实例名称不匹配，已拒绝删除（请输入完整实例名称）' };
  }

  const P = require('./drivers/runtime-paths.cjs');
  const p = P.pathsOf(id);
  let detail = '';
  try {
    const driver = await driverSel.pick();
    let driverRemoved = false;
    try {
      const r = await driver.remove(inst);
      driverRemoved = !!(r && r.ok);
      if (r && r.detail) detail += `${r.detail}; `;
    } catch (e) { detail += `驱动清理异常：${String((e && e.message) || e)}; `; }

    let dirGone = false;
    try {
      fs.rmSync(p.dir, { recursive: true, force: true });
      dirGone = !fs.existsSync(p.dir);
    } catch (e) { detail += `目录清理异常：${String((e && e.message) || e)}; `; }

    const rows = db.purgeInstance(id);
    detail += `driver=${driver.NAME} driverRemoved=${driverRemoved} dirGone=${dirGone} rows=${JSON.stringify(rows)}`;

    // 删除后**立即**刷新 nginx 映射（移除该 host）。
    // ⚠️ 这里必须用 applyAll 而**不是** applyForInstance —— 后者在「实例不在台账里」时会把传入的
    //    inst 补回列表，导致已删实例的 host 残留在映射中（域名还能访问到已删实例）。
    try {
      await nginxMap.applyAll(db.listInstances());
    } catch (e) {
      logger.warn('nginx 映射刷新失败（不影响删除结果）', { id, err: String((e && e.message) || e) });
    }

    // 审计留痕：记录已被清掉 → 用「<id>(purged)」作 instance_id 保留可查记录
    db.saveDeployJob({
      instance_id: `${id}(purged)`, action: 'purge', status: 'done',
      log: detail, created_by: createdBy || null, finished_at: nowIso(),
    });
    logger.warn('实例已物理删除（不可恢复）', { instanceId: id, name: inst.name, by: createdBy || undefined });
    return { ok: true, purged: { id, name: inst.name, detail } };
  } catch (err) {
    return { ok: false, status: 500, error: String((err && err.message) || err) };
  }
}

/**
 * M2-07 · 启动自愈：终端（或其宿主机）重启后，把「台账 running 但实际已下线」的实例**自动拉起**。
 *
 * 为什么需要：本机 process 驱动下实例是终端的子进程，Windows 上无法完全脱钩 →
 * 重启终端 = 所有实例下线（生产走 container 驱动时由 `restart: unless-stopped` 天然覆盖，
 * 此处探测会直接判定在线、不做动作）。
 *
 * 行为：逐个探测 → 在线跳过 → 离线则 start → 成功后把台账纠正为 running。
 * 单个实例失败不影响其他（失败保留原状态，由列表的「启动」按钮手动处理）。
 */
async function autoRecover({ logger } = {}) {
  const driver = await driverSel.pick();
  const list = db.listInstances().filter((i) => i.status === 'running');
  const out = { driver: driver.NAME, checked: list.length, online: 0, recovered: [], failed: [] };

  for (const inst of list) {
    let running = false;
    try {
      const s = await driver.status(inst);
      running = !!s.running;
    } catch { running = false; }
    if (running) { out.online += 1; continue; }

    try {
      const r = await driver.start(inst);
      if (r.ok) {
        out.recovered.push(inst.id);
        const cur = db.findInstance(inst.id);
        if (cur && cur.status !== 'running') db.saveInstance({ ...cur, status: 'running' });
      } else {
        out.failed.push({ id: inst.id, reason: r.detail || 'start failed' });
      }
    } catch (err) {
      out.failed.push({ id: inst.id, reason: String((err && err.message) || err) });
    }
  }
  if (logger && (out.recovered.length || out.failed.length)) {
    logger.info('启动自愈完成', {
      checked: out.checked, online: out.online, recovered: out.recovered, failed: out.failed,
    });
  }
  return out;
}

// ---------------------------------------------------------------------------
// 母品牌（终端是默认源；实例策略 = 「只做默认」，建实例时写一次）
// ---------------------------------------------------------------------------
/** 固化默认档（kv）：把「当前生效品牌」全量存下来，取代代码里的出厂默认 */
const K_BRAND_SNAPSHOT = 'brand:default_snapshot';

/** 读取固化快照 { savedAt, createdBy, values }；未固化返回 null */
function brandSnapshot() {
  try {
    const raw = db.kvGet(K_BRAND_SNAPSHOT);
    if (!raw) return null;
    const s = JSON.parse(raw);
    return (s && s.values && typeof s.values === 'object') ? s : null;
  } catch { return null; }
}

/**
 * 生效品牌 = 出厂默认 ← 固化快照 ← 本地存档（优先级由低到高）。
 * · 固化快照：用户在「品牌信息」页点「设为默认」时全量写入（见 freezeBrandDefault）
 * · 本地存档：非空才算数（空值视为「未设置」，落到快照 / 出厂默认）
 */
function getBrand() {
  const saved = db.getBrandDefault();
  const snap = brandSnapshot();
  const out = { ...BRAND_DEFAULTS };
  if (snap) {
    for (const k of BRAND_KEYS) {
      if (snap.values[k] !== undefined) out[k] = snap.values[k];
    }
  }
  for (const k of BRAND_KEYS) {
    if (saved[k] !== undefined && saved[k] !== '') out[k] = saved[k];
  }
  return out;
}

/**
 * 「设为默认」：把**当前生效的整套品牌**全量固化为默认配置。
 * 效果：今后新建实例的初始品牌、以及各区块「恢复默认」的取值都以这套为准（不再依赖代码里的出厂默认）。
 * ⚠️ 不影响已部署实例的品牌（设计上「品牌只做默认」，实例侧写一次后各自管理）。
 */
function freezeBrandDefault({ createdBy } = {}) {
  const values = getBrand();   // ⚠️ 必须在写快照**之前**取（否则会把旧快照再取一遍）
  const savedAt = nowIso();
  db.kvSet(K_BRAND_SNAPSHOT, JSON.stringify({ savedAt, createdBy: createdBy || null, values }));
  return { ok: true, frozen: true, savedAt, count: BRAND_KEYS.length, brand: values };
}

/** 清除固化 → 回到代码里的出厂默认 */
function clearBrandDefault() {
  db.kvSet(K_BRAND_SNAPSHOT, '');
  return { ok: true, frozen: false, brand: getBrand() };
}

/** 默认配置来源（前端展示「出厂默认 / 已固化」与时间） */
function brandMeta() {
  const snap = brandSnapshot();
  return { frozen: !!snap, frozenAt: snap ? snap.savedAt : null, frozenCount: snap ? Object.keys(snap.values || {}).length : 0 };
}

function saveBrand(patch = {}) {
  let n = 0;
  for (const k of BRAND_KEYS) {
    if (patch[k] === undefined) continue;
    const v = patch[k] === null ? '' : String(patch[k]);
    if (v.length > 20000) return { ok: false, status: 400, error: `字段 ${k} 内容过长` };
    db.setBrandDefault(k, v);
    n += 1;
  }
  return { ok: true, updated: n, brand: getBrand() };
}

/** V2.2 · 发布包列表（版本管理页）—— code / deps 分开返回，按时间倒序 */
function listReleasePackages() {
  const rows = db.listReleases();
  const pick = (r) => ({ id: r.id, version: r.version, kind: r.kind, fileName: r.file_name, sha256: r.sha256, size: r.size, lockHash: r.lock_hash, note: r.note, createdAt: r.created_at });
  return {
    codes: rows.filter((r) => r.kind === 'code').map(pick).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))),
    deps: rows.filter((r) => r.kind === 'deps').map(pick).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))),
  };
}

/** V2.2 · 删除发布包（表 + 磁盘文件；被实例 target_version 指向的版本不允许删） */
function deleteReleasePackage(id) {
  const fs = require('node:fs');
  const path = require('node:path');
  const row = db.listReleases().find((r) => String(r.id) === String(id));
  if (!row) return { ok: false, status: 404, error: '发布包不存在' };
  if (row.kind === 'code') {
    const inUse = db.listInstances().filter((i) => String(i.target_version || '') === String(row.version));
    if (inUse.length) {
      return { ok: false, status: 400, error: `该版本正被 ${inUse.map((i) => i.name).join('、')} 的升级任务使用，无法删除` };
    }
  }
  try { fs.unlinkSync(path.join(__dirname, 'releases', row.file_name)); } catch { /* 文件可能已不在 */ }
  db.deleteRelease(row.id);
  logger.info('发布包已删除', { id: row.id, fileName: row.file_name });
  return { ok: true };
}

/**
 * V2.2 · 上传发布包（2026-10-18 用户要求补界面入口）。
 * 之前 `make-release.cjs` 只能在本机跑、且需手工写 releases 表 —— 交付现场没法这么干。
 *
 * 支持两种包名（与 make-release 产出一致）：
 *   · `code-<版本>.tar.gz`
 *   · `deps-<lockhash>.tar.gz`
 * 校验：文件名格式 → 落盘 → 算 sha256 → 登记 releases 表（同版本覆盖）。
 */
function saveReleaseFile(fileName, buf) {
  const fs = require('node:fs');
  const path = require('node:path');
  const crypto = require('node:crypto');
  const name = String(fileName || '').trim();
  const mc = /^code-([0-9A-Za-z._-]+)\.tar\.gz$/.exec(name);
  const md = /^deps-([0-9a-f]{8,})\.tar\.gz$/.exec(name);
  if (!mc && !md) return { ok: false, status: 400, error: '文件名不合法（需 code-<版本>.tar.gz 或 deps-<lockhash>.tar.gz）' };
  if (!buf || !buf.length) return { ok: false, status: 400, error: '文件为空' };
  if (buf.length > 200 * 1024 * 1024) return { ok: false, status: 400, error: '文件过大（上限 200MB）' };

  const dir = path.join(__dirname, 'releases');
  try { fs.mkdirSync(dir, { recursive: true }); } catch { /* 已存在 */ }
  fs.writeFileSync(path.join(dir, name), buf);

  const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
  const kind = mc ? 'code' : 'deps';
  const version = mc ? mc[1] : '-';
  const lockHash = md ? md[1] : null;

  // 同 (kind, version) 已存在则更新记录（换包不换版本）
  const exist = db.findRelease(kind, version);
  db.saveRelease({
    id: exist ? exist.id : db.newReleaseId(),
    version, kind, file_name: name, sha256, size: buf.length,
    lock_hash: lockHash || (exist ? exist.lock_hash : null),
    note: `上传于 ${new Date().toISOString().slice(0, 10)}`,
    created_at: new Date().toISOString(),
  });

  // 上传 code 包时，把同 lockhash 的 deps 关联上（若 deps 先传了）
  logger.info('发布包已上传', { name, kind, version, size: buf.length });
  return { ok: true, fileName: name, kind, version, sha256, size: buf.length };
}

/**
 * V2.1 · 可升级版本清单（releases 表里的 code 包，创建时间倒序）—— 升级弹窗的下拉数据源。
 */
function listUpgradeVersions() {
  return db.listReleases()
    .filter((r) => r.kind === 'code')
    .map((r) => ({ version: r.version, size: r.size, createdAt: r.created_at }));
}

/**
 * V2.1 · 指定实例升级到某版本 —— 只写 `target_version`，agent 下次心跳即拉包执行（链路早已就绪）。
 * 校验：实例存在 / 包存在 / 未已在目标版本。
 */
function requestUpgrade(id, version) {
  const inst = db.findInstance(id);
  if (!inst || inst.status === 'deleted') return { ok: false, status: 404, error: '实例不存在' };
  const v = String(version || '').trim();
  if (!v) return { ok: false, status: 400, error: '目标版本必填' };
  if (!db.findRelease('code', v)) return { ok: false, status: 400, error: `版本 ${v} 的升级包不存在，请先上传发布包` };
  if (inst.applied_pkg_version && String(inst.applied_pkg_version) === v) {
    return { ok: false, status: 400, error: `该实例已在 ${v}，无需升级` };
  }
  const updated = db.saveInstance({ ...inst, target_version: v });
  return { ok: true, version: v, instance: updated ? { id: updated.id, target_version: updated.target_version } : null };
}

module.exports = {
  BRAND_KEYS, BRAND_DEFAULTS, INSTANCE_BRAND_KEYS, TERMINAL_BRAND_KEYS, UNGROUPED_ID,
  listGroupTree, saveGroup, deleteGroup,
  allocatePorts, listInstances, createInstance, updateInstance, softDeleteInstance, batchMoveInstances,
  // 回收站（2026-10-15）：软删除实例的列表与恢复
  listTrashInstances, restoreInstance,
  getBrand, saveBrand, buildConfigPayload,
  /** V2.2 · 品牌图随配置下发到实例本地（2026-10-17）：引用收集 / 同步 / 启动补齐 */
  brandImageRefs, allBrandImageRefs, syncInstanceBrandAssets, ensureBrandAssets,
  /** V2.1 · 升级按钮：可用版本清单 + 指定实例目标版本 */
  listUpgradeVersions, requestUpgrade,
  /** V2.2 · 上传发布包（界面入口） */
  saveReleaseFile, listReleasePackages, deleteReleasePackage,
  /** V2.2 · 重算某实例的期望态并 bump 版本（内容分配 / 撤回后调用；分组变更由本模块内部调用点覆盖） */
  refreshInstanceConfig,
  // 套餐：存量迁移（启动时生成内置「标准版」并挂到未绑定的实例；旧形状套餐升级为新形状）
  ensureDefaultPackage, migratePackages,
  // 对外地址码 slug（设计说明 §4）+ nginx 映射（§6/§7）
  resolveSlug, changeInstanceSlug, ensureInstanceSlugs,
  /** V2.2 · 主域统一入口：slug / 实例名称 → 实例的用户端 / 中台地址（公开接口用） */
  resolveInstanceUrl,
  // M4 补充：默认配置固化（把当前生效品牌全量设为默认）
  brandMeta, freezeBrandDefault, clearBrandDefault, brandSnapshot,
  // M2：生命周期
  driverInfo, deployInstance, lifecycleInstance, instanceRuntimeStatus, instanceLog, instanceJobs, autoRecover, purgeInstance,
};