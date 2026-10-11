#!/usr/bin/env node
/**
 * 回归验证：i18n 五语（P2-13 · T16 补用例）
 * 运行：node QA/jai-work-v1.0/tests/i18n-locale-verify.cjs
 *
 * 背景：T16 把 i18n 扩到五语（zh / en / th / ms / fr）并把校验改为「自动发现语言」。
 *       各语 key 必须一致，且每端字典要与 index.js 的注册清单对齐——否则新加的语言会静默不生效。
 *
 * 覆盖：
 *  A. 语言清单：两端 i18n 目录恰为 zh/en/th/ms/fr 五个 `<两位小写>.js`，与 index.js 注册一致
 *  B. 关键键存在性：抽样的公共键在**五语**中均存在（防某语漏译整段）
 *  C. 一致性：调用权威工具 check-i18n.mjs（语法 + key 对齐 + 占位符一致），断言两端均「5 语对齐」且退出码 0
 *
 * 手法：纯离线（读文件 + 子进程），无需端口 / DB / 模型。
 */
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const PROJECT_ROOT = path.join(__dirname, '../../..');
const ROOT = path.join(PROJECT_ROOT, 'jai-work-v1.0');
const TOOLS = path.join(__dirname, '../tools');

const LANGS = ['zh', 'en', 'th', 'ms', 'fr'];
const ENDS = [
  { name: 'console', dir: path.join(ROOT, 'console/src/i18n'), sample: ['login_btn', 'username', 'password', 'captcha'] },
  { name: 'app', dir: path.join(ROOT, 'app/src/i18n'), sample: ['tab_login', 'home_title', 'wt_new', 'proj_history_t', 'proj_add_version'] },
];

let pass = 0; let fail = 0;
const check = (name, cond, extra = '') => {
  if (cond) { pass += 1; console.log(`  PASS ${name}`); }
  else { fail += 1; console.log(`  FAIL ${name}${extra ? ` — ${extra}` : ''}`); }
};

/** 与 check-i18n.mjs 同法提取 `key:` 集合（2 空格缩进的对象字面量） */
const keysOf = (file) => new Set(
  [...fs.readFileSync(file, 'utf8').matchAll(/^\s{2}([A-Za-z_$][\w$]*)\s*:/gm)].map((m) => m[1]),
);

function runI18nCheck() {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [path.join(TOOLS, 'check-i18n.mjs')], {
      cwd: PROJECT_ROOT, stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = ''; let err = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { err += d; });
    p.on('close', (code) => resolve({ code, out, err }));
  });
}

(async () => {
  // ================= A. 语言清单 =================
  console.log('== A. 语言清单与注册一致 ==');
  for (const { name, dir } of ENDS) {
    const files = fs.readdirSync(dir).filter((f) => /^[a-z]{2}\.js$/.test(f)).map((f) => f.replace(/\.js$/, '')).sort();
    check(`A ${name}: 恰为五语 ${LANGS.join('/')}`, JSON.stringify(files) === JSON.stringify([...LANGS].sort()),
      JSON.stringify(files));
    const indexSrc = fs.readFileSync(path.join(dir, 'index.js'), 'utf8');
    const registered = LANGS.every((l) => new RegExp(`import\\s+${l}\\s+from\\s+'\\./${l}'`).test(indexSrc));
    check(`A ${name}: index.js 注册五语`, registered);
    check(`A ${name}: index.js dicts 含五语`, /dicts:\s*\{\s*zh,\s*en,\s*th,\s*ms,\s*fr\s*\}/.test(indexSrc));
  }

  // ================= B. 关键键五语齐备 =================
  console.log('== B. 关键键在五语中均存在 ==');
  for (const { name, dir, sample } of ENDS) {
    const dicts = new Map(LANGS.map((l) => [l, keysOf(path.join(dir, `${l}.js`))]));
    const missing = [];
    for (const k of sample) for (const l of LANGS) if (!dicts.get(l).has(k)) missing.push(`${k}@${l}`);
    check(`B ${name}: 抽样键 ${sample.length} 个 × 五语齐备`, missing.length === 0, missing.join(', '));
  }

  // ================= C. 权威工具一致性检查 =================
  console.log('== C. check-i18n.mjs 一致性 ==');
  const r = await runI18nCheck();
  check('C 退出码 0（语法 / key / 占位符全过）', r.code === 0, `code=${r.code} ${r.err.slice(0, 160)}`);
  const aligned = (r.out.match(/5 语对齐/g) || []).length;
  check('C 两端均报「5 语对齐」', aligned === 2, `命中 ${aligned} 次`);
  check('C 无 ✗ 失败项', !/✗/.test(r.out) && !/✗/.test(r.err), (r.out.match(/✗.*/g) || []).join(' | '));
  check('C 占位符一致（两端各 1 行）', (r.out.match(/占位符一致/g) || []).length === 2);

  console.log(`\ni18n 五语验证：${pass} 通过 / ${fail} 失败`);
  if (process.env.VERIFY_VERBOSE) console.log('\n--- check-i18n 输出 ---\n' + r.out);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('验证异常：', e); process.exit(1); });
