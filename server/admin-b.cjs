/**
 * pickai.work · 中台 B 系列管理模块（B1 邀请码 / B2 用量统计 / B3 模型 / B5 监控 / B12 敏感词）
 * 路由（由 index.cjs 挂载，prefix /api/admin，全需 admin token）：
 *   邀请码：POST /admin/invites   GET /admin/invites   DELETE /admin/invites/:code
 *   统计：   GET /admin/stats
 *   模型：   GET /admin/models   POST /admin/models
 *            POST /admin/models/:id/status   POST /admin/models/:id/default   DELETE /admin/models/:id
 *   监控：   GET /admin/monitor（执行器状态 + 失败告警清单）
 *   敏感词： GET /admin/words   POST /admin/words   PATCH /admin/words/:id
 *            DELETE /admin/words/:id
 */
const crypto = require('node:crypto');
const db = require('./db.cjs');

// ---------- B1 邀请码 ----------
function genCode(len = 10) {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 去易混淆字符
  let out = '';
  for (let i = 0; i < len; i += 1) out += alphabet[crypto.randomInt(alphabet.length)];
  return out;
}
function createInvite(note, customCode, groupId) {
  const code = customCode && customCode.trim() ? customCode.trim().toUpperCase() : genCode();
  const row = db.createInvite(code, note || null, groupId || null);
  return row;
}
function listInvites() {
  // 分组名映射一次取全（避免逐行查库）；绑定的分组若已被删除 → group_name 为 null，前端显示「未分组」
  const groupName = new Map(db.listUserGroups().map((g) => [g.id, g.name]));
  return db.listInvites().map((r) => {
    // 使用人邮箱联查（used_by 存 username；用户已删除时为 null）
    const usedEmail = r.used_by ? (db.findEndUser(db.findUserByUsername(r.used_by)?.id)?.email || null) : null;
    return {
      code: r.code, note: r.note, used_by: r.used_by, used_email: usedEmail, used_at: r.used_at, created_at: r.created_at,
      group_id: r.group_id || null,
      group_name: r.group_id ? (groupName.get(r.group_id) || null) : null,
      status: r.used_by ? 'used' : 'unused',
    };
  });
}
function removeInvite(code) { db.deleteInvite(code); return true; }

// ---------- B2 用量统计 ----------
function getStats() {
  const tasks = db.loadTasks();
  // 只统计用户端用户（users 表共用，role=admin 是中台登录账号，不计入）
  const users = db.listEndUsers();
  const statusCount = {};
  const failReasons = {};    // 失败原因归类（取 error 主干）
  const typeCount = {};      // 按 projectType
  const dayCount = {};       // 近 14 天按日任务数
  let ok = 0;

  for (const t of tasks) {
    const st = t.status || 'UNKNOWN';
    statusCount[st] = (statusCount[st] || 0) + 1;
    const type = t.prd?.project?.type || 'unknown';
    typeCount[type] = (typeCount[type] || 0) + 1;
    const day = (t.startedAt || t.createdAt || '').slice(0, 10);
    if (day) dayCount[day] = (dayCount[day] || 0) + 1;
    if (st === 'DELIVERED' || st === 'READY_FOR_REVIEW') ok += 1;
    if (st === 'FAILED' && t.error) {
      const m = /(?:Error|异常|失败|error):?\s*(.{0,40})/i.exec(t.error);
      const key = m ? m[1].trim() : t.error.slice(0, 40);
      failReasons[key] = (failReasons[key] || 0) + 1;
    }
  }

  const total = tasks.length;
  return {
    totals: {
      users: users.length,
      tasks: total,
      activeUsers: users.filter((u) => u.status === 'active').length,
      delivered: statusCount.DELIVERED || 0,
      failed: statusCount.FAILED || 0,
      running: (statusCount.BUILDING || 0) + (statusCount.TESTING || 0) + (statusCount.PACKAGING || 0),
      waiting: statusCount.READY_FOR_REVIEW || 0,
      successRate: total ? Math.round((ok / total) * 100) : 0,
    },
    statusCount,
    typeCount,
    failReasons: Object.entries(failReasons).sort((a, b) => b[1] - a[1]).slice(0, 10)
      .map(([reason, count]) => ({ reason, count })),
    // 近 14 天序列（含零）
    daily: Array.from({ length: 14 }, (_, i) => {
      const d = new Date(Date.now() - (13 - i) * 86400000);
      const key = d.toISOString().slice(0, 10);
      return { day: key, count: dayCount[key] || 0 };
    }),
  };
}

