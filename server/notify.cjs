/**
 * pickai.work · 任务通知（A15 完成/失败通知）
 *
 * 【解决的问题】任务跑完或失败时没有任何通知，非技术用户只能一直盯着页面等。
 * 全库原先只有注册验证码邮件，任务节点是零通知。
 *
 * 【渠道】按「渠道（channel）」组织，每个渠道独立 try、互不影响：
 *   - 内置 email 渠道（复用 email-code.cjs 的 SMTP 客户端，零新增依赖）
 *     未配置 SMTP（环境变量 JAI_SMTP_*）时**静默跳过**，不影响构建主流程
 *   - 扩展新渠道：registerChannel('webhook', async (task, event, mail) => ({ ok, to?, error? }))
 *     渠道按注册顺序执行，任一渠道成功即视为通知成功（不阻断其余渠道）
 *
 * 【开关】JAI_NOTIFY=0 关闭全部任务通知。
 *
 * 【设计原则】通知是"尽力而为"的旁路：任何失败（取不到邮箱、SMTP 报错）
 * 都只记日志，绝不抛出——不能因为发不出邮件把已经成功的构建搞成失败。
 */

const db = require('./db.cjs');
const { sendMail, isSmtpConfigured } = require('./email-code.cjs');

// 失败原因说明（中/英）：随收件人语言选择（2026-10-11 多语言邮件）
const ERROR_HINTS = {
  NO_LLM_KEY: {
    zh: '还没有绑定 AI 模型的 API Key。绑定你自己的 Key 后重新构建即可。',
    en: 'No AI model API key is bound yet. Bind your own key and rebuild.',
  },
  GEN_FAILED: {
    zh: 'AI 生成的内容没有通过校验（已自动重试若干轮）。可以直接重试。',
    en: 'The AI-generated content did not pass validation (already retried several times). You can retry directly.',
  },
  TEST_FAILED: {
    zh: '生成结果没有通过自检（已自动修复若干轮）。可以直接重试。',
    en: 'The generated result did not pass self-checks (already auto-fixed several times). You can retry directly.',
  },
  CONTENT_BLOCKED: {
    zh: '生成的内容触发了平台合规词库。可以调整需求描述后重试。',
    en: 'The generated content triggered the platform compliance filter. Adjust the request and retry.',
  },
};

/** 收件邮箱：按会话用户名反查用户表 */
function resolveEmail(task) {
  try {
    const u = task.sessionUsername ? db.findUserByUsername(task.sessionUsername) : null;
    return u?.email || null;
  } catch {
    return null;
  }
}

/** 收件人语言：优先 task.userId，其次会话用户名反查；查不到 → null（回落默认发送语言） */
function resolveLang(task) {
  try {
    let uid = task.userId || null;
    if (!uid && task.sessionUsername) {
      const u = db.findUserByUsername(task.sessionUsername);
      uid = u && u.id;
    }
    return uid ? (db.getUserLang(uid) || null) : null;
  } catch { return null; }
}

function countTests(report) {
  const list = Array.isArray(report) ? report : [];
  const passed = list.filter((t) => t.ok).length;
  return { passed, total: list.length };
}

/** 组装邮件内容：{ subject, text }（lang = 'zh' | 'en'，静态文案随语言切换） */
function buildMail(task, event, lang = 'zh') {
  const en = lang === 'en';
  const name = task.projectName || (en ? 'Untitled project' : '未命名项目');

  if (event === 'failed') {
    const code = task.errorCode ? String(task.errorCode) : null;
    const hintText = code && ERROR_HINTS[code] ? (ERROR_HINTS[code][en ? 'en' : 'zh'] || ERROR_HINTS[code].zh) : '';
    const hint = hintText ? (en ? `\nNote: ${hintText}\n` : `\n说明：${hintText}\n`) : '';
    return {
      subject: en ? `[pickai.work] Build failed for "${name}"` : `【pickai.work】「${name}」构建失败`,
      text: (en ? [
        `Your project "${name}" failed to build.`,
        '',
        `Reason: ${task.error || 'Unknown error'}`,
        code ? `Error code: ${code}` : '',
        hint,
        // 「You can sign in…」引导语由邮件模板 task_failed 统一提供，此处不再重复
      ] : [
        `你的项目「${name}」构建失败了。`,
        '',
        `原因：${task.error || '未知错误'}`,
        code ? `错误码：${code}` : '',
        hint,
        // 「你可以登录…」引导语由邮件模板 task_failed 统一提供，此处不再重复
      ]).filter((l) => l !== '').join('\n'),
    };
  }

  // 默认：待验收（READY_FOR_REVIEW）
  const { passed, total } = countTests(task.testReport);
  return {
    subject: en ? `[pickai.work] "${name}" is ready for review` : `【pickai.work】「${name}」已生成，等待验收`,
    text: (en ? [
      `Your project "${name}" is ready for your review.`,
      '',
      task.previewUrl ? `Preview: ${task.previewUrl}` : '',
      total ? `Self-check: ${passed}/${total} passed` : '',
      // 交付包本地路径不再进邮件（2026-10-14）：对收件人是无意义的服务器/本机绝对路径，且暴露内部目录结构
      // 「Next step…」引导语与署名由邮件模板 task_done 统一提供，此处不再重复
    ] : [
      `你的项目「${name}」已经做好了，等你验收。`,
      '',
      task.previewUrl ? `预览地址：${task.previewUrl}` : '',
      total ? `自检结果：${passed}/${total} 项通过` : '',
      // 交付包本地路径不再进邮件（2026-10-14）：对收件人是无意义的服务器/本机绝对路径，且暴露内部目录结构
      // 「下一步…」引导语与署名由邮件模板 task_done 统一提供，此处不再重复
    ]).filter((l) => l !== '').join('\n'),
  };
}

