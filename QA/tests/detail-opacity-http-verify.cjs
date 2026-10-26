/**
 * pickai.work · 首页右栏不透明度 · HTTP 端到端回归
 * 运行：node QA/tests/detail-opacity-http-verify.cjs（需业务后端已在 3101 运行）
 *
 * 覆盖 POST /api/me/background 的 detailOpacity 分支：
 *  1. 写入 35 → 返回 user.detailOpacity = '35'
 *  2. 越界 120 → 钳位到 '100'
 *  3. 不传该字段只改别的 → detailOpacity 不被清掉（字段不存在=不动）
 *  4. null → 清回默认（null）
 * 测试用户自建自删，不碰其他账号。
 */

const assert = require('node:assert');
const path = require('node:path');
const http = require('node:http');

const SRV = path.join(__dirname, '../../server');
const db = require(path.join(SRV, 'db.cjs'));
const auth = require(path.join(SRV, 'auth.cjs'));

const PORT = Number(process.env.JAI_SERVER_PORT || 3101);
const ID = `qa_detop_${Date.now().toString(36)}`;

function call(token, body) {
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify(body);
    const req = http.request({
      host: '127.0.0.1', port: PORT, path: '/api/me/background', method: 'POST',
      headers: {
        'content-type': 'application/json',
        'content-length': Buffer.byteLength(payload),
        authorization: `Bearer ${token}`,
      },
    }, (res) => {
      let raw = '';
      res.on('data', (c) => { raw += c; });
      res.on('end', () => {
        let json = null;
        try { json = JSON.parse(raw); } catch { /* 非 JSON 按错误处理 */ }
        resolve({ status: res.statusCode, json });
      });
    });
    req.on('error', reject);
    req.end(payload);
  });
}

(async () => {
  console.log('— 右栏不透明度 HTTP 回归 —');
  db.saveUser({
    id: ID, username: ID, password_hash: auth.hashPassword('Qa#123456'), role: 'user',
    status: 'active', created_at: new Date().toISOString(),
  });
  const token = auth.createToken(db.findUserById(ID), 'app');

  let r = await call(token, { detailOpacity: 35 });
  assert.strictEqual(r.status, 200, `写 35 失败：${JSON.stringify(r.json)}`);
  assert.strictEqual(r.json.user.detailOpacity, '35', '写 35 后返回不是 35');
  console.log('✓ detailOpacity=35 落库并回传');

  r = await call(token, { detailOpacity: 120 });
  assert.strictEqual(r.json.user.detailOpacity, '100', '120 未被钳位到 100');
  console.log('✓ 越界 120 → 钳位 100');

  await call(token, { detailOpacity: 35 });
  r = await call(token, { barOpacity: 70 });
  assert.strictEqual(r.json.user.detailOpacity, '35', '只改前两栏字段时 detailOpacity 被清掉了');
  console.log('✓ 字段不存在=不动（只改 barOpacity 不影响 detailOpacity）');

  r = await call(token, { detailOpacity: null });
  assert.strictEqual(r.json.user.detailOpacity, null, 'null 未清回默认');
  console.log('✓ null → 恢复默认（null，前端回落 100% 不透明）');

  const { DatabaseSync } = require('node:sqlite');
  try {
    const raw = new DatabaseSync(path.join(__dirname, '../../server/data/jai-work.db'));
    raw.exec('PRAGMA busy_timeout = 5000'); // 后端进程也在用同一库（WAL）→ 等锁而非直接报错
    raw.prepare('DELETE FROM users WHERE id = ?').run(ID);
    raw.close();
    console.log('✓ 测试用户已清理');
  } catch (e) {
    console.log(`! 测试用户清理失败（可手动删 ${ID}）：${e.message}`);
  }
  console.log('✅ 全部通过');
})().catch((e) => { console.error('❌', e.message); process.exit(1); });