// ---------- B3 模型配置 ----------
// 与 server/byok.cjs 的 PROVIDERS 保持**单一数据源**：verifyKey 只认这几个服务商，
// 原先多列的 zhipu/qwen 会出现「能存进库、但保存前验证必 400」的假选项（2026-10-09 修正）
const KNOWN_PROVIDERS = Object.keys(require('./byok.cjs').PROVIDERS);
function modelPublic(row) { return db.publicModel(row); }

function saveModel(body) {
  const provider = String(body.provider || 'custom').trim();
  const model = String(body.model || '').trim();
  if (!model) return { ok: false, status: 400, error: '模型名必填' };
  if (!KNOWN_PROVIDERS.includes(provider)) return { ok: false, status: 400, error: `供应商需为：${KNOWN_PROVIDERS.join('/')}` };
  const existing = body.id ? db.findModel(body.id) : null;
  const m = db.saveModel({
    id: body.id || `m_${Date.now().toString(36)}${crypto.randomBytes(2).toString('hex')}`,
    provider, model,
    display_name: String(body.display_name || body.model).trim(),
    api_base: body.api_base ? String(body.api_base).trim() : null,
    // 编辑时留空 = 沿用已存 Key；前端回显的是掩码（sk-abc***xyz）→ 同样视为「未修改」，
    // 否则会把掩码字符串当成新 Key 加密存库（安全 P0 · C-3 的配套加固）
    api_key: (() => {
      const raw = String(body.api_key || '').trim();
      if (!raw || raw.includes('***')) return existing?.api_key || null;
      return raw;
    })(),
    is_default: body.is_default ? 1 : (existing?.is_default || 0),
    // 编辑时不传 status 要**保留原状态**（原实现缺省 active → 编辑一个已停用的模型会把它误启用，2026-10-09 修正）
    status: body.status ? (body.status === 'disabled' ? 'disabled' : 'active') : (existing?.status || 'active'),
    note: body.note ? String(body.note).trim() : null,
  });
  return { ok: true, model: db.publicModel(m) };
}

// ---------- B5 任务监控（执行器状态 + 失败清单） ----------
function getMonitor() {
  const running = [];
  const tasks = db.loadTasks();
  for (const t of tasks) {
    if (t.status === 'BUILDING' || t.status === 'TESTING' || t.status === 'PACKAGING') {
      running.push({
        taskId: t.taskId, projectName: t.projectName, status: t.status,
        stage: t.stages?.find((s) => s.status === 'running')?.label || null,
        startedAt: t.startedAt || t.createdAt,
      });
    }
  }
  // 「最近失败」提醒：**排除已忽略的任务** —— 忽略的语义是「这条失败我处理过了，别再提醒」，
  // 任务本身**仍留在任务总览列表里**（2026-10-10 用户澄清；原先误做成「从列表隐藏」）
  const failedRecent = tasks
    .filter((t) => t.status === 'FAILED' && !t.ignored)
    .sort((a, b) => String(b.finishedAt || '').localeCompare(String(a.finishedAt || '')))
    .slice(0, 10)
    .map((t) => {
      const session = t.sessionId ? db.loadSession(t.sessionId) : null;
      return {
        taskId: t.taskId, projectName: t.projectName,
        // 用户展示**统一取账号名**（用户端账号已无昵称，nickname 只属于中台账号）；
        // session 取不到时回退任务自带的 sessionUsername，避免显示「（未登录）」
        username: session?.meta?.username || t.sessionUsername || null,
        error: t.error || '未知错误',
        finishedAt: t.finishedAt || null,
      };
    });
  return { runningTasks: running, failedRecent };
}

