#!/usr/bin/env node
/**
 * 预览截图：「我的工单」**条目较多时三栏布局**的呈现（Edge + CDP，零依赖）。
 *
 * 2026-10-04 起列表改版：状态不再是分组折叠头，而是**左侧竖排 3 个状态按钮**
 * （待处理 / 已回复 / 已关闭，各带数量），本脚本据此截图验证「切状态 → 列表只剩该状态」。
 *
 * 做法：临时给 jonas 播种一批工单（待处理 8 / 已回复 6 / 关闭 10，并给「已回复」补管理员评论），
 * 用 CDP 注入登录态打开用户端 → 点顶栏「我的工单」→ 切到「已回复」→ 截图 → **快照还原**（不动任何真实数据）。
 *
 * 前置：用户端 5175 + 后端 3101 在跑。产物：tests/artifacts/tickets-status-tabs.png
 */
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '../../../jai-work-v1.0');
const db = require(path.join(ROOT, 'server/db.cjs'));
const auth = require(path.join(ROOT, 'server/auth.cjs'));
const snap = require('./helpers/db-snapshot.cjs');

const EDGE = [
  process.env.EDGE_PATH,
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
].filter(Boolean).find((p) => fs.existsSync(p));
const APP_URL = process.env.APP_URL || 'http://localhost:5175/';
const PORT = Number(process.env.CDP_PORT || 9227);
const ARTIFACTS = path.join(__dirname, 'artifacts');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const TYPES = ['bug', 'workflow', 'suggestion', 'other'];
const TEXT = {
  bug: ['首页按钮点了没反应', '导出报表时报错 500', '上传附件后页面白屏'],
  workflow: ['需要一个客户回访记录工作流', '想要自动生成周报的工作流', '做一个合同审批流程'],
  suggestion: ['希望能批量导出数据', '建议增加暗色模式', '搜索框支持模糊匹配会更好'],
  other: ['想了解私有化部署的硬件要求', '能不能对接我们现有的 OA', '咨询一下授权方式'],
};

(async () => {
  if (!EDGE) { console.error('未找到 Edge'); process.exit(1); }
  const u = db.findUserByUsername('jonas');
  if (!u) { console.error('缺少 jonas 账号，无法预览'); process.exit(1); }
  const admin = db.findUserByUsername('admin') || { id: 'u_admin', nickname: 'JAI-boss' };

  // ---- 播种（快照必须在写库之前）----
  const ticketSnap = snap.snapshot(db.db, 'tickets');
  const commentSnap = snap.snapshot(db.db, 'ticket_comments');
  const now = Date.now();
  const rows = [];
  const comments = [];
  const push = (i, status) => {
    const type = TYPES[i % TYPES.length];
    const text = TEXT[type][i % 3];
    const ts = new Date(now - i * 5400_000).toISOString();
    const id = `t_preview_${i}`;
    rows.push({
      id, user_id: u.id, type, title: text.slice(0, 30), content: text,
      status, attachments: [], created_at: ts, updated_at: ts,
    });
    if (status === 'replied') {
      comments.push({
        id: `tc_preview_${i}`, ticket_id: id, author_id: admin.id, author_role: 'admin',
        author_name: admin.nickname || admin.username || 'JAI-boss', content: '已收到，我们看下，稍后回复你。', created_at: ts,
      });
    }
    return id;
  };
  for (let i = 1; i <= 8; i += 1) push(i, 'pending');
  for (let i = 20; i < 26; i += 1) push(i, 'replied');
  for (let i = 40; i < 50; i += 1) push(i, 'closed');
  rows.forEach((r) => db.saveTicket(r));
  comments.forEach((c) => db.saveTicketComment(c));

  const cleanup = () => {
    snap.restore(db.db, 'tickets', ticketSnap);
    snap.restore(db.db, 'ticket_comments', commentSnap);
  };

  // ---- 启动 Edge + CDP ----
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jai-tk-shot-'));
  const edge = spawn(EDGE, [
    '--headless=new', `--remote-debugging-port=${PORT}`, `--user-data-dir=${userDataDir}`,
    '--no-first-run', '--no-default-browser-check', '--window-size=1440,900', 'about:blank',
  ], { stdio: 'ignore' });

  try {
    let target = null;
    for (let i = 0; i < 40 && !target; i += 1) {
      await sleep(300);
      try {
        const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
        target = list.find((t) => t.type === 'page');
      } catch { /* 还没起来 */ }
    }
    if (!target) throw new Error('CDP 端点不可达');

    const ws = new WebSocket(target.webSocketDebuggerUrl);
    let seq = 0;
    const pending = new Map();
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.id && pending.has(m.id)) {
        const { res, rej } = pending.get(m.id);
        pending.delete(m.id);
        m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result);
      }
    };
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
    const send = (method, params = {}) => new Promise((res, rej) => {
      const id = ++seq; pending.set(id, { res, rej });
      ws.send(JSON.stringify({ id, method, params }));
    });
    const js = async (expression) => (await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result?.value;

    await send('Runtime.enable');
    await send('Page.enable');
    await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });

    // ---- 注入登录态 ----
    await send('Page.navigate', { url: APP_URL });
    await sleep(2500);
    const token = auth.createToken(u);
    await js(`(() => {
      localStorage.setItem('jai_app_token', ${JSON.stringify(token)});
      localStorage.setItem('jai_app_user', ${JSON.stringify(JSON.stringify(db.publicUser(u)))});
      return 'ok';
    })()`);
    await send('Page.reload');
    await sleep(3500);

    // ---- 打开「我的工单」----
    const clicked = await js(`(() => {
      const b = document.querySelector('[data-jai-my-tickets]');
      if (!b) return 'NO_BTN';
      b.click(); return 'ok';
    })()`);
    console.log('点击「我的工单」：', clicked);
    await sleep(2000);

    // 切到「已回复」状态按钮：验证左侧状态列生效（列表应只剩已回复工单）
    const switched = await js(`(() => {
      const el = document.querySelector('[data-jai-tk-status="replied"]');
      if (!el) return 'NO_STATUS_BTN';
      el.click(); return 'ok';
    })()`);
    console.log('切到「已回复」状态：', switched);
    await sleep(800);

    const info = await js(`(() => {
      const txt = document.body.innerText;
      const tabs = ['待处理', '已回复', '关闭'].filter((g) => txt.includes(g));
      const shown = document.querySelectorAll('[data-jai-tk-row]').length;
      return { tabs, shown, len: txt.length };
    })()`);
    console.log('状态按钮 + 当前列表条数：', JSON.stringify(info));

    fs.mkdirSync(ARTIFACTS, { recursive: true });
    const shot = await send('Page.captureScreenshot', { format: 'png' });
    const out = path.join(ARTIFACTS, 'tickets-status-tabs.png');
    fs.writeFileSync(out, Buffer.from(shot.data, 'base64'));
    console.log('截图已保存：', out);

    try { edge.kill(); } catch { /* ignore */ }
    cleanup();
    console.log('🧹 已还原 tickets / ticket_comments');
    process.exit(0);
  } catch (e) {
    console.error('❌', e.message);
    try { edge.kill(); } catch { /* ignore */ }
    cleanup();
    console.log('🧹 已还原数据');
    process.exit(1);
  }
})();
