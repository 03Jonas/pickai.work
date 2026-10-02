#!/usr/bin/env node
/**
 * 一次性 UI 回归验证：「我的项目」可进入 → 项目详情页 → 继续迭代跑通。
 * 覆盖用户诉求：
 *   1) 项目卡片可点击进入（原来 cursor:default，点不动）
 *   2) 卡片/详情页显示创建时填的描述，超长截断显示省略号
 *   3) 详情页可继续迭代：同名同类型再走一轮需求对话（打包版本号 +0.1）
 *   4) 详情页「项目文件」只给下载按钮，不暴露本地路径
 * 手法：Edge headless + CDP（零依赖），直接注入登录 token 跳过验证码登录。
 * 前置：用户端 dev server 在跑（http://localhost:5175/）、后端 3101 在跑。
 * 收尾：还原测试用的描述、删除本次新建的会话，不污染数据。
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
const API = 'http://localhost:3101/api';
const CDP_PORT = Number(process.env.CDP_PORT || 9227);
const TASK = 't_muoby06tq7uj';
const SHOT_DIR = path.resolve(__dirname, '..', 'screenshots');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0; let failed = 0;
const check = (name, cond, extra = '') => {
  if (cond) { passed += 1; console.log(`  PASS ${name}`); }
  else { failed += 1; console.log(`  FAIL ${name}${extra ? ` — ${extra}` : ''}`); }
};

const LONG_DESC = '这是一个用来验证描述限长与省略号展示的临时描述：JaiOS 面向个人与小团队，把零散的想法、待办和资料集中到一处，随时能查、能改、能分享，让每天要做的事情一眼看得清、一步做得到，不需要额外学习成本。';
const sessionIds = () => new Set(db.db.prepare('SELECT id FROM sessions').all().map((r) => r.id));

(async () => {
  if (!EDGE) { console.error('未找到 Edge，可设 EDGE_PATH 环境变量'); process.exit(2); }
  const jonas = db.findUserByUsername('Jonas');
  if (!jonas) { console.error('未找到测试用户 Jonas'); process.exit(2); }
  const token = auth.createToken(jonas);
  const userJson = JSON.stringify(db.publicUser(jonas));

  const post = async (p, body) => {
    const res = await fetch(API + p, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { status: res.status, data: await res.json().catch(() => ({})) };
  };
  const getTasks = async () => {
    const res = await fetch(API + '/my/tasks', { headers: { Authorization: 'Bearer ' + token } });
    return (await res.json()).tasks || [];
  };

  const beforeSessions = sessionIds();
  const before = (await getTasks()).find((r) => r.taskId === TASK) || {};
  const originalDesc = before.description || '';
  console.log(`原始描述 = ${JSON.stringify(originalDesc)}；点击前会话数 = ${beforeSessions.size}`);
  await post(`/my/tasks/${TASK}/description`, { description: LONG_DESC });
  console.log(`已写入 ${LONG_DESC.length} 字测试描述（结束时还原）`);

  const edge = spawn(EDGE, [
    '--headless=new', `--remote-debugging-port=${CDP_PORT}`,
    `--user-data-dir=${path.join(os.tmpdir(), 'jai-cdp-project')}`,
    '--no-first-run', '--no-default-browser-check', '--disable-gpu',
    '--window-size=1440,960', 'about:blank',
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
  const js = async (expression) => (await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result?.value;
  const shot = async (name) => {
    const r = await send('Page.captureScreenshot', { format: 'png' });
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    const fp = path.join(SHOT_DIR, name);
    fs.writeFileSync(fp, Buffer.from(r.data, 'base64'));
    console.log(`  📸 ${fp}`);
  };

  const cleanup = async (code) => {
    try {
      await post(`/my/tasks/${TASK}/description`, { description: originalDesc });
      console.log('\n已还原原始描述');
    } catch { /* ignore */ }
    let removed = 0;
    for (const id of sessionIds()) {
      if (beforeSessions.has(id)) continue;
      const s = db.loadSession(id);
      if (s && s.meta && s.meta.username === 'Jonas') {
        db.db.prepare('DELETE FROM sessions WHERE id = ?').run(id);
        removed += 1;
      }
    }
    console.log(`已清理本次新建会话 ${removed} 条`);
    try { edge.kill(); } catch { /* ignore */ }
    console.log(`\n结果：${passed} 通过 / ${failed} 失败`);
    process.exit(code);
  };

  try {
    // ---- 1. 我的项目首页 ----
    console.log('\n— 1. 我的项目首页 —');
    await send('Page.navigate', { url: APP_URL });
    await sleep(2500);
    await js(`(() => { localStorage.clear();
      localStorage.setItem('jai_app_token', ${JSON.stringify(token)});
      localStorage.setItem('jai_app_user', ${JSON.stringify(userJson)});
      return 'ok'; })()`);
    await send('Page.reload');
    await sleep(4000);

    check('首页标题「我的项目」渲染', (await js(`document.body.innerText.includes('我的项目')`)) === true);

    const cardInfo = await js(`(() => {
      const card = [...document.querySelectorAll('div')].find((el) => el.textContent.includes('JaiOS') && el.textContent.includes('点击进入'));
      if (!card) return { found: false };
      const descEl = [...card.querySelectorAll('p')].find((e) => e.textContent.includes('这是一个用来验证'));
      return {
        found: true,
        hasHint: card.textContent.includes('点击进入'),
        descText: descEl ? descEl.textContent : null,
        descClamped: descEl ? descEl.scrollHeight > descEl.clientHeight + 1 : null,
        descScrollH: descEl ? descEl.scrollHeight : null,
        descClientH: descEl ? descEl.clientHeight : null,
      };
    })()`);
    check('项目卡片存在且带「点击进入」提示', cardInfo.found === true && cardInfo.hasHint === true);
    check('卡片显示创建时填写的描述', !!cardInfo.descText && cardInfo.descText.length === LONG_DESC.length, `len=${cardInfo.descText ? cardInfo.descText.length : 0}/${LONG_DESC.length}`);
    check('描述超长被截断显示省略号', cardInfo.descClamped === true, `scrollH=${cardInfo.descScrollH} clientH=${cardInfo.descClientH}`);
    await shot('proj-1-home-cards.png');

    // ---- 2. 点击卡片 → 项目详情页 ----
    console.log('\n— 2. 点击项目卡片进入详情 —');
    sink.length = 0;
    const clicked = await js(`(() => {
      const cap = [...document.querySelectorAll('*')].find((el) => el.children.length === 0 && el.textContent.trim() === '点击进入 · 可继续迭代');
      if (!cap) return 'NO_CAPTION';
      cap.parentElement.click(); return 'ok';
    })()`);
    check('卡片可点击', clicked === 'ok', String(clicked));
    await sleep(1500);

    const detail = await js(`(() => {
      const txt = document.body.innerText;
      return {
        onDetail: txt.includes('返回我的项目') && txt.includes('继续迭代'),
        hasDescTitle: txt.includes('项目描述'),
        hasFiles: txt.includes('项目文件'),
        hasDownload: txt.includes('下载项目文件'),
        showsPath: /[A-Za-z]:\\\\|AppData|jai-gen/.test(txt),
      };
    })()`);
    check('进入项目详情页（含「返回我的项目」「继续迭代」）', detail.onDetail === true, JSON.stringify(detail));
    check('详情页展示「项目描述」', detail.hasDescTitle === true);
    check('详情页展示「项目文件」+ 下载按钮', detail.hasFiles === true && detail.hasDownload === true);
    check('详情页不暴露本地路径', detail.showsPath === false);
    await shot('proj-2-detail.png');

    // ---- 3. 描述编辑（存量项目补录）----
    console.log('\n— 3. 描述编辑 —');
    const editOpened = await js(`(() => {
      const btn = [...document.querySelectorAll('button')].find((b) => b.getAttribute('aria-label') === '编辑描述' || b.title === '编辑描述');
      if (!btn) return 'NO_BTN';
      btn.click(); return 'ok';
    })()`);
    check('描述「编辑」按钮可点开', editOpened === 'ok', String(editOpened));
    await sleep(800);
    const editor = await js(`(() => {
      const ta = document.querySelector('textarea');
      return {
        hasTextarea: !!ta,
        hasCounter: /100/.test(document.body.innerText),
        hasSave: [...document.querySelectorAll('button')].some((b) => b.textContent.trim() === '保存'),
      };
    })()`);
    check('编辑态出现文本框并带限长/计数提示', editor.hasTextarea === true && editor.hasCounter === true, JSON.stringify(editor));
    check('编辑态出现「保存」按钮', editor.hasSave === true);
    await shot('proj-3-desc-edit.png');

    // ---- 4. 收尾 ----
    // 注意：「继续迭代」的完整链路（弹窗 → 撰写/上传 → 进对话 → 第一题是「这一轮想改什么」）
    // 自本轮起改为走中台「继续迭代」工作流，已拆到独立脚本 iterate-flow-verify.cjs 覆盖。
    // 本脚本只负责「我的项目列表 + 项目详情 + 描述」这三块。
    await js(`(() => { const b = [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === '取消'); if (b) b.click(); return 'ok'; })()`);
    await sleep(500);
    check('详情页出现「版本历史」区块', (await js(`document.body.innerText.includes('版本历史')`)) === true);

    check('无未捕获运行时异常', sink.length === 0, sink.join(' | '));
    await cleanup(failed === 0 ? 0 : 1);
  } catch (e) {
    console.error('脚本异常:', e);
    await cleanup(1);
  }
})();
