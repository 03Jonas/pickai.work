/**
 * pickai.work V2.0 · 终端管理平台 · 套餐业务层
 *
 * 套餐 = 对中台功能做**细致化配置**（用户 2026-10-14 定稿口径）：
 *   · 菜单：**整个菜单开 / 关**（不细分增删改查）
 *   · 单功能按钮：仅 3 个（工作流「AI 优化工作流」；中台账号页「调整中台菜单」「工单设置」）
 *   · 数量上限：**4 类**（用户账号 / 邀请码 / 工作流 / 中台账号；0 = 无限）
 *
 * 新建实例时选套餐，配置经心跳下发到实例侧生效。
 * 边界：只读写终端自己的 packages 表 + 实例台账的 package_id，**不触碰实例业务数据**。
 *
 * ⚠️ 菜单与单功能的合法范围由 menu-catalog.cjs 决定：配不出来的能力 = 中台没有的能力。
 */

const db = require('./db.cjs');
const logger = require('./logger.cjs');
const catalog = require('./menu-catalog.cjs');

/** 配额上限保护：单值不得超过此数（防误填天文数字），0 = 不限 */
const QUOTA_MAX = 100000;
const NAME_MAX = 30;
const DESC_MAX = 200;
const NOTE_MAX = 500;

// ---------------------------------------------------------------------------
// 读写
// ---------------------------------------------------------------------------

function parseMenus(v) {
  try {
    const a = JSON.parse(v || '[]');
    return Array.isArray(a) ? a : [];
  } catch { return []; }
}