// ---- 渠道注册表 ----
// 每个渠道：async (task, event, mail) => { ok:boolean, to?:string, error?:string, skipped?:string }
const CHANNELS = new Map();

/** 注册通知渠道（扩展点：webhook / 企微 / 钉钉 等） */
function registerChannel(name, fn) { CHANNELS.set(name, fn); return name; }
/** 已注册渠道名 */
function listChannels() { return [...CHANNELS.keys()]; }

// 内置渠道：邮件
registerChannel('email', async (task, event, mail) => {
  if (!isSmtpConfigured()) return { ok: false, skipped: 'no-smtp' };
  const to = resolveEmail(task);
  if (!to) return { ok: false, skipped: 'no-email' };
  // 套用可配置邮件模板（task_done / task_failed）渲染 HTML；失败回退纯文本
  let html = null;
  try {
    const mailTpl = require('./mail-template.cjs');
    const rendered = mailTpl.renderMail(event === 'failed' ? 'task_failed' : 'task_done', {
      user: to.split('@')[0],
      project_name: task.projectName || (mail.lang === 'en' ? 'Untitled project' : '未命名项目'),
      detail: mail.text,
    }, { lang: mail.lang });
    if (rendered) html = rendered.html;
  } catch { /* 模板渲染失败不影响通知主流程 */ }
  const r = await sendMail(to, mail.subject, mail.text, null, html);
  if (!r.ok) return { ok: false, error: r.error };
  return { ok: true, to };
});

/**
 * 发送任务通知（尽力而为，不抛错）。
 * 依次尝试所有已注册渠道；任一成功即 ok=true。全部失败时保持旧契约：
 * 有 error 就返回 error，否则返回第一个 skipped 原因。
 *
 * @param {object} task 任务对象
 * @param {'ready'|'failed'|'stopped'} event 事件类型
 * @returns {Promise<{ok:boolean, to?:string, skipped?:string, error?:string, channels?:Array}>}
 */
async function notifyTask(task, event) {
  if (!task) return { ok: false, skipped: 'no-task' };
  if (process.env.JAI_NOTIFY === '0') return { ok: false, skipped: 'disabled' };

  // 邮件语言：收件人语言可识别且该语言有模板 → 用之；否则默认发送语言
  let lang = resolveLang(task);
  try { lang = require('./mail-template.cjs').pickLang(lang, event === 'failed' ? 'task_failed' : 'task_done'); } catch { lang = 'zh'; }
  const mail = buildMail(task, event, lang);
  mail.lang = lang;
  const results = [];
  for (const [name, fn] of CHANNELS) {
    try {
      results.push({ channel: name, ...(await fn(task, event, mail)) });
    } catch (e) {
      // 单个渠道出意外不能影响其他渠道，更不能影响主流程
      console.warn(`[notify] 渠道 ${name} 异常（${task.taskId}）：${e.message}`);
      results.push({ channel: name, ok: false, error: e.message });
    }
  }

  const hit = results.find((r) => r.ok);
  if (hit) return { ok: true, to: hit.to, channels: results };

  const failed = results.find((r) => r.error);
  if (failed) {
    console.warn(`[notify] 通知失败（${task.taskId}）：${failed.error}`);
    return { ok: false, error: failed.error, channels: results };
  }
  return { ok: false, skipped: (results[0] && results[0].skipped) || 'no-channel', channels: results };
}

module.exports = { notifyTask, buildMail, ERROR_HINTS, registerChannel, listChannels };
