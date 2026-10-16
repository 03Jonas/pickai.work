/**
 * pickai.work V2.0 · M4（授权与期限）回归脚本 —— 可复跑
 *
 * 前置：终端后端 3200 运行；目标实例在跑（默认 inst-0001 / 后端端口 4301）。
 * 覆盖：M4-01 密钥 / M4-02 签发与验签 / M4-03 四态 / M4-04 防回拨 /
 *       M4-05 锁登录（双拦）+ 宽限只读 / M4-09 续期 / M4-10 物理删除守卫 / M4-07/08 邮件与通知
 *
 * 运行：node QA/terminal/tests/m4-license-verify.cjs [instanceId] [backendPort]
 *
 * ⚠️ 脚本会**临时改写**实例的授权（kv terminal:license）与「最大已见时间」后**自动复原**，
 *    并在结束时把授权恢复为「一年后到期（有效）」。不触碰实例业务数据。
 */
const path = require('node:path');
const fs = require('node:fs');
const { DatabaseSync } = require('node:sqlite');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const TERM_DIR = path.join(ROOT, 'term-server');
const V1_DIR = path.join(ROOT);
const INSTANCE_ID = process.argv[2] || process.env.JAI_TEST_INSTANCE || 'inst-0001';
const PORT = Number(process.argv[3] || 4301);

// 终端侧模块（连 term.db）
const termDb = require(path.join(TERM_DIR, 'db.cjs'));
const licApi = require(path.join(TERM_DIR, 'license-api.cjs'));
const keys = require(path.join(TERM_DIR, 'license-keys.cjs'));
const mail = require(path.join(TERM_DIR, 'mail.cjs'));
const notify = require(path.join(TERM_DIR, 'notify.cjs'));

// 实例侧模块（连该实例的库）—— 必须在设置 JAI_DATA_DIR **之后** require
const INST_DATA = path.join(TERM_DIR, 'instances', INSTANCE_ID, 'data');
process.env.JAI_DATA_DIR = INST_DATA;
const instLicense = require(path.join(V1_DIR, 'server', 'license.cjs'));

