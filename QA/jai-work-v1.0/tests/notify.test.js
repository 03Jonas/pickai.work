/**
 * JAI-work · 任务通知测试（notify.cjs · A15）
 * 覆盖：邮件内容组装（完成 / 各错误码的失败）、未配 SMTP 静默跳过、开关关闭、异常兜底。
 * 不真发信（显式清空 SMTP 环境变量）。运行：node QA/jai-work-v1.0/tests/notify.test.js
 */
const path = require('node:path');

// 关键：确保本测试绝不会真的连 SMTP 发信
delete process.env.JAI_SMTP_HOST;
delete process.env.JAI_SMTP_USER;
delete process.env.JAI_SMTP_PASS;

const ROOT = path.join(__dirname, '..', '..', '..', 'jai-work-v1.0', 'server');
const notify = require(path.join(ROOT, 'notify.cjs'));
const { buildMail, notifyTask } = notify;

let pass = 0, fail = 0;
function check(name, cond, extra = '') {
  if (cond) { pass++; console.log(`  ✅ ${name}`); }
  else { fail++; console.log(`  ❌ ${name} ${extra}`); }
}

console.log('== 任务通知（A15）==');

// ---- 1) 完成通知内容 ----
const ready = buildMail({
  projectName: '安心搬家官网',
  previewUrl: 'http://127.0.0.1:3001',
  packagePath: 'C:/tmp/pkg.zip',
  testReport: [{ ok: true }, { ok: true }, { ok: false }],
}, 'ready');
check('完成通知：主题含项目名', ready.subject.includes('安心搬家官网'), ready.subject);
check('完成通知：正文含预览地址', ready.text.includes('http://127.0.0.1:3001'));
check('完成通知：含自检通过数 2/3', /2\/3/.test(ready.text), ready.text);
check('完成通知：含交付包路径', ready.text.includes('pkg.zip'));

// ---- 2) 失败通知内容（按错误码给引导）----
const failed = buildMail({ projectName: '测试站', error: '测试失败（已修复 3 轮）', errorCode: 'TEST_FAILED' }, 'failed');
check('失败通知：主题标明失败', failed.subject.includes('失败'), failed.subject);
check('失败通知：含错误原因与错误码', failed.text.includes('TEST_FAILED') && failed.text.includes('已修复 3 轮'));
check('失败通知：含重试引导', /重试/.test(failed.text));

const noKey = buildMail({ projectName: 'X', error: 'e', errorCode: 'NO_LLM_KEY' }, 'failed');
check('失败通知：NO_LLM_KEY → 提示绑定 API Key', /API Key/.test(noKey.text), noKey.text);

const blocked = buildMail({ projectName: 'X', error: 'e', errorCode: 'CONTENT_BLOCKED' }, 'failed');
check('失败通知：CONTENT_BLOCKED → 提示合规词库', /合规/.test(blocked.text), blocked.text);

const genFailed = buildMail({ projectName: 'X', error: 'e', errorCode: 'GEN_FAILED' }, 'failed');
check('失败通知：GEN_FAILED → 提示可直接重试', /重试/.test(genFailed.text));

// ---- 3) 无键兜底：未知错误码不报错 ----
const weird = buildMail({ projectName: 'X', error: '莫名错误', errorCode: 'SOMETHING_NEW' }, 'failed');
check('失败通知：未知错误码不崩且有正文', weird.text.includes('莫名错误') && weird.subject.includes('失败'));

// ---- 4) 运行时跳过（不真发信）----
(async () => {
  const r1 = await notifyTask({ projectName: 'X', sessionUsername: 'nobody_qa' }, 'ready');
  check('未配 SMTP → 静默跳过（skipped=no-smtp）', r1.ok === false && r1.skipped === 'no-smtp', JSON.stringify(r1));

  process.env.JAI_NOTIFY = '0';
  const r2 = await notifyTask({ projectName: 'X' }, 'ready');
  check('JAI_NOTIFY=0 → 通知整体关闭', r2.ok === false && r2.skipped === 'disabled', JSON.stringify(r2));
  delete process.env.JAI_NOTIFY;

  const r3 = await notifyTask(null, 'ready');
  check('空任务 → 不抛错，返回 no-task', r3.ok === false && r3.skipped === 'no-task', JSON.stringify(r3));

  console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('测试异常：', e); process.exit(1); });