// ---------- B12 敏感词库 ----------
const WORD_LEVELS = ['block', 'warn', 'hint'];
const DEFAULT_WORDS = [
  // 广告法极限词（block）
  ['block', '最好', '广告法'], ['block', '国家级', '广告法'], ['block', '世界级', '广告法'],
  ['block', '顶级', '广告法'], ['block', '第一品牌', '广告法'], ['block', '绝对', '广告法'],
  ['block', '全网第一', '广告法'], ['block', '史上最低价', '广告法'], ['block', '治愈', '医疗'],
  ['block', '根治', '医疗'], ['block', '包治百病', '医疗'],
  // 通用违规（warn）
  ['warn', '免费领取', '诱导'], ['warn', '点击有奖', '诱导'], ['warn', '跳楼价', '价格'],
];

function saveWord(body) {
  const word = String(body.word || '').trim();
  const level = WORD_LEVELS.includes(body.level) ? body.level : 'warn';
  if (!word) return { ok: false, status: 400, error: '敏感词必填' };
  if (db.findWordByText(word)) return { ok: false, status: 409, error: '该词已存在' };
  // 分组：前端传 groupId；传 groupName（导入/预置）时按名取组、不存在自动建
  const gid = body.groupId || db.ensureWordGroupByName(body.groupName || body.category);
  const w = db.saveWord({
    id: `w_${Date.now().toString(36)}${crypto.randomBytes(2).toString('hex')}`,
    level, word,
    category: body.category ? String(body.category).trim() : null,
    group_id: gid,
    enabled: body.enabled === false ? 0 : 1,
    note: body.note ? String(body.note).trim() : null,
  });
  return { ok: true, word: w };
}

// 批量导入：mode='overwrite' 覆盖重复词，'skip' 跳过重复词
function importWords(rows, mode = 'skip') {
  const result = { inserted: 0, updated: 0, skipped: 0, invalid: 0 };
  for (const r of Array.isArray(rows) ? rows : []) {
    const word = String((r && r.word) || '').trim();
    if (!word) { result.invalid++; continue; }
    const level = WORD_LEVELS.includes(r.level) ? r.level : 'warn';
    const exist = db.findWordByText(word);
    if (exist) {
      if (mode === 'overwrite') {
        db.updateWord(exist.id, {
          level,
          // 分组列非空时按组名解析（不存在自动建）；空 = 保留原分组
          groupId: r.groupName != null && String(r.groupName).trim()
            ? db.ensureWordGroupByName(r.groupName) : undefined,
          note: r.note != null && String(r.note).trim() ? String(r.note).trim() : exist.note,
        });
        result.updated++;
      } else {
        result.skipped++;
      }
    } else {
      db.saveWord({
        id: `w_${Date.now().toString(36)}${crypto.randomBytes(2).toString('hex')}`,
        level, word,
        category: r.groupName ? String(r.groupName).trim() : null,
        group_id: db.ensureWordGroupByName(r.groupName),
        enabled: 1,
        note: r.note ? String(r.note).trim() : '批量导入',
      });
      result.inserted++;
    }
  }
  return result;
}

function seedDefaultWordsIfEmpty() {
  if (db.listWords().length > 0) return;
  for (const [level, word, category] of DEFAULT_WORDS) {
    db.saveWord({
      id: `w_${crypto.randomBytes(4).toString('hex')}`,
      level, word, category,
      enabled: 1, note: '内置基础词库',
    });
  }
  console.log(`[敏感词] 已内置基础词库 ${DEFAULT_WORDS.length} 条`);
}

module.exports = {
  createInvite, listInvites, removeInvite,
  getStats,
  modelPublic, saveModel,
  getMonitor,
  saveWord, importWords, seedDefaultWordsIfEmpty,
  WORD_LEVELS,
};
