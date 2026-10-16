/**
 * pickai.work V2.1 · 引导令牌与发布包回归（V2-QA-01）
 *
 * 覆盖：
 *   · 引导令牌：生成（明文只回一次 / 库中只存哈希 / 7 天有效期）/ 状态 / 一次性 / 重置即失效 / 过期拒绝 / 撤销
 *   · 换身份接口：令牌换 instanceId + 通道密钥 + 授权 + 公钥 + 发布包信息；失败文案统一（防枚举）
 *   · 发布包下载：HMAC 认证 / sha256 与登记一致 / 目录穿越拒绝
 *   · 脚本端点：install.sh 与 host-agent.sh 可下载
 *
 * ⚠️ 需要终端后端在跑（默认 http://127.0.0.1:3200）；结束时**还原**实例上的测试痕迹。
 * 用法：node QA/terminal/tests/bootstrap-verify.cjs
 */
const path = require('node:path');
const crypto = require('node:crypto');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const db = require(path.join(ROOT, 'term-server/db.cjs'));
const bs = require(path.join(ROOT, 'term-server/bootstrap.cjs'));
const agentApi = require(path.join(ROOT, 'term-server/agent-api.cjs'));

const BASE = (process.env.JAI_TERM_URL || 'http://127.0.0.1:3200').replace(/\/+$/, '');
const ID = process.env.JAI_TEST_INSTANCE || 'inst-mv7ytomj';

const out = [];
const ok = (name, cond, extra = '') => out.push(`${cond ? 'PASS' : 'FAIL'}  ${name}${extra ? `（${extra}）` : ''}`);

/** 与终端侧一致的 HMAC 头（GET 无请求体 → 哈希对象是空字符串） */
function signedHeaders(body = '') {
  const key = agentApi.channelKeyOf(db.findInstance(ID));
  const ts = String(Date.now());
  const nonce = crypto.randomBytes(16).toString('hex');
  const base = agentApi.signBase(ID, ts, nonce, body);
  return {
    'X-Instance-Id': ID,
    'X-Timestamp': ts,
    'X-Nonce': nonce,
    'X-Signature': agentApi.sign(key, base),
  };
}

