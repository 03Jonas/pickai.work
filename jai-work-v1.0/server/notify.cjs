/**
 * JAI-work · 任务通知（A15 完成/失败通知）
 *
 * 【解决的问题】任务跑完或失败时没有任何通知，非技术用户只能一直盯着页面等。
 * 全库原先只有注册验证码邮件，任务节点是零通知。
 *
 * 【渠道】邮件（复用 email-code.cjs 的 SMTP 客户端，零新增依赖）。
 * 未配置 SMTP（环境变量 JAI_SMTP_*）时**静默跳过**，不影响构建主流程。
 *
 * 【开关】JAI_NOTIFY=0 关闭全部任务通知。
 *
 * 【设计原则】通知是"尽力而为"的旁路：任何失败（取不到邮箱、SMTP 报错）
 * 都只记日志，绝不抛出——不能因为发不出邮件把已经成功的构建搞成失败。
 */

const db = require('./db.cjs');
const { sendMail, isSmtpConfigured } = require('./email-code.cjs');

const ERROR_HINTS = {
  NO_LLM_KEY: '还没有绑定 AI 模型的 API Key。绑定你自己的 Key 后重新构建即可。',
  GEN_FAILED: 'AI 生成的内容没有通过校验（已自动重试若干轮）。可以直接重试。',
  TEST_FAILED: '生成结果没有通过自检（已自动修复若干轮）。可以直接重试。',
  CONTENT_BLOCKED: '生成的内容触发了平台合规词库。可以调整需求描述后重试。',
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

function countTests(report) {
  const list = Array.isArray(report) ? report : [];
  const passed = list.filter((t) => t.ok).length;
  return { passed, total: list.length };
}

/** 组装邮件内容：{ subject, text } */
function buildMail(task, event) {
  const name = task.projectName || '未命名项目';

  if (event === 'failed') {
    const code = task.errorCode ? String(task.errorCode) : null;
    const hint = code && ERROR_HINTS[code] ? `\n说明：${ERROR_HINTS[code]}\n` : '';
    return {
      subject: `【JAI-work】「${name}」构建失败`,
      text: [
        `你的项目「${name}」构建失败了。`,
        '',
        `原因：${task.error || '未知错误'}`,
        code ? `错误码：${code}` : '',
        hint,
        '你可以登录 JAI-work，在「我的应用」里查看详情并一键重试。',
        '',
        '—— JAI-work 自动编程平台',
      ].filter((l) => l !== '').join('\n'),
    };
  }

  // 默认：待验收（READY_FOR_REVIEW）
  const { passed, total } = countTests(task.testReport);
  return {
    subject: `【JAI-work】「${name}」已生成，等待验收`,
    text: [
      `你的项目「${name}」已经做好了，等你验收。`,
      '',
      task.previewUrl ? `预览地址：${task.previewUrl}` : '',
      total ? `自检结果：${passed}/${total} 项通过` : '',
      task.packagePath ? `交付包：${task.packagePath}` : '',
      '',
      '下一步：登录 JAI-work，打开预览确认效果没问题后点「验收」，即可下载部署包。',
      '',
      '—— JAI-work 自动编程平台',
    ].filter((l) => l !== '').join('\n'),
  };
}

/**
 * 发送任务通知（尽力而为，不抛错）
 * @param {object} task 任务对象
 * @param {'ready'|'failed'|'stopped'} event 事件类型
 * @returns {Promise<{ok:boolean, skipped?:string, error?:string, to?:string}>}
 */
async function notifyTask(task, event) {
  if (!task) return { ok: false, skipped: 'no-task' };
  if (process.env.JAI_NOTIFY === '0') return { ok: false, skipped: 'disabled' };
  if (!isSmtpConfigured()) return { ok: false, skipped: 'no-smtp' };

  const to = resolveEmail(task);
  if (!to) return { ok: false, skipped: 'no-email' };

  const { subject, text } = buildMail(task, event);
  try {
    const r = await sendMail(to, subject, text);
    if (!r.ok) {
      console.warn(`[notify] 通知邮件发送失败（${task.taskId} → ${to}）：${r.error}`);
      return { ok: false, error: r.error };
    }
    return { ok: true, to };
  } catch (e) {
    // 兜底：任何意外都不能影响主流程
    console.warn(`[notify] 通知异常（${task.taskId}）：${e.message}`);
    return { ok: false, error: e.message };
  }
}

module.exports = { notifyTask, buildMail, ERROR_HINTS };
