/**
 * pickai.work V2.0 · 终端平台 · 到期通知（M4-08）
 *
 * 设计要点（设计说明 §5.5）：
 *   · **按状态迁移触发**，不靠每天扫库；节点：临期（≤30 天）/ 宽限 / 锁定 / 续期确认
 *   · **去重键 = (instance_id, node, expires_at_key)**：换算出新到期日后自动重新计一轮
 *   · **收件人** = 实例心跳上报的 admin 邮箱，终端页面手工覆盖兜底
 *   · **漏发补偿**：终端是发信单点 —— 启动时全量扫一遍「该发未发」
 *   · **失败必须留痕**（notify_logs.status=failed + 原因）
 *   · 邮件模板语言沿用 zh/en 两套（发给内部 admin）
 *
 * ⚠️ 通知是「尽力而为」的旁路：任何失败只记日志，绝不影响心跳 / 部署主流程。
 */

const db = require('./db.cjs');
const mail = require('./mail.cjs');
const licenseApi = require('./license-api.cjs');
const logger = require('./logger.cjs');

const NODES = ['expiring', 'grace', 'locked', 'renewed'];

function fmtDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return String(iso);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** 授权概览 → 通知节点（续期确认不在这里，由动作触发） */
function nodeOf(ov) {
  if (!ov || !ov.hasLicense) return null;
  if (ov.status === 'expiring') return 'expiring';
  if (ov.status === 'grace') return 'grace';
  if (ov.status === 'locked') return 'locked';
  return null;
}

/** 收件人：心跳上报的 admin 邮箱优先，其次终端手工覆盖 */
function recipientOf(inst) {
  return String(inst.reported_admin_email || '').trim() || String(inst.admin_email || '').trim() || null;
}

/**
 * 单个实例的到期通知检查（幂等：同 (node, expires_at_key) 只发一次）。
 * @returns {{action:string, node?:string}}
 */
async function notifyInstance(inst, { now } = {}) {
  const ov = licenseApi.overview(inst, now);
  const node = nodeOf(ov);
  if (!node) return { action: 'none' };
  const roundKey = ov.expiresAt;

  // 去重：本轮该节点已有记录（含 failed —— 失败由「重发」按钮单独处理，避免风暴）
  if (db.findNotifyLog(inst.id, node, roundKey)) return { action: 'duplicate', node };

  const to = recipientOf(inst);
  if (!to) return { action: 'no-recipient', node };

  const vars = {
    instanceName: inst.name,
    expiresAt: fmtDate(ov.expiresAt),
    daysLeft: ov.daysLeft === null ? '' : Math.max(0, ov.daysLeft),
    graceDays: ov.graceDays,
  };
  const lang = mail.getConfig().mail_lang;
  const tpl = mail.renderTemplate(`license_${node}`, lang, vars);

  let status = 'sent';
  let error = null;
  try {
    const r = await mail.sendMail(to, tpl.subject, tpl.text, { html: tpl.html });
    if (r.ok) status = 'sent';
    else if (r.skipped === 'no-smtp') { status = 'skipped'; error = '邮件服务未配置'; }
    else { status = 'failed'; error = r.error || '发送失败'; }
  } catch (e) {
    status = 'failed';
    error = String((e && e.message) || e);
  }

  db.saveNotifyLog({
    instance_id: inst.id, node, expires_at_key: roundKey, channel: 'email',
    to_addr: to, status, error,
  });
  if (status === 'sent') logger.info('已发出到期通知', { instanceId: inst.id, node, to });
  else logger.warn('到期通知未成功', { instanceId: inst.id, node, status, error });
  return { action: status, node };
}

/** 续期确认（续期成功后调用；新一轮到期日 → 独立一对一）
 * ⚠️ 旧到期日那一轮的节点记录保留（历史可查）；「续期」节点用**新**到期日做去重键。
 */
async function notifyRenewed(inst, expiresAt, { to } = {}) {
  const toAddr = String(to || '').trim() || recipientOf(inst);
  if (!toAddr) return { action: 'no-recipient' };
  if (db.findNotifyLog(inst.id, 'renewed', expiresAt)) return { action: 'duplicate' };
  const vars = { instanceName: inst.name, expiresAt: fmtDate(expiresAt) };
  const lang = mail.getConfig().mail_lang;
  const tpl = mail.renderTemplate('license_renewed', lang, vars);
  let status = 'sent'; let error = null;
  try {
    const r = await mail.sendMail(toAddr, tpl.subject, tpl.text, { html: tpl.html });
    if (r.ok) status = 'sent';
    else if (r.skipped === 'no-smtp') { status = 'skipped'; error = '邮件服务未配置'; }
    else { status = 'failed'; error = r.error || '发送失败'; }
  } catch (e) { status = 'failed'; error = String((e && e.message) || e); }
  db.saveNotifyLog({
    instance_id: inst.id, node: 'renewed', expires_at_key: String(expiresAt), channel: 'email',
    to_addr: toAddr, status, error,
  });
  return { action: status };
}

/** 全量扫描（启动时漏发补偿）：逐实例检查，失败不中断 */
async function scanAll({ logger: log } = {}) {
  const list = db.listInstances();
  const out = { checked: list.length, sent: 0, duplicate: 0, skipped: 0, failed: 0, noRecipient: 0 };
  for (const inst of list) {
    try {
      const r = await notifyInstance(inst);
      if (r.action === 'sent') out.sent += 1;
      else if (r.action === 'duplicate') out.duplicate += 1;
      else if (r.action === 'no-recipient') out.noRecipient += 1;
      else if (r.action === 'failed') out.failed += 1;
      else if (r.action === 'skipped') out.skipped += 1;
    } catch (e) {
      out.failed += 1;
      if (log) log.warn('到期通知扫描异常', { instanceId: inst.id, err: String((e && e.message) || e) });
    }
  }
  if (log && (out.sent || out.failed)) log.info('到期通知扫描完成', out);
  return out;
}

/** 手动重发某个节点（通知流水页用）：强制忽略去重，写一条新记录 */
async function resend(instanceId, node, expiresAtKey) {
  const inst = db.findInstance(instanceId);
  if (!inst) return { ok: false, status: 404, error: '实例不存在' };
  if (!NODES.includes(String(node))) return { ok: false, status: 400, error: '未知的通知节点' };
  const to = recipientOf(inst);
  if (!to) return { ok: false, status: 400, error: '该实例没有可用的收件邮箱' };
  const ov = licenseApi.overview(inst);
  const vars = {
    instanceName: inst.name,
    expiresAt: fmtDate(expiresAtKey || ov.expiresAt),
    daysLeft: ov.daysLeft === null ? '' : Math.max(0, ov.daysLeft),
    graceDays: ov.graceDays,
  };
  const tpl = mail.renderTemplate(`license_${node}`, mail.getConfig().mail_lang, vars);
  const r = await mail.sendMail(to, tpl.subject, tpl.text, { html: tpl.html });
  const status = r.ok ? 'sent' : (r.skipped === 'no-smtp' ? 'skipped' : 'failed');
  db.saveNotifyLog({
    instance_id: instanceId, node, expires_at_key: String(expiresAtKey || ov.expiresAt || ''),
    channel: 'email', to_addr: to, status, error: r.ok ? null : (r.error || null),
  });
  if (r.ok) return { ok: true, message: '已重新发出' };
  return { ok: false, status: 502, error: r.error || '发送失败' };
}

module.exports = { NODES, notifyInstance, notifyRenewed, scanAll, resend, nodeOf, recipientOf, fmtDate };