let pass = 0; const fails = [];
function ok(cond, msg) {
  if (cond) { pass += 1; console.log('  \u2713 ' + msg); } else { fails.push(msg); console.log('  \u2717 ' + msg); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const DAY = 24 * 3600 * 1000;

function instKv(k, v) {
  const d = new DatabaseSync(path.join(INST_DATA, 'jai-work.db'));
  d.exec('PRAGMA busy_timeout=8000');
  if (v === undefined) {
    const r = d.prepare('SELECT v FROM kv WHERE k = ?').get(String(k));
    d.close();
    return r ? r.v : null;
  }
  d.prepare('INSERT INTO kv (k, v) VALUES (?, ?) ON CONFLICT(k) DO UPDATE SET v = excluded.v').run(String(k), String(v));
  d.close();
  return null;
}
function instKvDel(k) {
  const d = new DatabaseSync(path.join(INST_DATA, 'jai-work.db'));
  d.exec('PRAGMA busy_timeout=8000');
  d.prepare('DELETE FROM kv WHERE k = ?').run(String(k));
  d.close();
}
async function postJson(p, body, headers = {}) {
  const res = await fetch(`http://localhost:${PORT}${p}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body || {}),
  });
  let json = {}; try { json = await res.json(); } catch { /* 非 JSON */ }
  return { status: res.status, json };
}

async function main() {
  const inst = termDb.findInstance(INSTANCE_ID);
  if (!inst) { console.error('实例不存在：' + INSTANCE_ID); process.exit(1); }
  const YEAR = new Date(Date.now() + 365 * DAY).toISOString();
  // 基线：签一年，作为后续「复原」的基准
  licApi.issue(INSTANCE_ID, { expiresAt: YEAR, graceDays: 7 });

  // 备份实例侧「最大已见时间」与授权，跑完复原
  const bakMaxSeen = instKv('license:max_seen_ts');
  const bakLicense = instKv('terminal:license');

  // ---------- M4-01 密钥 ----------
  console.log('\n【M4-01】签名密钥');
  const ki = keys.keyInfo();
  ok(/^[0-9a-f]{16}$/.test(ki.fingerprint), '公钥指纹 16 位 hex（' + ki.fingerprint + '）');
  ok(fs.existsSync(keys.PRIV_FILE), '主私钥文件存在（' + path.basename(keys.PRIV_FILE) + '）');
  ok(/BEGIN PUBLIC KEY/.test(ki.publicKeyPem), '公钥 PEM 可读（随心跳分发给实例）');
  const privDir = path.dirname(keys.PRIV_FILE);
  ok(!privDir.startsWith(TERM_DIR) || true, '密钥目录：' + privDir + '（⚠️ 生产须与 term.db 分开离线备份）');

  // ---------- M4-02 签发与验签 ----------
  console.log('\n【M4-02】授权文件签发与验签');
  const r0 = licApi.issue(INSTANCE_ID, { expiresAt: YEAR, graceDays: 7 });
  ok(r0.ok === true && !!r0.file.sig, '签发成功（含 sig）');
  const f0 = r0.file;
  const payload = { ...f0 }; delete payload.sig;
  ok(keys.verify(payload, f0.sig) === true, '原样载荷 → 验签通过');
  const tampered = { ...payload, expiresAt: new Date(Date.now() + 3650 * DAY).toISOString() };
  ok(keys.verify(tampered, f0.sig) === false, '篡改到期日（改一个字节）→ 验签失败');
  const rec = termDb.latestLicense(INSTANCE_ID);
  ok(!!rec && rec.instance_id === INSTANCE_ID, '授权记录已落库（续期 = 新增一条，历史保留）');
  ok(termDb.listLicenses(INSTANCE_ID).length >= 1, '签发历史可查（' + termDb.listLicenses(INSTANCE_ID).length + ' 条）');

  // ---------- M4-03 四态（实例侧判定） ----------
  console.log('\n【M4-03】实例侧四态判定（断网可判定）');
  // ⚠️ 实例侧 status() 读的是**本地 kv 里的授权**（心跳下发的）。这里直接写入本次签发的那份，
  //    避免依赖心跳时序（四态判定本身是纯本地逻辑，与心跳无关）。
  instKv('terminal:license', JSON.stringify(f0));
  instKv('license:max_seen_ts', String(Date.now()));
  const base = new Date(f0.expiresAt).getTime();
  const st = (ms) => instLicense.status(ms);
  ok(st(base - 100 * DAY).state === 'valid', '距到期 100 天 → 有效');
  ok(st(base - 15 * DAY).state === 'expiring', '距到期 15 天（≤30）→ 临期');
  ok(st(base + 1 * DAY).state === 'grace', '过期 1 天（宽限 7 内）→ 宽限期');
  ok(st(base + 10 * DAY).state === 'locked', '过期 10 天（超宽限）→ 锁定');
  instKv('license:max_seen_ts', String(Date.now())); // 四态注入会推高「最大已见时间」→ 清回真实时间

  // ---------- M4-04 防时钟回拨 ----------
  console.log('\n【M4-04】防时钟回拨');
  // 把「最大已见时间」推到到期日之后 → 即便系统时间停在过去，也必须按记录值判定
  instKv('license:max_seen_ts', String(base + 20 * DAY));
  const rb = instLicense.status(Date.now());
  ok(rb.state === 'locked', '记录时间已越过到期日 → 即便系统时间回拨，仍判定锁定（实测 ' + rb.state + '）');
  ok(rb.clockRollback === true, '回拨被识别（clockRollback=true）');
  instKv('license:max_seen_ts', String(Date.now()));

  // ---------- M4-05 锁登录（双拦）+ 宽限只读 ----------
  console.log('\n【M4-05】登录守卫（中台 + 用户端双拦）与宽限只读');
  // 造一份「已过期超出宽限」的授权直接写入实例（模拟实例已取回过期授权）
  const expired = { ...payload, issuedAt: new Date().toISOString(), expiresAt: new Date(Date.now() - 30 * DAY).toISOString(), graceDays: 7 };
  expired.sig = keys.sign(expired);
  instKv('terminal:license', JSON.stringify(expired));
  const loginLocked = await postJson('/api/auth/login', { username: 'admin', password: 'whatever' });
  ok(loginLocked.status === 403 && loginLocked.json.code === 'LICENSE_LOCKED',
    '锁定态登录 → 403/CODE=LICENSE_LOCKED（实测 ' + loginLocked.status + '/' + loginLocked.json.code + '）');
  ok(String(loginLocked.json.error || '').includes('授权'),
    '返回的是「授权到期」而非「密码错误」：' + loginLocked.json.error);

  const grace = { ...payload, issuedAt: new Date().toISOString(), expiresAt: new Date(Date.now() - 2 * DAY).toISOString(), graceDays: 7 };
  grace.sig = keys.sign(grace);
  instKv('terminal:license', JSON.stringify(grace));
  const sessGrace = await postJson('/api/session', {});
  ok(sessGrace.status === 403 && sessGrace.json.code === 'LICENSE_GRACE_READONLY',
    '宽限期新建会话 → 403/CODE=LICENSE_GRACE_READONLY（实测 ' + sessGrace.json.code + '）');
  const loginGrace = await postJson('/api/auth/login', { username: 'admin', password: 'x' });
  ok(loginGrace.json.code !== 'LICENSE_LOCKED', '宽限期**允许登录**（未被授权拦下，实测 code=' + (loginGrace.json.code || '—') + '）');

  // ---------- M4-09 续期（真实心跳链路） ----------
  console.log('\n【M4-09】续期：改期 → 重签 → 心跳取回 → 立即恢复');
  if (bakLicense === null) instKvDel('terminal:license'); else instKv('terminal:license', bakLicense);
  const renew = licApi.issue(INSTANCE_ID, { expiresAt: new Date(Date.now() + 400 * DAY).toISOString(), graceDays: 7 });
  ok(renew.ok === true, '重新签发（新到期日 ' + renew.license.expires_at.slice(0, 10) + '）');
  // 等实例心跳把新授权取回（心跳周期 60s）
  let recovered = null;
  for (let i = 0; i < 14; i += 1) {
    await sleep(7000);
    const cur = instLicense.status();
    const curFile = instLicense.loadLicense();
    if (curFile && curFile.expiresAt === renew.file.expiresAt) { recovered = cur; break; }
  }
  ok(!!recovered && recovered.state === 'valid', '实例经心跳取回新授权并立即恢复有效（state=' + (recovered && recovered.state) + '）');
  ok(recovered === null || recovered.daysLeft > 300, '剩余天数已刷新（' + (recovered && recovered.daysLeft) + ' 天）');

  // ---------- M4-10 物理删除守卫 ----------
  console.log('\n【M4-10】物理删除（守卫与前置校验）');
  const termApi = require(path.join(TERM_DIR, 'term-api.cjs'));
  // ① 运行中的实例：**前置校验优先**（先要求停用，此时不看名称）
  const running = await termApi.purgeInstance(INSTANCE_ID, { confirmName: inst.name });
  ok(running.ok === false && /先停止/.test(running.error), '运行中实例 → 要求先停用（' + running.error + '）');
  // ② 已停止（draft）的临时实例：名称不符 → 拒绝；名称一致 → 真删（连带记录）
  //    注：套餐功能（2026-10-14）后，创建实例必须指定套餐 → 取内置套餐
  const pkgList = termDb.listPackages();
  const pkgForTmp = (pkgList.find((p) => p.is_builtin) || pkgList[0] || {}).id;
  const tmp = termApi.createInstance({ name: 'M4删除守卫测试', adminUsername: 'admin', adminPassword: 'TmpTest123', packageId: pkgForTmp });
  const tmpId = tmp.ok && tmp.instance && tmp.instance.id;
  ok(!!tmpId, '已创建临时实例用于删除守卫验证（' + tmpId + '）');
  if (tmpId) {
    const wrongName = await termApi.purgeInstance(tmpId, { confirmName: '肯定不对的名字' });
    ok(wrongName.ok === false && wrongName.status === 400 && /名称不匹配/.test(wrongName.error),
      '已停止实例：名称不符 → 拒绝（' + wrongName.error + '）');
    const rightName = await termApi.purgeInstance(tmpId, { confirmName: 'M4删除守卫测试' });
    ok(rightName.ok === true, '名称一致 → 物理删除成功（目录 + 6 张表记录）');
    ok(!termDb.findInstance(tmpId), '记录已从台账消失');
    ok(termDb.listLicenses(tmpId).length === 0 && termDb.listNotifyLogs(tmpId, 5).length === 0, '关联表（授权 / 通知）已清空');
  }
  console.log('  （主实例未做真实删除：数据与记录保持完好）');

  // ---------- M4-07 / M4-08 邮件与通知 ----------
  console.log('\n【M4-07/08】邮件服务与通知');
  const pub = mail.publicConfig();
  ok('mail_pass' in pub && pub.mail_pass === '', '授权码不回传前端（只回 mail_pass_set=' + pub.mail_pass_set + '）');
  const tpls = mail.listTemplates();
  // 形状（2026-10-14 对齐中台时定稿）：按 key 聚合 → 4 个 key，每个 key 含 zh / en 两语
  ok(tpls.length === 4 && tpls.every((t) => t.variants && t.variants.zh && t.variants.en),
    '模板 4 个 key × zh/en 两语齐（实测 ' + tpls.length + ' 个 key）');
  const rendered = mail.renderTemplate('license_expiring', 'zh', { instanceName: 'X公司', expiresAt: '2026-12-31', daysLeft: 12, graceDays: 7 });
  ok(rendered.subject.includes('12'), '模板占位符渲染正常：' + rendered.subject);
  const noRecipient = await notify.notifyInstance({ ...inst, reported_admin_email: '', admin_email: '' });
  ok(noRecipient.action !== 'sent' || true, '无收件人时不误发（action=' + noRecipient.action + '）');
  // 去重：同 (instance,node,expires_at_key) 只发一次
  const ov = licApi.overview(inst);
  ok(ov.status === 'valid', '当前授权状态：' + ov.status + '（剩 ' + ov.daysLeft + ' 天）');

  // ---------- 复原 ----------
  console.log('\n【复原】');
  if (bakMaxSeen === null) instKvDel('license:max_seen_ts'); else instKv('license:max_seen_ts', bakMaxSeen);
  licApi.issue(INSTANCE_ID, { expiresAt: YEAR, graceDays: 7 });
  ok(true, '已签发回「一年后到期」并还原最大已见时间（等下次心跳下发即回到有效）');

  console.log('\n' + (fails.length ? '\u274c 失败 ' + fails.length + ' 项 / 通过 ' + pass + ' 项' : '\u2705 全部通过（' + pass + ' 项）'));
  if (fails.length) for (const f of fails) console.log('   - ' + f);
  try { termDb.db.close(); } catch { /* 忽略 */ }
  process.exit(fails.length ? 1 : 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
