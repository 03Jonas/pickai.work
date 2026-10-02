#!/usr/bin/env node
/**
 * 一次性 UI 回归验证：中台「任务总览」状态/类型三语映射 + 新增版本列。
 * 覆盖用户诉求：
 *   1) 状态列不再出现未翻译的 key（原 READY_FOR_REVIEW → st_ready_for_review）
 *   2) 类型列不再直接显示英文 site
 *   3) 新增「版本」列，同名项目每跑一次任务 +0.1
 * 手法：Edge headless + CDP（零依赖），注入 admin token 跳过验证码登录。
 * 前置：中台 5180 + 后端 3101 在跑。
 * 收尾：还原为验证而临时改动的任务状态，不污染数据。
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
const CONSOLE_URL = process.env.CONSOLE_URL || 'http://localhost:5180/';
const CDP_PORT = Number(process.env.CDP_PORT || 9229);
const SHOT_DIR = path.resolve(__dirname, '..', 'screenshots');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let passed = 0; let failed = 0;
const check = (name, cond, extra = '') => {
  if (cond) { passed += 1; console.log(`  PASS ${name}`); }
  else { failed += 1; console.log(`  FAIL ${name}${extra ? ` — ${extra}` : ''}`); }
};

// 表格列序（与 TasksPage 表头一致）
const COL = { status: 2, project: 3, version: 4, type: 6 };

(async () => {
  if (!EDGE) { console.error('未找到 Edge，可设 EDGE_PATH 环境变量'); process.exit(2); }
  const admin = db.findUserByUsername('admin');
  const token = auth.createToken(admin);
  const userJson = JSON.stringify(db.publicUser(admin));

  // 临时把最新的一条 STOPPED 任务改成 READY_FOR_REVIEW —— 当前库里没有该状态，
  // 否则「st_review 映射」这条修复无法在真实数据上验证。选最新的是为了让它落在列表首页。
  const victim = db.loadTasks()
    .filter((t) => t.status === 'STOPPED')
    .sort((a, b) => String(b.startedAt || '').localeCompare(String(a.startedAt || '')))[0];
  const victimOrigStatus = victim ? victim.status : null;
  if (victim) {
    victim.status = 'READY_FOR_REVIEW';
    db.saveTask(victim);
    console.log(`临时把 ${victim.taskId}（${victim.projectName}）状态改为 READY_FOR_REVIEW 以便验证`);
  }

  const edge = spawn(EDGE, [
    '--headless=new', `--remote-debugging-port=${CDP_PORT}`,
    `--user-data-dir=${path.join(os.tmpdir(), 'jai-cdp-console')}`,
    '--no-first-run', '--no-default-browser-check', '--disable-gpu',
    '--window-size=1600,1000', 'about:blank',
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
    fs.writeFileSync(path.join(SHOT_DIR, name), Buffer.from(r.data, 'base64'));
    console.log(`  📸 ${path.join(SHOT_DIR, name)}`);
  };

  const restore = async (code) => {
    if (victim && victimOrigStatus) {
      const cur = db.loadTask(victim.taskId);
      if (cur) { cur.status = victimOrigStatus; db.saveTask(cur); console.log(`\n已还原 ${victim.taskId} 状态为 ${victimOrigStatus}`); }
    }
    try { edge.kill(); } catch { /* ignore */ }
    console.log(`\n结果：${passed} 通过 / ${failed} 失败`);
    process.exit(code);
  };

  // 打开中台 + 进任务总览（菜单第 2 项 = tasks，顺序由 menus.js 固定）
  const openTasksPage = async (lang) => {
    await send('Page.navigate', { url: CONSOLE_URL });
    await sleep(2200);
    await js(`(() => { localStorage.clear();
      localStorage.setItem('jai_console_token', ${JSON.stringify(token)});
      localStorage.setItem('jai_console_user', ${JSON.stringify(userJson)});
      localStorage.setItem('jai_console_lang', ${JSON.stringify(lang)});
      return 'ok'; })()`);
    await send('Page.reload');
    await sleep(4000);
    const ok = await js(`(() => {
      const items = [...document.querySelectorAll('.MuiListItemButton-root')];
      if (items.length < 2) return 'NO_MENU';
      items[1].click();
      return 'ok';
    })()`);
    await sleep(2500);
    return ok;
  };

  // 抓表格：表头 + 若干行的 状态/项目/版本/类型
  const readTable = () => js(`(() => {
    const table = document.querySelector('table');
    if (!table) return { ok: false };
    const heads = [...table.querySelectorAll('thead th')].map((e) => e.textContent.trim());
    const rows = [...table.querySelectorAll('tbody tr')].slice(0, 10).map((tr) => {
      const tds = [...tr.querySelectorAll('td')].map((e) => e.textContent.trim());
      return tds;
    });
    return { ok: true, heads, rows };
  })()`);

  // 该语言下所有状态/类型词条的值（用于断言列里显示的是翻译而不是 key）
  const dictValues = (lang) => js(`(async () => {
    const d = (await import('/src/i18n/${lang}.js')).default;
    return {
      status: Object.keys(d).filter((k) => k.startsWith('st_')).map((k) => d[k]),
      types: Object.keys(d).filter((k) => k.startsWith('ttype_')).map((k) => d[k]),
      versionHead: d.tasks_col_version,
      review: d.st_review,
    };
  })()`);

  try {
    for (const lang of ['zh', 'en', 'th']) {
      console.log(`\n— 语言 ${lang} —`);
      sink.length = 0;
      const nav = await openTasksPage(lang);
      check(`[${lang}] 已进入任务总览`, nav === 'ok', String(nav));

      const dict = await dictValues(lang);
      const table = await readTable();
      check(`[${lang}] 表格渲染`, table.ok === true);

      const heads = table.heads || [];
      check(`[${lang}] 表头含「${dict.versionHead}」列`, heads.includes(dict.versionHead), JSON.stringify(heads));
      check(`[${lang}] 表头列数为 9（「页面」列已移除）`, heads.length === 9, JSON.stringify(heads));

      const statuses = (table.rows || []).map((r) => r[COL.status]).filter(Boolean);
      const rawKeys = statuses.filter((s) => /^st_/.test(s));
      check(`[${lang}] 状态列无未翻译 key`, rawKeys.length === 0, JSON.stringify(rawKeys));
      const badStatus = statuses.filter((s) => !dict.status.includes(s));
      check(`[${lang}] 状态列均为该语言词条`, badStatus.length === 0, `异常值 ${JSON.stringify(badStatus)}`);
      console.log(`     状态列 = ${JSON.stringify([...new Set(statuses)])}`);

      const types = (table.rows || []).map((r) => r[COL.type]).filter((v) => v && v !== '-');
      const badType = types.filter((v) => !dict.types.includes(v));
      check(`[${lang}] 类型列为该语言词条（非 site 英文）`, badType.length === 0, `异常值 ${JSON.stringify(badType)}`);
      console.log(`     类型列 = ${JSON.stringify([...new Set(types)])}`);

      const versions = (table.rows || []).map((r) => r[COL.version]).filter(Boolean);
      const badVer = versions.filter((v) => !/^v\d+\.\d+\.0$/.test(v));
      check(`[${lang}] 版本列均为 vX.Y.Z 格式`, versions.length > 0 && badVer.length === 0, JSON.stringify(versions));
      console.log(`     版本列 = ${JSON.stringify(versions.slice(0, 6))} …`);

      check(`[${lang}] READY_FOR_REVIEW 译作「${dict.review}」并出现在列表`, statuses.includes(dict.review), `状态列 ${JSON.stringify(statuses)}`);
      check(`[${lang}] 无未捕获运行时异常`, sink.length === 0, sink.join(' | '));

      await shot(`console-tasks-${lang}.png`);
    }
    await restore(failed === 0 ? 0 : 1);
  } catch (e) {
    console.error('脚本异常:', e);
    await restore(1);
  }
})();