/** 对外返回的套餐对象（menus_json → menus 数组；附实例占用数） */
function publicPackage(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    description: row.description || '',
    note: row.note || '',
    menus: parseMenus(row.menus_json),
    maxUsers: Number(row.max_users) || 0,
    maxInvites: Number(row.max_invites) || 0,
    maxWorkflows: Number(row.max_workflows) || 0,
    maxConsoleAccounts: Number(row.max_console_accounts) || 0,
    status: row.status || 'active',
    isBuiltin: !!row.is_builtin,
    sort: Number(row.sort) || 0,
    instanceCount: db.countInstancesByPackage(row.id),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function listPackages() {
  return { ok: true, packages: db.listPackages().map(publicPackage) };
}

/**
 * 某套餐占用的实例清单（列表「占用实例」列点击 → 侧拉查看）。
 * 字段与实例台账列表保持一致（id / 名称 / 状态 / 分组 / 端口），deleted 实例不计。
 */
function listPackageInstances(id) {
  const row = db.findPackage(id);
  if (!row) return { ok: false, status: 404, error: '套餐不存在' };
  const groups = new Map((db.listOrgGroups() || []).map((g) => [g.id, g.name]));
  const instances = db.listInstances()
    .filter((i) => String(i.package_id || '') === String(id))
    .map((i) => ({
      id: i.id,
      name: i.name,
      status: i.status,
      groupName: i.group_id ? (groups.get(i.group_id) || null) : null,
      appPort: Number(i.app_port) || null,
      consolePort: Number(i.console_port) || null,
      serverPort: Number(i.server_port) || null,
      lastHeartbeatAt: i.last_heartbeat_at || null,
    }));
  return { ok: true, packageId: row.id, packageName: row.name, instances };
}

function getPackage(id) {
  const p = db.findPackage(id);
  if (!p) return { ok: false, status: 404, error: '套餐不存在' };
  return { ok: true, package: publicPackage(p) };
}

// ---------------------------------------------------------------------------
// 校验
// ---------------------------------------------------------------------------

/**
 * 校验并规范化入参。
 * 配额：`undefined`（完全没传）→ 不下发该字段（create 时用出厂默认、update 时保留原值）；
 *      `''` / `null` → 0（不限）；其余必须是 0~QUOTA_MAX 的整数。
 */
function validateInput(body, exceptId) {
  const b = body || {};

  const name = String(b.name == null ? '' : b.name).trim();
  if (!name) return { ok: false, error: '请填写套餐名称' };
  if (name.length > NAME_MAX) return { ok: false, error: `套餐名称不能超过 ${NAME_MAX} 个字` };
  const dup = db.findPackageByName(name);
  if (dup && dup.id !== exceptId) return { ok: false, error: `已存在同名套餐「${name}」` };

  const description = String(b.description == null ? '' : b.description).trim();
  if (description.length > DESC_MAX) return { ok: false, error: `套餐说明不能超过 ${DESC_MAX} 个字` };

  // 备注：运营内部自由文本（与「说明」分开，不对外展示）
  const note = String(b.note == null ? '' : b.note).trim();
  if (note.length > NOTE_MAX) return { ok: false, error: `备注不能超过 ${NOTE_MAX} 个字` };

  // 菜单（整体开关）+ 单功能：先规范化（丢未知菜单 / 丢该菜单不存在的单功能），再要求至少一个菜单
  const menus = catalog.normalizeMenus(b.menus);
  const mv = catalog.validateMenus(menus);
  if (!mv.ok) return { ok: false, error: mv.error };

  // 四类配额（定义来自目录，避免与前端/实例侧漂移）
  const quotas = {};
  for (const q of catalog.QUOTA_DEFS) {
    const raw = b[q.key];
    if (raw === undefined) continue;                     // 未传 → 交给上游决定（默认值 / 原值）
    if (raw === '' || raw === null) { quotas[q.key] = 0; continue; }
    const n = Number(raw);
    if (!Number.isInteger(n) || n < 0) return { ok: false, error: `${q.label}必须是不小于 0 的整数（0 表示不限）` };
    if (n > QUOTA_MAX) return { ok: false, error: `${q.label}不能超过 ${QUOTA_MAX}` };
    quotas[q.key] = n;
  }

  const status = b.status === 'disabled' ? 'disabled' : 'active';

  return { ok: true, clean: { name, description, note, menus, quotas, status } };
}

// ---------------------------------------------------------------------------
// 写操作
// ---------------------------------------------------------------------------

function nextPackageId() {
  for (let i = 1; i <= 9999; i += 1) {
    const cand = `pkg-${String(i).padStart(4, '0')}`;
    if (!db.findPackage(cand)) return cand;
  }
  return `pkg-${Date.now().toString(36)}`;
}

function createPackage(body) {
  const v = validateInput(body, null);
  if (!v.ok) return { ok: false, status: 400, error: v.error };

  const c = v.clean;
  // 未传的配额 → 出厂默认（用户账号/邀请码/中台账号默认无限=0；工作流默认 100）
  const q = { ...catalog.quotaDefaults(), ...c.quotas };
  const row = db.savePackage({
    id: nextPackageId(),
    name: c.name,
    description: c.description,
    note: c.note,
    menus_json: JSON.stringify(c.menus),
    max_users: q.maxUsers,
    max_invites: q.maxInvites,
    max_workflows: q.maxWorkflows,
    max_console_accounts: q.maxConsoleAccounts,
    status: c.status,
    is_builtin: 0,
    sort: 0,
  });
  logger.info('新增套餐', { id: row.id, name: row.name, menus: c.menus.length, quotas: q });
  return { ok: true, package: publicPackage(row) };
}

function updatePackage(id, body) {
  const cur = db.findPackage(id);
  if (!cur) return { ok: false, status: 404, error: '套餐不存在' };

  const v = validateInput(body, id);
  if (!v.ok) return { ok: false, status: 400, error: v.error };

  const c = v.clean;
  // 未传的配额 → 保留原值
  const q = {
    maxUsers: c.quotas.maxUsers === undefined ? Number(cur.max_users) || 0 : c.quotas.maxUsers,
    maxInvites: c.quotas.maxInvites === undefined ? Number(cur.max_invites) || 0 : c.quotas.maxInvites,
    maxWorkflows: c.quotas.maxWorkflows === undefined ? Number(cur.max_workflows) || 0 : c.quotas.maxWorkflows,
    maxConsoleAccounts: c.quotas.maxConsoleAccounts === undefined
      ? Number(cur.max_console_accounts) || 0 : c.quotas.maxConsoleAccounts,
  };
  const row = db.savePackage({
    ...cur,
    name: c.name,
    description: c.description,
    note: c.note,
    menus_json: JSON.stringify(c.menus),
    max_users: q.maxUsers,
    max_invites: q.maxInvites,
    max_workflows: q.maxWorkflows,
    max_console_accounts: q.maxConsoleAccounts,
    status: c.status,
    updated_at: new Date().toISOString(),
  });
  logger.info('更新套餐', { id, name: c.name, menus: c.menus.length, quotas: q });
  return { ok: true, package: publicPackage(row) };
}

/**
 * 启停（正常 / 停用）。
 * ⚠️ **有实例占用的套餐不允许停用**（2026-10-14）：停用后它既不能被新建/改绑选用，
 *    又还挂在存量实例上，语义矛盾且容易误以为「已废弃」；要求先改绑其它套餐。
 *    停用态套餐：不进入可选列表；已绑定的实例保持原配置（若曾是停用前绑上的）。
 */
function setPackageStatus(id, status) {
  const cur = db.findPackage(id);
  if (!cur) return { ok: false, status: 404, error: '套餐不存在' };
  const st = status === 'disabled' ? 'disabled' : 'active';

  if (st === 'disabled') {
    const used = db.countInstancesByPackage(id);
    if (used > 0) {
      return {
        ok: false,
        status: 409,
        error: `该套餐已被 ${used} 套实例占用，不能停用；请先为这些实例改绑其它套餐`,
      };
    }
  }

  const row = db.savePackage({ ...cur, status: st, updated_at: new Date().toISOString() });
  return { ok: true, package: publicPackage(row) };
}

function removePackage(id) {
  const cur = db.findPackage(id);
  if (!cur) return { ok: false, status: 404, error: '套餐不存在' };
  if (cur.is_builtin) return { ok: false, status: 400, error: '内置套餐不可删除' };

  const used = db.countInstancesByPackage(id);
  if (used > 0) {
    return { ok: false, status: 409, error: `该套餐已被 ${used} 套实例使用，请先为这些实例改绑其它套餐` };
  }
  db.deletePackage(id);
  logger.warn('删除套餐', { id, name: cur.name });
  return { ok: true };
}

/** 可选套餐列表（新建实例/改绑用）：只列「正常」状态的 */
function selectablePackages() {
  return {
    ok: true,
    packages: db.listPackages()
      .filter((p) => (p.status || 'active') === 'active')
      .map(publicPackage),
  };
}

module.exports = {
  QUOTA_MAX,
  listPackages, listPackageInstances, getPackage, createPackage, updatePackage, setPackageStatus, removePackage,
  selectablePackages, publicPackage, parseMenus,
};
