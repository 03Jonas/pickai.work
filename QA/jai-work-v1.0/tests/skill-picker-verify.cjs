#!/usr/bin/env node
/**
 * Skill 挂载选择器真机验证（Edge + CDP，零依赖）
 *
 * 场景：Skill 仓库里有几十个 Skill 时，多选 UI 的可用性。
 * 造 45 个临时 Skill（叠加内置 5 个 = 50），验证：
 *   折叠 / 搜索 / 已挂载置顶 / 达上限拦截 / Chip 卸载 / 保存落库。
 *
 * 安全：用**自定义测试模式**验证（不碰内置模式配置），结束清理临时 Skill 与测试模式。
 * 用法：node QA/jai-work-v1.0/tests/skill-picker-verify.cjs
 */
const { spawn } = require('node:child_process');
const os = require('node:os');
const path = require('node:path');

const EDGE = process.env.EDGE_PATH || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const URL0 = process.env.CONSOLE_URL || 'http://localhost:5180/';
const PORT = Number(process.env.CDP_PORT || 9225);
const KEY = 'qa-skillpicker';
const NAME = 'QA技能选择器';
const TMP_PREFIX = 'QA临时技能-';
const TMP_COUNT = Number(process.env.TMP_COUNT || 45);
const MAX = 10; // 与后端 nodeSkills[k].slice(0,10) 对齐
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let passed = 0;
let failed = 0;
const check = (name, cond, extra = '') => {
  if (cond) { passed += 1; console.log(`  ✅ ${name}`); }
  else { failed += 1; console.log(`  ❌ ${name}${extra ? ` — ${extra}` : ''}`); }
};

let edge = null;
let ws = null;

