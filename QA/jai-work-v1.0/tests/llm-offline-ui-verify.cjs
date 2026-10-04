#!/usr/bin/env node
/**
 * 前端验证：步骤 3 / 步骤 4 模型断线时就地报错 + 重试，且**不展示任何兜底内容**。
 *
 * 覆盖用户要求的两个实际场景：
 *   A. 步骤 2 正常、进入步骤 3（确认需求摘要）时断开
 *   B. 步骤 3 正常、进入步骤 4（查看需求书并确认）时突然断开
 *
 * 手法：Edge headless + CDP。用户端无 URL 路由，用 React fiber 注入
 *       (phase, answerJson, summaryView/summaryError, prdData.aiError) 铺出「刚断线」的现场，
 *       断言：① 就地出现明确错误提示 ② 有「重新连接」按钮 ③ 不出现任何兜底内容
 *             ④ 点重试后能真正恢复（这一步会打真实后端，需要 3101 在跑且样本用户 Key 有效）。
 *
 * ⚠️ App.jsx 增删 useState 会整体后移 hooks 索引，需重新探测并同步本文件的 H。
 * 前置：用户端 dev server(5175) + 后端(3101) 在跑。
 */
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '../../../jai-work-v1.0');
const db = require(path.join(ROOT, 'server/db.cjs'));
const auth = require(path.join(ROOT, 'server/auth.cjs'));

const EDGE = [
  process.env.EDGE_PATH,
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
].filter(Boolean).find((p) => fs.existsSync(p));
const APP_URL = process.env.APP_URL || 'http://localhost:5175/';
const CDP_PORT = Number(process.env.CDP_PORT || 9235);
const SHOT_DIR = path.resolve(__dirname, '..', 'screenshots');

// App 的 hooks 实测索引：2=phase 5=sessionId 6=answerJson 7=summaryView 8=summaryError 10=prdData
const H = { phase: 2, sessionId: 5, answerJson: 6, summaryView: 7, summaryError: 8, prdData: 10 };

const T_OFFLINE = 'AI 连接已中断';
const T_RECONNECT = '重新连接 AI';
const T_SUM = '我理解的需求是这样，看看对不对';   // 步骤 3 正常态标题
const T_SUM_FALLBACK = '这个项目';               // 步骤 3 固定格式兜底的首节标题
const T_SUM_NEXT = '没问题，生成需求书';          // 步骤 3 正常态的「下一步」
const T_PRD = '需求书：';                        // 步骤 4 正常态标题
const T_PRD_CONFIRM = '确认，开始开发';           // 步骤 4 正常态的确认按钮
const STALE_PRD_BODY = '规则版骨架内容-不应展示';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0; let failed = 0;
const check = (name, cond, extra = '') => {
  if (cond) { passed += 1; console.log(`  PASS ${name}`); }
  else { failed += 1; console.log(`  FAIL ${name}${extra ? ` — ${extra}` : ''}`); }
};

