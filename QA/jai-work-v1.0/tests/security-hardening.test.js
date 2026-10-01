/**
 * JAI-work · 安全加固回归（2026-10-01 · P1 批）
 * 覆盖安全审计的 7 项整改：
 *   H-6  生产环境禁用默认管理员口令
 *   H-7  数据目录权限收紧（Linux chmod 0600）
 *   C-3  平台兜底 Key 加密落库
 *   H-2  禁止 SVG 上传 + 静态响应安全头
 *   H-3  产物预览 iframe 加 sandbox
 *   H-4  用户可控 apiBase 的出站 SSRF 守卫
 *   H-5  Nginx 请求体大小限制
 *
 * 运行：node QA/jai-work-v1.0/tests/security-hardening.test.js（自包含，不依赖 dev server）
 * 收尾：删除测试写入的 model_configs 行与上传文件。
 */

const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..', '..', 'jai-work-v1.0');
const SRV = path.join(ROOT, 'server');
const db = require(path.join(SRV, 'db.cjs'));
const auth = require(path.join(SRV, 'auth.cjs'));
const admin = require(path.join(SRV, 'admin-api.cjs'));
const adminB = require(path.join(SRV, 'admin-b.cjs'));
const harden = require(path.join(SRV, 'harden.cjs'));
const outbound = require(path.join(SRV, 'outbound.cjs'));

const TS = Date.now().toString(36);
let pass = 0;
let fail = 0;

async function check(name, fn) {
  try {
    await fn();
    console.log(`  ✅ ${name}`);
    pass++;
  } catch (e) {
    console.log(`  ❌ ${name}\n     ${e.message}`);
    fail++;
  }
}

const createdModels = [];
const createdFiles = [];