(async () => {
  const SERVER = path.join(__dirname, '../../../jai-work-v1.0/server');
  const auth = require(path.join(SERVER, 'auth.cjs'));
  const db = require(path.join(SERVER, 'db.cjs'));
  const admin = require(path.join(SERVER, 'admin-api.cjs'));

  const dropTmpSkills = () => {
    for (const s of db.listSkills()) {
      if (String(s.name || '').startsWith(TMP_PREFIX)) db.deleteSkill(s.id);
    }
  };
  const cleanup = () => {
    try { dropTmpSkills(); } catch { /* ignore */ }
    try { db.deleteWorkflow(KEY); } catch { /* ignore */ }
    try { if (ws) ws.close(); } catch { /* ignore */ }
    try { if (edge) edge.kill(); } catch { /* ignore */ }
  };

  try {
    // ---------- 造数据 ----------
    dropTmpSkills();
    db.deleteWorkflow(KEY);
    for (let i = 1; i <= TMP_COUNT; i += 1) {
      const r = db.saveSkill({
        name: `${TMP_PREFIX}${String(i).padStart(2, '0')}`,
        description: 'QA 临时技能，用于验证选择器在大量选项下的表现', // 不含序号，保证搜索只命中名称
        content: `# 临时技能\n仅用于 QA 验证，跑完即删。`,
        enabled: true,
      });
      if (!r.ok) throw new Error(`造 Skill 失败: ${r.error}`);
    }
    const created = admin.createMode({ key: KEY, name: NAME, baseMode: 'site' });
    if (!created.ok) throw new Error(`建测试模式失败: ${created.error}`);
    const totalSkills = db.listSkills().filter((s) => s.enabled).length;
    console.log(`\n造数据完成：临时 Skill ${TMP_COUNT} 个；可选项合计 ${totalSkills} 个（含内置 5 个）`);

    // ---------- 起浏览器 ----------
    const u = db.listUsers().find((x) => x.role === 'admin') || db.listUsers()[0];
    const token = auth.createToken(u);
    const userJson = JSON.stringify({ id: u.id, username: u.username, nickname: u.nickname, role: u.role, menuPermissions: null });

    edge = spawn(EDGE, [
      '--headless=new', `--remote-debugging-port=${PORT}`,
      `--user-data-dir=${path.join(os.tmpdir(), 'jai-cdp-skillpicker')}`,
      '--no-first-run', '--no-default-browser-check', '--disable-gpu',
      '--window-size=1680,1000', 'about:blank',
    ], { stdio: 'ignore' });
    await sleep(1600);

    const list = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
    const target = list.find((t) => t.type === 'page');
    ws = new WebSocket(target.webSocketDebuggerUrl);
    let seq = 0;
    const pending = new Map();
    let sink = [];
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.id && pending.has(m.id)) {
        const { res, rej } = pending.get(m.id);
        pending.delete(m.id);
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
    await send('Runtime.enable');
    await send('Page.enable');
    const js = async (expression) => (await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result?.value;

    await send('Page.navigate', { url: URL0 });
    await sleep(2500);
    await js(`localStorage.setItem('jai_console_token', ${JSON.stringify(token)});
              localStorage.setItem('jai_console_user', ${JSON.stringify(userJson)});
              localStorage.setItem('jai_console_lang', 'zh'); 'ok'`);
    await send('Page.reload');
    await sleep(5000);

    // 进「工作流」页 → 打开测试模式编辑器
    await js(`(() => { const el = [...document.querySelectorAll('.MuiListItemButton-root')].find(e => e.textContent.includes('工作流')); if (el) el.click(); return 'ok'; })()`);
    await sleep(2800);
    sink = [];

    const openEditor = await js(`(() => {
      const tr = [...document.querySelectorAll('tbody tr')].find(r => r.textContent.includes(${JSON.stringify(KEY)}));
      if (!tr) return 'NO_ROW';
      tr.querySelectorAll('td:first-child button')[0].click();
      return 'ok';
    })()`);
    await sleep(2600);
    check('打开工作流编辑器', openEditor === 'ok', String(openEditor));

    const pickNode = await js(`(() => {
      const n = document.querySelector('[data-jai-node="generate"]');
      if (!n) return 'NO_NODE'; n.click(); return 'ok';
    })()`);
    await sleep(900);
    check('切到「生成」节点（默认挂 1 个内置模板 Skill）', pickNode === 'ok', String(pickNode));

    console.log('\n— A. 基础渲染 —');
    check('SkillPicker 组件已渲染', (await js(`!!document.querySelector('[data-jai-skill-picker]')`)) === true);
    check('搜索框存在', (await js(`!!document.querySelector('[data-jai-skill-search]')`)) === true);
    const chips0 = await js(`document.querySelectorAll('[data-jai-skill-chip]').length`);
    check('已挂载区 1 个 Chip（内置模板 Skill）', chips0 === 1, `实际 ${chips0}`);
    const countTxt = await js(`(document.querySelector('[data-jai-skill-picker]').innerText.split('\\n').find(x => x.includes('上限')) || '').trim()`);
    check('显示「已挂载 1 / 上限 10」计数', /1/.test(countTxt) && /10/.test(countTxt), countTxt);
    const opts0 = await js(`document.querySelectorAll('[data-jai-skill-option]').length`);
    check(`可选区默认折叠为 6 条（库中 ${totalSkills} 个，避免超长列表）`, opts0 === 6, `实际 ${opts0}`);

    console.log('\n— B. 搜索 —');
    const setSearch = (v) => js(`(() => {
      const i = document.querySelector('[data-jai-skill-search]');
      const set = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      set.call(i, ${JSON.stringify(v)}); i.dispatchEvent(new Event('input', { bubbles: true }));
      return 'ok';
    })()`);
    await setSearch('QA临时技能-07');
    await sleep(700);
    const hit = await js(`(() => {
      const els = [...document.querySelectorAll('[data-jai-skill-option]')];
      return { n: els.length, text: els.map(e => e.innerText.trim()).join('|') };
    })()`);
    check('搜索「QA临时技能-07」命中 1 条', hit.n === 1 && hit.text.includes('07'), JSON.stringify(hit));
    check('搜索时不受折叠限制（结果全展示）', hit.n >= 1, `实际 ${hit.n}`);

    await setSearch('绝无此SkillZZZ');
    await sleep(700);
    check('无匹配时给出提示', (await js(`document.querySelector('[data-jai-skill-picker]').innerText.includes('没有匹配')`)) === true);

    console.log('\n— C. 折叠与展开 —');
    await setSearch('');
    await sleep(600);
    const expandOk = await js(`(() => {
      const b = [...document.querySelectorAll('[data-jai-skill-picker] button')].find(x => x.textContent.includes('再显示'));
      if (!b) return 'NO_BTN'; b.click(); return 'ok';
    })()`);
    await sleep(700);
    check('「再显示 N 个」按钮存在且可点', expandOk === 'ok', String(expandOk));
    const optsAll = await js(`document.querySelectorAll('[data-jai-skill-option]').length`);
    check(`展开后显示全部 ${totalSkills - 1} 条可选`, optsAll === totalSkills - 1, `实际 ${optsAll}`);
    check('展开后可收起', (await js(`[...document.querySelectorAll('[data-jai-skill-picker] button')].some(x => x.textContent.includes('收起'))`)) === true);

    console.log('\n— D. 上限拦截（防静默截断）—');
    const added = await js(`(() => {
      const els = [...document.querySelectorAll('[data-jai-skill-option]')];
      let done = 0;
      for (const el of els) {
        if (done >= ${MAX - 1}) break;
        const i = el.querySelector('input');
        if (i && !i.disabled && !i.checked) { i.click(); done += 1; }
      }
      return done;
    })()`);
    await sleep(1300);
    check(`勾选 ${MAX - 1} 项后达到上限`, added === MAX - 1, `实际 ${added}`);
    const chips1 = await js(`document.querySelectorAll('[data-jai-skill-chip]').length`);
    check(`已挂载区 = ${MAX} 个 Chip（全部置顶可见）`, chips1 === MAX, `实际 ${chips1}`);
    check('出现「最多挂载 N 个」提示', (await js(`document.querySelector('[data-jai-skill-picker]').innerText.includes('最多挂载')`)) === true);
    const allDisabled = await js(`(() => {
      const els = [...document.querySelectorAll('[data-jai-skill-option]')];
      return els.length > 0 && els.every(e => e.querySelector('input').disabled);
    })()`);
    check('达上限后剩余未挂载项全部禁选', allDisabled === true, String(allDisabled));

    console.log('\n— E. Chip 卸载 —');
    const rmOk = await js(`(() => {
      const c = [...document.querySelectorAll('[data-jai-skill-chip]')].pop();
      const d = c.querySelector('.MuiChip-deleteIcon');
      if (!d) return 'NO_ICON';
      d.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      return 'ok';
    })()`);
    await sleep(1000);
    const chips2 = await js(`document.querySelectorAll('[data-jai-skill-chip]').length`);
    check('点 Chip 的 ✕ 可卸载', rmOk === 'ok' && chips2 === MAX - 1, `${rmOk} / 实际 ${chips2}`);
    check('卸载后上限提示消失', (await js(`!document.querySelector('[data-jai-skill-picker]').innerText.includes('最多挂载')`)) === true);
    check('卸载后未挂载项恢复可勾选',
      (await js(`[...document.querySelectorAll('[data-jai-skill-option]')].some(e => !e.querySelector('input').disabled)`)) === true);

    console.log('\n— F. 保存落库 —');
    const saveOk = await js(`(() => {
      const b = [...document.querySelectorAll('button')].find(x => x.textContent.trim() === '保存');
      if (!b) return 'NO_BTN'; b.click(); return 'ok';
    })()`);
    await sleep(2600);
    const savedN = db.loadWorkflow(KEY)?.nodeSkills?.generate?.length; // loadWorkflow 直接返回 config 本体
    check(`保存后落库 generate 挂载 ${MAX - 1} 个`, saveOk === 'ok' && savedN === MAX - 1, `${saveOk} / 实际 ${savedN}`);

    check('全程无运行时异常', sink.length === 0, sink.slice(0, 2).join(' | '));
  } finally {
    cleanup();
    await sleep(300);
    console.log(`\n结果：${failed ? `${failed} 项失败` : '全部通过'}（${passed} 项）`);
    console.log('已清理：临时 Skill 与测试模式');
  }
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error('验证失败：', e); process.exit(2); });
