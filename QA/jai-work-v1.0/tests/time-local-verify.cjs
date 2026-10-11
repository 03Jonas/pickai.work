#!/usr/bin/env node
/**
 * 回归验证：全站时间显示改为**本地时区**（2026-10-11）
 * 运行：node QA/jai-work-v1.0/tests/time-local-verify.cjs
 *
 * 现象（用户反馈）：今天上午 11:32 发起的任务，「发起时间」却显示 03:32 ——
 *   根因是 `shared/utils/format.js` 的 `fmtDateTime/fmtDate/fmtMsgTime` **直接切 ISO 字符串（= UTC）**，
 *   不做时区换算（该文件注释里早把这个坑标为「全站应统一改本地时区，属独立改动」）。
 *
 * 覆盖：
 *   【运行时】子进程设 TZ 后 import format.js（`--input-type=module`）
 *     ① TZ=Asia/Shanghai：`2026-10-11T03:32:00Z` → '2026-10-11 11:32'（+8 生效）
 *     ② TZ=UTC           ：同一输入 → '2026-10-11 03:32'（证明**跟随环境时区**，非硬编码偏移）
 *     ③ fmtDate / fmtMsgTime / 空值 / 非法值
 *   【静态契约】防止 UTC 口径回潮
 *     ④ format.js 不得再有 `slice(0, 16).replace('T', ' ')` 这类 UTC 原样截断
 *     ⑤ 后端两处日志时间戳（ai-test / build-orchestrator）不得再用 `toISOString().slice(11`
 *     ⑥ 部署模板 `.tools/deploy-ubuntu/jai-work-server.service` 必须设 `TZ=Asia/Shanghai`
 */
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');
const { spawn } = require('node:child_process');
const path = require('node:path');

const ROOT = path.join(__dirname, '../../../jai-work-v1.0');
const FMT_URL = pathToFileURL(path.join(ROOT, 'shared/utils/format.js')).href;
const ISO = '2026-10-11T03:32:00.000Z'; // UTC 03:32 = 北京 11:32

let pass = 0; let fail = 0;
const check = (name, cond, extra = '') => {
  if (cond) { pass += 1; console.log(`  PASS ${name}`); }
  else { fail += 1; console.log(`  FAIL ${name}${extra ? ` — ${extra}` : ''}`); }
};

/** 在指定 TZ 的子进程里跑 format.js，取回各函数输出 */
function runIn(tz) {
  const code = `
    const m = await import(${JSON.stringify(FMT_URL)});
    console.log(JSON.stringify({
      dt: m.fmtDateTime(${JSON.stringify(ISO)}),
      d: m.fmtDate(${JSON.stringify(ISO)}),
      msgOld: m.fmtMsgTime('2020-01-01T00:00:00.000Z'),
      empty: m.fmtDateTime(''),
      bad: m.fmtDateTime('not-a-date'),
      nullish: m.fmtDateTime(null),
    }));
  `;
  return new Promise((resolve) => {
    const p = spawn(process.execPath, ['--input-type=module', '-e', code], {
      cwd: ROOT, env: { ...process.env, TZ: tz }, stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = ''; let err = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { err += d; });
    p.on('close', () => {
      try { resolve(JSON.parse(out.trim().split('\n').pop())); } catch { resolve({ __err: err.slice(-300) }); }
    });
  });
}

(async () => {
  console.log('全站时间显示 · 本地时区 回归');

  // ---------- 【运行时】----------
  const cn = await runIn('Asia/Shanghai');
  if (cn.__err) { check('子进程（TZ=Asia/Shanghai）', false, cn.__err); }
  else {
    check('① +8：UTC 03:32 → 本地 11:32', cn.dt === '2026-10-11 11:32', `实得 "${cn.dt}"`);
    check('① fmtDate 同样按本地时区', cn.d === '2026-10-11', `实得 "${cn.d}"`);
    check('③ 跨年时间 → YYYY-MM-DD', cn.msgOld === '2020-01-01', `实得 "${cn.msgOld}"`);
    check('③ 空值 → 空串', cn.empty === '', `实得 "${cn.empty}"`);
    check('③ 非法值 → 空串', cn.bad === '', `实得 "${cn.bad}"`);
    check('③ null → 空串', cn.nullish === '', `实得 "${cn.nullish}"`);
  }

  const utc = await runIn('UTC');
  if (utc.__err) { check('子进程（TZ=UTC）', false, utc.__err); }
  else {
    check('② UTC 环境下 → 03:32（跟随环境，非硬编码 +8）', utc.dt === '2026-10-11 03:32', `实得 "${utc.dt}"`);
  }

  // ---------- 【静态契约】----------
  const fmtSrc = fs.readFileSync(path.join(ROOT, 'shared/utils/format.js'), 'utf8');
  check('④ format.js 不再用 UTC 原样截断', !/slice\(0,\s*16\)\.replace/.test(fmtSrc));
  check('④ format.js 不再用 UTC「当天」判断', !/toISOString\(\)\.slice\(0,\s*10\)/.test(fmtSrc));

  const aiTest = fs.readFileSync(path.join(ROOT, 'server/ai-test.cjs'), 'utf8');
  const orch = fs.readFileSync(path.join(ROOT, 'server/build-orchestrator.cjs'), 'utf8');
  check('⑤ ai-test 日志用本地时间戳', !/toISOString\(\)\.slice\(11/.test(aiTest));
  check('⑤ build-orchestrator 日志用本地时间戳', !/toISOString\(\)\.slice\(11/.test(orch));

  const svc = fs.readFileSync(path.join(__dirname, '../../../.tools/deploy-ubuntu/jai-work-server.service'), 'utf8');
  check('⑥ 部署模板已设 TZ=Asia/Shanghai', /Environment=TZ=Asia\/Shanghai/.test(svc));

  console.log(`\n结果：${pass}/${pass + fail} 通过${fail ? `，${fail} 失败` : ''}`);
  process.exit(fail ? 1 : 0);
})();