(async () => {
  console.log('— 安全加固回归（P1 批）—\n');

  // ---------------- H-6 ----------------
  console.log('== H-6 生产环境禁用默认口令 ==');
  await check('生产模式未设 JAI_ADMIN_PASS → 随机强口令（非 <weak-default-pwd>）', () => {
    const r = auth.resolveSeedPassword({ isProd: true });
    assert.notStrictEqual(r.password, '<weak-default-pwd>');
    assert.strictEqual(r.generated, true);
    assert.ok(r.password.length >= 16, `口令应足够长，实际 ${r.password.length}`);
  });
  await check('两次随机口令不相同', () => {
    assert.notStrictEqual(
      auth.resolveSeedPassword({ isProd: true }).password,
      auth.resolveSeedPassword({ isProd: true }).password,
    );
  });
  await check('显式设置 JAI_ADMIN_PASS → 原样使用且不标记生成', () => {
    const r = auth.resolveSeedPassword({ isProd: true, envPass: 'MyStrongPass123' });
    assert.strictEqual(r.password, 'MyStrongPass123');
    assert.strictEqual(r.generated, false);
  });
  await check('开发模式仍回落 <weak-default-pwd>（本地联调）', () => {
    const r = auth.resolveSeedPassword({ isProd: false });
    assert.strictEqual(r.password, '<weak-default-pwd>');
    assert.strictEqual(r.generated, false);
  });

  // ---------------- H-7 ----------------
  console.log('\n== H-7 数据目录权限收紧 ==');
  await check('hardenDataDir 已导出且可调用', () => {
    assert.strictEqual(typeof harden.hardenDataDir, 'function');
    const r = harden.hardenDataDir(path.join(SRV, 'data'));
    if (process.platform !== 'linux') assert.strictEqual(r.ok, false, '非 Linux 应跳过');
    else assert.strictEqual(r.ok, true);
  });
  await check('敏感文件清单含 .secret 与 DB/WAL/SHM', () => {
    for (const f of ['.secret', 'jai-work.db', 'jai-work.db-wal', 'jai-work.db-shm']) {
      assert.ok(harden.SENSITIVE.includes(f), `应包含 ${f}`);
    }
  });

  // ---------------- C-3 ----------------
  console.log('\n== C-3 平台兜底 Key 加密落库 ==');
  const MID = `m_qa_sec_${TS}`;
  const PLAIN = 'sk-test-abcdef1234567890';
  await check('saveModel 落库为密文（enc:v1: 前缀）', () => {
    db.saveModel({
      id: MID, provider: 'custom', model: 'qa-model', display_name: 'QA 模型',
      api_base: 'https://api.example.com/v1', api_key: PLAIN,
    });
    createdModels.push(MID);
    const raw = db.db.prepare('SELECT api_key FROM model_configs WHERE id = ?').get(MID);
    assert.ok(String(raw.api_key).startsWith('enc:v1:'), `库内应为密文，实际 ${String(raw.api_key).slice(0, 12)}`);
  });
  await check('findModel / listModels 读出为明文（对上层透明）', () => {
    assert.strictEqual(db.findModel(MID).api_key, PLAIN);
    const one = db.listModels().find((m) => m.id === MID);
    assert.strictEqual(one.api_key, PLAIN);
  });
  await check('publicModel 对外只给掩码，不泄露完整 Key', () => {
    const masked = db.publicModel(db.findModel(MID)).api_key;
    assert.ok(!String(masked).includes('abcdef1234567890'), `掩码不应含完整 Key：${masked}`);
    assert.ok(String(masked).includes('***'), `应为掩码格式：${masked}`);
  });
  await check('中台编辑回传掩码 → 不覆盖真实 Key（配套加固）', () => {
    const masked = db.publicModel(db.findModel(MID)).api_key;
    const r = adminB.saveModel({ id: MID, provider: 'custom', model: 'qa-model-2', api_key: masked });
    assert.strictEqual(r.ok, true, JSON.stringify(r));
    assert.strictEqual(db.findModel(MID).api_key, PLAIN, '掩码不得被当成新 Key 存库');
  });
  await check('存量明文 Key 读取兼容（无需迁移）', () => {
    const rawId = `m_qa_plain_${TS}`;
    createdModels.push(rawId);
    // 直接写入明文（模拟修复前的老数据）
    db.db.prepare(`INSERT OR REPLACE INTO model_configs (id, provider, model, api_key, is_default, status, created_at, updated_at)
                   VALUES (?, 'custom', 'legacy', 'sk-legacy-plain-key', 0, 'active', ?, ?)`)
      .run(rawId, new Date().toISOString(), new Date().toISOString());
    assert.strictEqual(db.findModel(rawId).api_key, 'sk-legacy-plain-key');
  });

  // ---------------- H-2 ----------------
  console.log('\n== H-2 SVG 上传禁用 ==');
  await check('SVG data URL 被拒绝', () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>').toString('base64');
    const r = admin.uploadBrandImage(`data:image/svg+xml;base64,${svg}`, 'qa');
    assert.strictEqual(r.ok, false, 'SVG 必须被拒');
    assert.ok(String(r.error).includes('SVG'), `错误提示应说明原因：${r.error}`);
  });
  await check('PNG data URL 正常通过（不影响既有功能）', () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).toString('base64');
    const r = admin.uploadBrandImage(`data:image/png;base64,${png}`, 'qa');
    assert.strictEqual(r.ok, true, JSON.stringify(r));
    const file = String(r.url).split('/').pop();
    createdFiles.push(path.join(SRV, 'data', 'uploads', file));
  });

  // ---------------- H-3 ----------------
  console.log('\n== H-3 预览 iframe 沙箱 ==');
  await check('BuildPage 预览 iframe 带 sandbox 且未开放顶层导航', () => {
    const src = fs.readFileSync(path.join(ROOT, 'app', 'src', 'pages', 'BuildPage.jsx'), 'utf8');
    const m = /sandbox="([^"]*)"/.exec(src);
    assert.ok(m, 'iframe 应带 sandbox 属性');
    const tokens = m[1].split(/\s+/);
    assert.ok(tokens.includes('allow-scripts'), `应保留脚本能力（预览不失真）：${m[1]}`);
    assert.ok(!tokens.includes('allow-top-navigation'), `不应开放 allow-top-navigation：${m[1]}`);
    assert.ok(!tokens.includes('allow-top-navigation-by-user-activation'), '不应开放顶层导航（含用户触发）');
  });

  // ---------------- H-4 ----------------
  console.log('\n== H-4 出站 SSRF 守卫 ==');
  const BLOCKED = [
    'http://127.0.0.1/v1',
    'http://localhost/v1',
    'http://10.0.0.5/v1',
    'http://192.168.1.10/v1',
    'http://172.16.3.4/v1',
    'http://169.254.169.254/latest/meta-data',
    'http://100.64.1.1/v1',
    'http://[::1]/v1',
    'http://foo.internal/v1',
    'http://bar.local/v1',
  ];
  for (const u of BLOCKED) {
    await check(`拒绝内网/保留地址：${u}`, async () => {
      const r = await outbound.assertPublicUrl(u);
      assert.strictEqual(r.ok, false, '应被拒绝');
      assert.ok(r.error, '应给出错误说明');
    });
  }
  await check('放行公网 IP 地址', async () => {
    const r = await outbound.assertPublicUrl('https://1.1.1.1/v1');
    assert.strictEqual(r.ok, true, JSON.stringify(r));
  });
  await check('拒绝非 http(s) 协议', async () => {
    const r = await outbound.assertPublicUrl('file:///etc/passwd');
    assert.strictEqual(r.ok, false);
  });
  await check('同步版 isBlockedUrlSync 与异步版一致（字面量）', () => {
    assert.strictEqual(outbound.isBlockedUrlSync('http://127.0.0.1/v1'), true);
    assert.strictEqual(outbound.isBlockedUrlSync('http://169.254.169.254/x'), true);
    assert.strictEqual(outbound.isBlockedUrlSync('http://foo.local/v1'), true);
    assert.strictEqual(outbound.isBlockedUrlSync('https://1.1.1.1/v1'), false);
  });
  await check('byok.verifyKey 对注入 fetch 的环境不拦截（测试友好）', async () => {
    const byok = require(path.join(SRV, 'byok.cjs'));
    // 注入假 fetch → 跳过守卫（受控环境）；断言不会因守卫而返回 400
    const fake = async () => ({ ok: true, status: 200, json: async () => ({}) });
    const r = await byok.verifyKey(
      { provider: 'custom', model: 'm', apiKey: 'k', apiBase: 'http://127.0.0.1:9/v1' },
      fake,
    );
    assert.strictEqual(r.ok, true, JSON.stringify(r));
  });

  // ---------------- H-5 ----------------
  console.log('\n== H-5 Nginx 请求体大小限制 ==');
  await check('Nginx 配置含 client_max_body_size（默认 1m 会导致上传 413）', () => {
    const conf = fs.readFileSync(path.join(__dirname, '..', '..', '..', '.tools', 'deploy-ubuntu', 'nginx-jai-work.conf'), 'utf8');
    assert.ok(/client_max_body_size\s+\d+m;/.test(conf), '应配置 client_max_body_size');
    assert.ok(/limit_req\s+zone=jai_api/.test(conf), '应保留 H-1 的限流兜底');
    assert.ok(/X-Forwarded-For\s+\$remote_addr/.test(conf), '应保留 H-1 的覆盖式 XFF');
  });

  // ---- 清理 ----
  try {
    for (const id of createdModels) db.db.prepare('DELETE FROM model_configs WHERE id = ?').run(id);
    for (const f of createdFiles) { try { fs.rmSync(f, { force: true }); } catch { /* ignore */ } }
  } catch (e) {
    console.log(`  ⚠️ 清理告警：${e.message}`);
  }

  console.log(`\n${fail === 0 ? '✅ 全部通过' : '❌ 有失败'} · ${pass} passed, ${fail} failed`);
  process.exit(fail === 0 ? 0 : 1);
})().catch((e) => {
  console.error('\n❌ 测试异常：', e);
  process.exit(1);
});
