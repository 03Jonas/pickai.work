/**
 * JAI-work · 公告（中台发布 → 用户端消息中心）
 *
 * 能力：富文本内容（服务端白名单清理）、定向推送（全体 / 分组 / 指定人）、撤回。
 * 定向模型：scope = 'public' | 'group' | 'user'，target_ids 存 JSON：
 *   { groupIds: [...] } 或 { userIds: [...] }
 * 可见性判定（listForUser）：
 *   public  → 全体可见
 *   group   → user.group_id ∈ groupIds（用户分组为单值，精确匹配）
 *   user    → user.id ∈ userIds
 * 撤回 ≠ 删除：status='retracted' 后用户端不再可见/不可再点开，但记录保留（可审计）。
 */
const db = require('./db.cjs');
const rt = require('./rich-text.cjs');
const sse = require('./sse.cjs');

const TITLE_MAX = 80;
const CONTENT_MAX = 20000; // 清理后的 HTML 长度上限
const SCOPES = ['public', 'group', 'user'];

function parseTargets(row) {
  if (!row || !row.target_ids) return {};
  try { return JSON.parse(row.target_ids) || {}; } catch { return {}; }
}

/** 目标用户 id 列表（SSE 定向推送用） */
function targetUserIds(row) {
  const users = db.listUsers().filter((u) => u.role !== 'admin'); // 公告面向用户端
  if (row.scope === 'public') return users.map((u) => u.id);
  const t = parseTargets(row);
  if (row.scope === 'group') {
    const set = new Set((t.groupIds || []).map(String));
    return users.filter((u) => u.group_id && set.has(String(u.group_id))).map((u) => u.id);
  }
  if (row.scope === 'user') {
    const set = new Set((t.userIds || []).map(String));
    return users.filter((u) => set.has(String(u.id))).map((u) => u.id);
  }
  return [];
}

/** 中台视角：列表（含定向摘要） */
function listForAdmin() {
  return db.listAnnouncements().map((row) => {
    const t = parseTargets(row);
    return {
      id: row.id,
      title: row.title,
      contentHtml: row.content_html,
      preview: rt.htmlToText(row.content_html, 60),
      publisherName: row.publisher_name,
      scope: row.scope,
      targetIds: t,
      status: row.status,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      retractedAt: row.retracted_at,
    };
  });
}

/** 用户端视角：我的公告（撤回的不可见）+ 已读标记 */
function listForUser(user) {
  if (!user) return [];
  const reads = db.readAnnouncementIds(user.id);
  return db.listAnnouncements()
    .filter((row) => row.status === 'published')
    .filter((row) => targetUserIds(row).includes(String(user.id)))
    .map((row) => ({
      id: row.id,
      title: row.title,
      contentHtml: row.content_html,
      publisherName: row.publisher_name,
      createdAt: row.created_at,
      read: reads.has(row.id),
    }));
}

/** 未读公告数（用户端消息红点） */
function countUnread(user) {
  return listForUser(user).filter((a) => !a.read).length;
}

/** 发布（新建或编辑）：{ title, contentHtml, scope, groupIds, userIds } */
function publish(adminUser, body = {}) {
  const title = String(body.title || '').trim().slice(0, TITLE_MAX);
  const contentHtml = rt.sanitizeHtml(body.contentHtml || '');
  const scope = SCOPES.includes(body.scope) ? body.scope : 'public';
  if (!title) return { ok: false, status: 400, error: '请填写公告标题' };
  if (!rt.htmlToText(contentHtml)) return { ok: false, status: 400, error: '请填写公告内容' };
  if (contentHtml.length > CONTENT_MAX) return { ok: false, status: 400, error: '公告内容过长' };

  let targetIds = null;
  if (scope === 'group') {
    const groupIds = Array.isArray(body.groupIds) ? body.groupIds.map(String).filter(Boolean) : [];
    if (!groupIds.length) return { ok: false, status: 400, error: '请至少选择一个接收分组' };
    targetIds = JSON.stringify({ groupIds });
  } else if (scope === 'user') {
    const userIds = Array.isArray(body.userIds) ? body.userIds.map(String).filter(Boolean) : [];
    if (!userIds.length) return { ok: false, status: 400, error: '请至少选择一个接收人' };
    targetIds = JSON.stringify({ userIds });
  }

  const editing = body.id ? db.getAnnouncement(body.id) : null;
  if (body.id && !editing) return { ok: false, status: 404, error: '公告不存在' };
  if (editing && editing.status === 'retracted') return { ok: false, status: 400, error: '已撤回的公告不可编辑' };

  const now = new Date().toISOString();
  const row = {
    id: editing ? editing.id : `an_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    title,
    content_html: contentHtml,
    publisher_id: adminUser.id,
    publisher_name: adminUser.nickname || adminUser.username || null,
    scope,
    target_ids: targetIds,
    status: 'published',
    created_at: editing ? editing.created_at : now,
    updated_at: now,
    retracted_at: null,
  };
  db.saveAnnouncement(row);
  // SSE：推给目标用户（新发布/编辑都会提示刷新）
  try { sse.toUsers(targetUserIds(row), { type: 'announcement', action: editing ? 'updated' : 'created', id: row.id }); } catch { /* 推送失败不影响发布 */ }
  return { ok: true, announcement: listForAdmin().find((x) => x.id === row.id) };
}

/** 撤回：用户端立即不可见（SSE 通知刷新） */
function retract(id) {
  const row = db.getAnnouncement(id);
  if (!row) return { ok: false, status: 404, error: '公告不存在' };
  if (row.status === 'retracted') return { ok: false, status: 400, error: '该公告已撤回' };
  const targets = targetUserIds(row); // 撤回前先算目标（撤后仍按原定向通知，让端上把它移出列表）
  db.retractAnnouncement(id);
  try { sse.toUsers(targets, { type: 'announcement', action: 'retracted', id }); } catch { /* 忽略 */ }
  return { ok: true };
}

/** 标记已读 */
function markRead(id, userId) {
  const row = db.getAnnouncement(id);
  if (!row || row.status !== 'published') return { ok: false, status: 404, error: '公告不存在' };
  db.markAnnouncementRead(id, userId);
  return { ok: true };
}

/** 一键已读：把当前用户可见的未读公告全部标记已读 */
function markAllRead(user) {
  if (!user) return { ok: false, status: 401, error: '未登录' };
  const unread = listForUser(user).filter((a) => !a.read);
  for (const a of unread) db.markAnnouncementRead(a.id, user.id);
  return { ok: true, marked: unread.length };
}

module.exports = {
  listForAdmin, listForUser, countUnread, publish, retract, markRead, markAllRead, targetUserIds,
  TITLE_MAX, SCOPES,
};