(async () => {
  if (!EDGE) { console.error('未找到 Edge，可设 EDGE_PATH 环境变量'); process.exit(2); }
  const jonas = db.findUserByUsername('jonas') || db.findUserByUsername('Jonas');
  if (!jonas) { console.error('未找到测试用户 jonas'); process.exit(2); }
  const appToken = auth.createToken(jonas);
  const appUser = JSON.stringify(db.publicUser(jonas));

  // 样本：归属 jonas 且已收敛的会话（步骤 3 重试要用真实 answerJson）
  let sample = null;
  for (const r of db.db.prepare('SELECT id FROM sessions ORDER BY rowid DESC LIMIT 50').all()) {
    const s = db.loadSession(r.id);
    if (s && s.answerJson && s.meta && (s.meta.userId === jonas.id || s.meta.username === jonas.username)) { sample = s; break; }
  }
  if (!sample) { console.error('找不到可用样本会话'); process.exit(2); }
  console.log(`样本会话：${sample.id}`);

  const edge = spawn(EDGE, [
    '--headless=new', `--remote-debugging-port=${CDP_PORT}`,
    `--user-data-dir=${path.join(os.tmpdir(), 'jai-cdp-llm-offline')}`,
    '--no-first-run', '--no-default-browser-check', '--disable-gpu',
    '--window-size=1440,1000', 'about:blank',
  ], { stdio: 'ignore' });
  await sleep(1800);

  const list = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json();
  const ws = new WebSocket(list.find((t) => t.type === 'page').webSocketDebuggerUrl);
  let seq = 0; const pending = new Map(); const sink = [];
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) {
      const { res, rej } = pending.get(m.id); pending.delete(m.id);
      m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result);
      return;
    }
    if (m.method === 'Runtime.exceptionThrown') {
      const d = m.params.exceptionDetails;
      sink.push((d.exception?.description || d.text || '').split('\n')[0]);
    }
  };
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  const send = (method, params = {}) => new Promise((res, rej) => {
    const id = ++seq; pending.set(id, { res, rej });
    ws.send(JSON.stringify({ id, method, params }));
  });
  await send('Runtime.enable'); await send('Page.enable');
  const js = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) console.log('  [js error]', (r.exceptionDetails.exception?.description || r.exceptionDetails.text || '').split('\n').slice(0, 3).join(' | '));
    return r.result?.value;
  };
  const txt = () => js('document.body.innerText');
  const shot = async (name) => {
    const r = await send('Page.captureScreenshot', { format: 'png' });
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    fs.writeFileSync(path.join(SHOT_DIR, name), Buffer.from(r.data, 'base64'));
    console.log(`  📸 ${path.join(SHOT_DIR, name)}`);
  };
  const waitFor = async (expr, timeout = 45000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < timeout) {
      if (await js(expr)) return true;
      await sleep(1000);
    }
    return false;
  };
  const clickReconnect = () => js(`(() => {
    const b = [...document.querySelectorAll('button')].find((x) => x.textContent.includes('重新连接'));
    if (!b) return 'NO_BTN';
    b.click(); return 'ok';
  })()`);

  const finish = (code) => {
    try { edge.kill(); } catch { /* ignore */ }
    console.log(`\n结果：${passed} 通过 / ${failed} 失败`);
    process.exit(code);
  };

  try {
    await send('Page.navigate', { url: APP_URL });
    await sleep(2500);
    await js(`(() => { localStorage.clear();
      localStorage.setItem('jai_app_token', ${JSON.stringify(appToken)});
      localStorage.setItem('jai_app_user', ${JSON.stringify(appUser)});
      return 'ok'; })()`);
    await send('Page.reload');
    await sleep(4000);

    await js(`(() => {
      window.__jaiAppHooks = () => {
        const root = document.getElementById('root');
        const el = root && root.firstElementChild;
        const fk = el && Object.keys(el).find((k) => k.startsWith('__reactFiber$'));
        let f = fk ? el[fk] : null;
        while (f && !(f.type && f.type.name === 'App')) f = f.return;
        if (!f) return null;
        const hooks = []; let h = f.memoizedState;
        while (h) { hooks.push(h); h = h.next; }
        return hooks;
      };
      return 'ok';
    })()`);
    check('已登录并装好 fiber 探针', (await txt()).includes('今天想做点什么'));

    // ================= A. 步骤 2 正常，进入步骤 3 时断开 =================
    console.log('\n— A. 步骤 2 正常 → 进入步骤 3 时断开 —');
    const injA = await js(`(() => {
      const hs = window.__jaiAppHooks(); if (!hs) return 'NO_HOOKS';
      const ph = hs[${H.phase}], se = hs[${H.summaryError}];
      if (ph.memoizedState !== 'wizard') return 'PHASE_DRIFT:' + ph.memoizedState;
      if (se.memoizedState !== null) return 'SUMMARYERR_DRIFT';
      hs[${H.sessionId}].queue.dispatch(${JSON.stringify(sample.id)});
      hs[${H.answerJson}].queue.dispatch(${JSON.stringify(sample.answerJson)});
      hs[${H.summaryView}].queue.dispatch(null);   // AI 摘要没生成出来
      se.queue.dispatch(${JSON.stringify({ code: 'LLM_UNAVAILABLE', message: '模拟：模型连接中断' })});
      ph.queue.dispatch('summary');
      return 'ok';
    })()`);
    check('已铺场景：步骤 3 + 摘要生成失败', injA === 'ok', String(injA));
    await sleep(1200);

    let t = await txt();
    check('A1 就地显示明确错误提示', t.includes(T_OFFLINE), t.slice(0, 120).replace(/\n/g, ' '));
    check('A2 提供「重新连接」按钮', t.includes(T_RECONNECT));
    check('A3 不展示固定格式兜底摘要', !t.includes(T_SUM_FALLBACK));
    check('A4 不展示摘要页正常内容', !t.includes(T_SUM));
    check('A5 不提供「下一步」（不能带着错误内容往下走）', !t.includes(T_SUM_NEXT));
    await shot('llm-offline-1-summary.png');

    // 点重试 → 真实后端重新生成摘要 → 应恢复
    const retriedA = await clickReconnect();
    check('A6 「重新连接」可点击', retriedA === 'ok', String(retriedA));
    const recoveredA = await waitFor(`document.body.innerText.includes(${JSON.stringify(T_SUM)})`, 45000);
    t = await txt();
    check('A7 重试成功后恢复为正常摘要页', recoveredA === true, t.slice(0, 120).replace(/\n/g, ' '));
    check('A8 恢复后错误提示消失', !t.includes(T_OFFLINE));
    check('A9 恢复后出现「下一步」', t.includes(T_SUM_NEXT));
    await shot('llm-offline-2-summary-recovered.png');

    // ================= B. 步骤 3 正常，进入步骤 4 时断开 =================
    console.log('\n— B. 步骤 3 正常 → 进入步骤 4 时突然断开 —');
    sink.length = 0;
    const injB = await js(`(() => {
      const hs = window.__jaiAppHooks(); if (!hs) return 'NO_HOOKS';
      const ph = hs[${H.phase}], pd = hs[${H.prdData}];
      if (ph.memoizedState !== 'summary') return 'PHASE_DRIFT:' + ph.memoizedState;
      pd.queue.dispatch(${JSON.stringify({
        ok: true,
        step: 'PRD_READY',
        prd: { schemaVersion: '0.1', project: { name: 'verify-offline', type: 'site', complexity: 'L1', estMinutes: 5 } },
        userFacingText: STALE_PRD_BODY,   // 规则版骨架（兜底）——绝不该被展示
        aiError: { code: 'LLM_UNAVAILABLE', message: '模拟：模型连接中断' },
      })});
      ph.queue.dispatch('prd');
      return 'ok';
    })()`);
    check('已铺场景：步骤 4 + 需求书 AI 重写失败', injB === 'ok', String(injB));
    await sleep(1200);

    t = await txt();
    check('B1 就地显示明确错误提示', t.includes(T_OFFLINE), t.slice(0, 120).replace(/\n/g, ' '));
    check('B2 提供「重新连接」按钮', t.includes(T_RECONNECT));
    check('B3 不展示规则版骨架（兜底内容）', !t.includes(STALE_PRD_BODY));
    check('B4 不展示需求书正文标题', !t.includes(T_PRD));
    check('B5 不提供「确认，开始开发」（不能确认未生成的内容）', !t.includes(T_PRD_CONFIRM));
    await shot('llm-offline-3-prd.png');

    const retriedB = await clickReconnect();
    check('B6 「重新连接」可点击', retriedB === 'ok', String(retriedB));
    const recoveredB = await waitFor(`document.body.innerText.includes(${JSON.stringify(T_PRD)})`, 60000);
    t = await txt();
    check('B7 重试成功后恢复为正常需求书页', recoveredB === true, t.slice(0, 140).replace(/\n/g, ' '));
    check('B8 恢复后错误提示消失', !t.includes(T_OFFLINE));
    check('B9 恢复后出现「确认，开始开发」', t.includes(T_PRD_CONFIRM));
    check('B10 全程无未捕获运行时异常', sink.length === 0, sink.join(' | '));
    await shot('llm-offline-4-prd-recovered.png');

    finish(failed === 0 ? 0 : 1);
  } catch (e) {
    console.error('脚本异常:', e);
    finish(1);
  }
})();
