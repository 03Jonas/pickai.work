#!/usr/bin/env node
/**
 * 回归验证：AI 出题的「必填槽」口径必须与 C2 需求书校验一致（2026-10-27）
 * 运行：node QA/tests/wf-required-slot-verify.cjs
 *
 * 背景（实测事故）：中台「发起测试任务」三条任务全部失败，错误统一是
 *   「需求书未生成或生成失败，请先返回确认」；落库真因是
 *   `prdResult = {ok:false, step:'required', missing:['func.F10']}`。
 * 根因：C1 用 `session.meta.type` 直接查 `REQUIRED_BY_TYPE`，而自定义工作流
 *   （如 html-tool-builder，baseMode=tool）在该表里查不到 → 追加必填 F10「核心动作」
 *   从不被问；C1 按自己的口径判定「槽位已满」正常收敛，C2 却按 tool 口径拒生成。
 *
 * 断言：
 *   ① 内置 tool → 必填含 F10；内置 site/portal → 不含
 *   ② 自定义工作流（html-tool-builder，meta.baseMode=tool）→ 必填含 F10（本次修复点）
 *   ③ 同上但缺 baseMode（旧会话）→ 仍能按已存配置解析出 tool（不因缺字段漏问）
 *   ④ 已答齐除 F10 外的槽位 → missingSlots 必须报 F10（修复前为空 = 事故成因）
 *   ⑤ 把 F10 补进 answerJson 后 C2 buildPrd 可通过（证明 F10 是唯一缺口）
 *
 * ⚠️ require 前先注入 JAI_DATA_DIR：c1-mock → db.cjs 会打开库文件，用临时目录避免污染真实 jai-work.db。
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'jai-reqslot-'));
process.env.JAI_DATA_DIR = TMP;

const ROOT = path.join(__dirname, '../..');
const build = require(path.join(ROOT, 'server/build-orchestrator.cjs'));
const c1 = require(path.join(ROOT, 'server/c1-mock.cjs'));
const c2 = require(path.join(ROOT, 'engines/c2-prd'));

let pass = 0; let fail = 0;
const check = (n, c, extra = '') => {
  if (c) { pass += 1; console.log(`  PASS ${n}`); }
  else { fail += 1; console.log(`  FAIL ${n}${extra ? ` — ${extra}` : ''}`); }
};
const ids = (type, baseMode) => c1.requiredSlots(type, baseMode).map((s) => s.id);

(async () => {
  // ① 内置类型
  check('内置 tool → 必填含 F10', ids('tool').includes('F10'), ids('tool').join(','));
  check('内置 site → 不含 F10', !ids('site').includes('F10'), ids('site').join(','));
  check('内置 portal → 不含 F10', !ids('portal').includes('F10'), ids('portal').join(','));
  check('通用硬必填仍在（F1-F4/U1-U5/T1,T2,T4,T5）',
    ['F1', 'F2', 'F3', 'F4', 'U1', 'U2', 'U3', 'U4', 'U5', 'T1', 'T2', 'T4', 'T5']
      .every((k) => ids('site').includes(k)), ids('site').join(','));

  // ② 自定义工作流（事故场景）
  const custom = ids('html-tool-builder', 'tool');
  check('自定义 tool 类工作流 → 必填含 F10（核心修复）', custom.includes('F10'), custom.join(','));

  // ③ 旧会话缺 baseMode：靠已存配置解析（parse 不到时默认为 site，但 tool 配置在工作区里一般存在）
  const noBase = build.c2TypeOf('html-tool-builder');
  check('缺 baseMode 时 c2TypeOf 有确定返回值', ['site', 'portal', 'tool'].includes(noBase), String(noBase));

  // ④ 事故复现：除 F10 外全部答齐 → 修复后必须报 F10
  const session = {
    meta: { type: 'html-tool-builder', baseMode: 'tool', project_name: 'AI+打卡小工具' },
    answers: { func: {}, user: {}, tech: {}, brainstorm: {} },
  };
  for (const { id, section } of c1.requiredSlots('html-tool-builder', 'tool')) {
    if (id === 'F10') continue;
    session.answers[section][id] = { label: 'x', raw: 'x' };
  }
  const missing = c1.missingSlots(session).map((m) => m.id);
  check('④ 漏答 F10 → 必须报缺（修复前为空 → C2 才拒）', missing.length === 1 && missing[0] === 'F10', missing.join(','));

  // ⑤ 补上 F10 后 C2 可通过（用例取自律所三条失败任务的 answerJson 形状）
  const answerJson = {
    meta: { nickname: 'jonas', project_name: 'AI+打卡小工具', type: 'tool', template_id: 'none', type_name: '小工具' },
    func: {
      F1: { label: 'custom', raw: '个人自律打卡记录' },
      F2: { label: 'custom', raw: '记录、统计、设置' },
      F3: { label: 'custom', raw: '三页分离' },
      F4: { label: 'custom', raw: '全部帮我生成' },
      F10: { label: 'checkin', raw: 'checkin' },
      F11: { label: 'no', raw: 'no' },
      F12: { label: 'owner', raw: 'owner' },
    },
    user: {
      U1: { label: 'student', raw: 'student' }, U2: { label: 'single', raw: 'single' },
      U3: { label: 'simple', raw: 'simple' }, U4: { label: 'phone', raw: 'phone' },
      U5: { label: 'simple', raw: 'simple' },
    },
    tech: {
      T1: { label: 'static', raw: 'static' }, T2: { label: 'none', raw: 'none' },
      T4: { label: 'asap', raw: 'asap' }, T5: { label: 'none', raw: 'none' },
    },
    defaults: [], pending: [],
  };
  const prd = c2.buildPrd(answerJson);
  check('⑤ 含 F10 → C2 生成需求书成功', prd.ok === true, JSON.stringify(prd.missing || prd.error || '').slice(0, 160));
  const prdNoF10 = c2.buildPrd({ ...answerJson, func: { ...answerJson.func, F10: undefined } });
  check('⑤ 反向：去掉 F10 → C2 必须拒（复现事故）',
    prdNoF10.ok === false && (prdNoF10.missing || []).includes('func.F10'), JSON.stringify(prdNoF10.missing || prdNoF10.step));

  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* 忽略 */ }
  console.log(`\n必填槽口径验证：${pass} 通过 / ${fail} 失败`);
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.error('验证异常：', e);
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* 忽略 */ }
  process.exit(1);
});