async function main() {
  const before = db.findInstance(ID);
  if (!before) {
    console.error(`实例不存在：${ID}（可用 JAI_TEST_INSTANCE 指定）`);
    process.exit(1);
  }

  // ---------- ① 生成 ----------
  const r1 = bs.issue(ID);
  const token = r1.token;
  ok('生成令牌：返回明文', r1.ok && typeof token === 'string' && token.length >= 40, `len=${token && token.length}`);
  const row1 = db.findInstance(ID);
  ok('库中只存哈希（非明文）', row1.bootstrap_hash !== token && String(row1.bootstrap_hash).length === 64);
  ok('有效期为 7 天', Math.round((new Date(r1.expiresAt) - Date.now()) / 86400000) === 7);
  const st1 = bs.status(ID);
  ok('状态：可用', st1.usable === true && st1.usedAt === null);
  ok('安装命令含终端地址与令牌', bs.installCommand(token).includes('/install.sh') && bs.installCommand(token).includes(token));

  // ---------- ② 换身份（HTTP） ----------
  const res1 = await fetch(`${BASE}/api/agent/bootstrap`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token, hostname: 'qa-host', os: 'Linux', arch: 'x64', docker: 'qa' }),
  });
  const body1 = await res1.json().catch(() => ({}));
  ok('换身份：200', res1.status === 200, `status=${res1.status}`);
  ok('返回实例身份与通道密钥', body1.instanceId === ID && String(body1.channelKey || '').length === 64);
  ok('返回授权公钥', typeof body1.licensePubKey === 'string' && body1.licensePubKey.includes('BEGIN PUBLIC KEY'));
  ok('返回端口与终端地址', !!body1.ports && !!body1.terminalUrl);
  ok('响应禁止缓存', String(res1.headers.get('cache-control') || '').includes('no-store'));
  const after = db.findInstance(ID);
  ok('换身份后 deploy_mode=remote', after.deploy_mode === 'remote');
  ok('目标机信息已落库', (JSON.parse(after.host_info_json || '{}').hostname) === 'qa-host');

  // ---------- ③ 一次性 ----------
  const res2 = await fetch(`${BASE}/api/agent/bootstrap`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }),
  });
  ok('重复使用被拒（401）', res2.status === 401);
  const res3 = await fetch(`${BASE}/api/agent/bootstrap`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ token: 'x'.repeat(43) }),
  });
  const body3 = await res3.json().catch(() => ({}));
  const body2 = await res2.json().catch(() => ({}));
  ok('失败文案统一（不泄露原因）', body2.error === body3.error && res3.status === 401);
  ok('状态：已使用', bs.status(ID).usedAt !== null && bs.status(ID).usable === false);

  // ---------- ④ 重置即失效 / 过期 ----------
  const r2 = bs.issue(ID);
  ok('重置后旧令牌失效', bs.consume(token, {}).ok === false);
  ok('新令牌可用', bs.consume(r2.token, {}).ok === true);
  db.saveInstance({ ...db.findInstance(ID), bootstrap_used_at: null, bootstrap_expires_at: new Date(Date.now() - 1000).toISOString() });
  const expired = bs.consume(r2.token, {});
  ok('过期令牌被拒（且文案一致）', expired.ok === false && expired.error === body2.error);

  // ---------- ⑤ 撤销 ----------
  bs.revoke(ID);
  ok('撤销后无令牌可用', bs.status(ID).hasToken === false && bs.status(ID).usable === false);

  // ---------- ⑥ 发布包下载 ----------
  const rel = db.latestCodeRelease();
  if (rel) {
    const noAuth = await fetch(`${BASE}/api/agent/release/${encodeURIComponent(rel.file_name)}`);
    ok('下载：无签名 → 401', noAuth.status === 401);
    const good = await fetch(`${BASE}/api/agent/release/${encodeURIComponent(rel.file_name)}`, { headers: signedHeaders() });
    const buf = Buffer.from(await good.arrayBuffer());
    ok('下载：签名正确 → 200', good.status === 200);
    ok('下载内容 sha256 与登记一致', crypto.createHash('sha256').update(buf).digest('hex') === rel.sha256);
    const missing = await fetch(`${BASE}/api/agent/release/code-9.9.9.tar.gz`, { headers: signedHeaders() });
    ok('下载：不存在的包 → 404', missing.status === 404);
    const traverse = await fetch(`${BASE}/api/agent/release/..%2F..%2Fpackage.json`, { headers: signedHeaders() });
    ok('下载：目录穿越被拒', traverse.status === 400 || traverse.status === 404);
  } else {
    ok('发布包下载（跳过：尚无 code 包）', true, '先跑 node tools/make-release.cjs');
  }

  // ---------- ⑦ 脚本端点 ----------
  for (const f of ['install.sh', 'host-agent.sh']) {
    const r = await fetch(`${BASE}/${f}`);
    const text = await r.text();
    ok(`脚本端点 /${f} 可下载`, r.status === 200 && text.startsWith('#!'));
  }

  // ---------- 还原 ----------
  db.saveInstance({
    ...db.findInstance(ID),
    deploy_mode: before.deploy_mode,
    host_info_json: before.host_info_json,
    bootstrap_hash: null,
    bootstrap_expires_at: null,
    bootstrap_used_at: null,
  });

  console.log(out.join('\n'));
  const pass = out.filter((l) => l.startsWith('PASS')).length;
  console.log(`\n结果：${pass}/${out.length} 通过`);
  if (pass !== out.length) process.exitCode = 1;
}

main().catch((e) => {
  console.error(`[失败] ${String((e && e.message) || e)}`);
  process.exitCode = 1;
});
