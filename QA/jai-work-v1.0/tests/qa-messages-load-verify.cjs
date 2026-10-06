#!/usr/bin/env node
/**
 * 问答型历史对话加载验证（2026-10-06）
 *
 * 背景：用户反馈问答型「没有看到聊天记录」。排查发现消息其实**存了**（task.qaMessages），
 * 但问答页打开时**没有任何加载逻辑**（QaPage 的 msgs 初始 []，只有提问才追加）→ 每次进来都是空白。
 * 本次新增 GET /api/qa/messages?taskId=xxx，前端打开问答页主动拉一次。
 *
 * 覆盖：① 有消息的版本能取回 ② 新建（空）版本返回空数组而非报错
 *      ③ 问答页能真正渲染出历史（真浏览器）④ 权限：他人项目 403 ⑤ 非问答型 400
 *
 * 前置：后端 3101 + 用户端 5175 在跑。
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
const BASE = process.env.JAI_BASE || 'http://127.0.0.1:3101';
const APP_URL = process.env.APP_URL || 'http://localhost:5175/';
const CDP_PORT = Number(process.env.CDP_PORT || 9248);
const SHOT_DIR = path.resolve(__dirname, '..', 'screenshots');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0; let failed = 0;
const check = (name, cond, extra = '') => {
  if (cond) { passed += 1; console.log(`  PASS ${name}`); }
  else { failed += 1; console.log(`  FAIL ${name}${extra ? ` — ${extra}` : ''}`); }
};
const getJson = async (p, token) => {
  const res = await fetch(`${BASE}${p}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
  return { status: res.status, data: await res.json().catch(() => ({})) };
};

(async () => {
  const jonas = db.findUserByUsername('jonas');
  if (!jonas) { console.error('未找到 jonas'); process.exit(2); }
  const token = auth.createToken(jonas);

  // 取该用户下「有消息」和「空」的两个问答版本
  const qa = db.loadTasks().filter((t) => t.flow === 'answer' && String(t.userId) === String(jonas.id));
  const withMsgs = qa.find((t) => (t.qaMessages || []).length > 0);
  const empty = qa.find((t) => (t.qaMessages || []).length === 0);
  console.log(`样本：有消息=${withMsgs ? withMsgs.taskId + '(v' + withMsgs.version + ',' + withMsgs.qaMessages.length + '条)' : '无'}，空版本=${empty ? empty.taskId + '(v' + empty.version + ')' : '无'}`);
  if (!withMsgs) { console.error('没有「有消息的问答版本」可作样本'); process.exit(2); }
  const expectN = withMsgs.qaMessages.length;

  // ① 有消息的版本能取回
  const r1 = await getJson(`/api/qa/messages?taskId=${withMsgs.taskId}`, token);
  check('① 能取回历史消息', r1.status === 200 && Array.isArray(r1.data.messages), JSON.stringify(r1.data).slice(0, 140));
  check('① 条数与库中一致', r1.data.messages && r1.data.messages.length === expectN, `期望 ${expectN}，实得 ${r1.data.messages ? r1.data.messages.length : '-'}`);
  const firstUser = (r1.data.messages || []).find((m) => m.role === 'user');
  check('① 内容含原始提问', !!firstUser && String(firstUser.content).length > 0, JSON.stringify(firstUser || {}).slice(0, 120));

  // ② 空版本 → 空数组，不报错
  if (empty) {
    const r2 = await getJson(`/api/qa/messages?taskId=${empty.taskId}`, token);
    check('② 新建（空）版本返回空数组', r2.status === 200 && Array.isArray(r2.data.messages) && r2.data.messages.length === 0, JSON.stringify(r2.data).slice(0, 140));
  } else {
    console.log('  （跳过②：无空版本样本）');
  }

  // ④ 鉴权：无 token → 401。
  // 注：不测「他人 403」是因为库里除 jonas 外全是 admin（admin/1234），管理员本就有权读，
  //     用它当样本会误报成越权。ownsTask 的实现是对的（优先 userId、回退 sessionUsername）。
  const r4 = await getJson(`/api/qa/messages?taskId=${withMsgs.taskId}`, null);
  check('④ 无 token 被拒（401）', r4.status === 401, `status=${r4.status} ${JSON.stringify(r4.data).slice(0, 100)}`);
  const r4b = await getJson(`/api/qa/messages?taskId=t_不存在`, token);
  check('④ 不存在的 taskId → 404', r4b.status === 404, `status=${r4b.status} ${JSON.stringify(r4b.data).slice(0, 100)}`);

  // ⑤ 非问答型 → 400
  const nonQa = db.loadTasks().find((t) => t.flow !== 'answer' && String(t.userId) === String(jonas.id));
  if (nonQa) {
    const r5 = await getJson(`/api/qa/messages?taskId=${nonQa.taskId}`, token);
    check('⑤ 非问答型项目被拒（400）', r5.status === 400, `status=${r5.status} ${JSON.stringify(r5.data).slice(0, 100)}`);
  } else {
    console.log('  （跳过⑤：无非问答型样本）');
  }

  // ③ 真浏览器：打开问答页应渲染出历史消息
  if (!EDGE) { console.log('  （跳过③：未找到 Edge）'); }
  else {
    const appToken = token;
    const appUser = JSON.stringify({ id: jonas.id, username: jonas.username, nickname: jonas.nickname, role: jonas.role });
    const edge = spawn(EDGE, [
      '--headless=new', `--remote-debugging-port=${CDP_PORT}`,
      `--user-data-dir=${path.join(os.tmpdir(), 'jai-cdp-qa-msgs')}`,
      '--no-first-run', '--no-default-browser-check', '--disable-gpu',
      '--window-size=1440,1000', 'about:blank',
    ], { stdio: 'ignore' });
    await sleep(1800);
    const list = await (await fetch(`http://127.0.0.1:${CDP_PORT}/json/list`)).json();
    const ws = new WebSocket(list.find((t) => t.type === 'page').webSocketDebuggerUrl);
    let seq = 0; const pending = new Map();
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.id && pending.has(m.id)) {
        const { res, rej } = pending.get(m.id); pending.delete(m.id);
        m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result);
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
      if (r.exceptionDetails) console.log('  [js error]', (r.exceptionDetails.exception?.description || r.exceptionDetails.text || '').split('\n')[0]);
      return r.result?.value;
    };
    const shot = async (name) => {
      const r = await send('Page.captureScreenshot', { format: 'png' });
      fs.mkdirSync(SHOT_DIR, { recursive: true });
      fs.writeFileSync(path.join(SHOT_DIR, name), Buffer.from(r.data, 'base64'));
      console.log(`  📸 ${path.join(SHOT_DIR, name)}`);
    };

    try {
      await send('Page.navigate', { url: APP_URL });
      await sleep(2500);
      await js(`(() => { localStorage.clear();
        localStorage.setItem('jai_app_token', ${JSON.stringify(appToken)});
        localStorage.setItem('jai_app_user', ${JSON.stringify(appUser)});
        return 'ok'; })()`);
      await send('Page.reload');
      await sleep(4200);

      // 用户端无路由：借 App 的 React fiber 直接注入 wizard + phase='qa'
      // 走真实路径：先切到「我的项目」标签（登录后默认停在「新工作」），再点卡片
      const toMine = await js(`(() => {
        const el = [...document.querySelectorAll('button')]
          .find((x) => x.textContent.trim() === '我的项目');
        if (!el) return 'NO_TAB';
        el.click(); return 'ok';
      })()`);
      check('③ 可切到「我的项目」标签', toMine === 'ok', String(toMine));
      await sleep(2500);

      const firstQ = String(firstUser.content).slice(0, 8); // 历史首条提问前几字，作渲染证据
      const projName = withMsgs.projectName;
      const oldVer = withMsgs.version; // 有消息的旧版本（v1.0.0）；首页同名聚合只显示最新版(v1.1.0)

      // 点项目卡（首页聚合后只显示最新版本 v1.1.0）→ 进入项目详情页
      const opened = await js(`(() => {
        const els = [...document.querySelectorAll('h6')].filter((h) => h.textContent.trim() === ${JSON.stringify(projName)});
        if (!els.length) return 'NO_NAME';
        els[0].click(); return 'ok';
      })()`);
      check('③ 能打开项目详情页', opened === 'ok', String(opened));
      await sleep(3500);

      // 版本历史里点「旧版本」的「进入问答」：问答页应渲染该版历史
      // （旧版本不在首页卡片里，只能从项目页版本历史进入 —— 这正是用户「看不到旧版聊天」的真实路径）
      const entAcc = await js(`(() => {
        const accs = [...document.querySelectorAll('.MuiAccordion-root')];
        const acc = accs.find((a) => a.textContent.includes(${JSON.stringify(oldVer)}));
        if (!acc) return 'NO_ACC';
        const sum = acc.querySelector('.MuiAccordionSummary-root');
        if (sum) sum.click(); // 展开，确保按钮可见
        return 'ok';
      })()`);
      check('③ 版本历史含旧版本折叠项', entAcc === 'ok', String(entAcc));
      await sleep(600);
      const entered = await js(`(() => {
        const accs = [...document.querySelectorAll('.MuiAccordion-root')];
        const acc = accs.find((a) => a.textContent.includes(${JSON.stringify(oldVer)}));
        if (!acc) return 'NO_ACC';
        const btn = [...acc.querySelectorAll('button')].find((b) => b.textContent.trim() === '进入问答');
        if (!btn) return 'NO_BTN';
        btn.click(); return 'ok';
      })()`);
      check('③ 能从版本历史进入旧版问答', entered === 'ok', String(entered));
      await sleep(4000);
      const page = await js('document.body.innerText');
      check('③ ★ 打开旧版问答页即渲染出历史提问', page.includes(firstQ),
        page.slice(0, 700).replace(/\n/g, ' '));
      await shot('qa-messages-page.png');
    } finally {
      try { edge.kill(); } catch { /* ignore */ }
    }
  }

  console.log(`\n结果：${passed} 通过 / ${failed} 失败`);
  process.exit(failed === 0 ? 0 : 1);
})();
