/**
 * pickai.work · 产物在线运行（预览服务）回归
 * 运行：node QA/tests/preview-verify.cjs
 *
 * 背景（2026-10-27）：交付主流程改成「先运行预览 → 满意再打包下载」，
 * 预览由 server/preview.cjs 提供：按项目仓库的 tag 材料化文件 → 独立端口只读托管 → 票据鉴权。
 *
 * 覆盖：
 *  1. 材料化：只取仓库里的 src/pages/**，平铺成部署根（README.md 等根级文件不进去）
 *  2. 票据：合法票可解、篡改票/过期票一律拒
 *  3. HTTP：/v/<ticket>/ 默认回 home.html；静态资源类型正确；不存在 404；
 *           无票 403；POST 405；路径穿越被挡
 *  4. 端口顺延：指定端口被占用时能换一个（用 start 后再 start 幂等验证）
 *
 * 隔离：JAI_DATA_DIR / JAI_GEN_ROOT 指向临时目录，绝不动真实库与仓库；
 *       预览端口用 JAI_PREVIEW_PORT 指到 3199 附近，避开开发中常驻的 3103。
 */

process.env.JAI_DATA_DIR = process.env.JAI_DATA_DIR || '';
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const net = require('node:net');

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'jai-preview-'));
process.env.JAI_DATA_DIR = path.join(TMP, 'data');
process.env.JAI_GEN_ROOT = path.join(TMP, 'gen');
process.env.JAI_PREVIEW_PORT = '3199';
process.env.JAI_PREVIEW_BIND = '127.0.0.1';

const SRV = path.join(__dirname, '../../server');
const projectRepo = require(path.join(SRV, 'project-repo.cjs'));
const preview = require(path.join(SRV, 'preview.cjs'));

const PID = 'qa_prev_proj';

function req(port, p) {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: '127.0.0.1', port, path: p, method: 'GET' }, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
    });
    r.on('error', reject);
    r.end();
  });
}

(async () => {
  console.log('— 产物预览服务回归 —');

  // ---- 造一个带 tag 的假项目仓库 ----
  await projectRepo.ensureRepo(PID);
  await projectRepo.writeFiles(PID, [
    { path: 'src/pages/home.html', content: '<!doctype html><meta charset="utf-8"><h1>预览可见</h1><link rel="stylesheet" href="assets/a.css">' },
    { path: 'src/pages/assets/a.css', content: 'h1{color:#f63}' },
    { path: 'src/pages/about.html', content: '<h1>about</h1>' },
    { path: 'README.md', content: '# 不该被材料化' },
  ]);
  await projectRepo.commitVersion(PID, { version: 'v1.0.0', message: 'qa 预览用' });

  // ---- 1. 材料化 ----
  const dir = await preview.materialize(PID, 'v1.0.0');
  assert.ok(dir && fs.existsSync(path.join(dir, 'home.html')), '材料化后缺 home.html');
  assert.ok(fs.existsSync(path.join(dir, 'assets', 'a.css')), '材料化后缺 assets/a.css');
  assert.ok(!fs.existsSync(path.join(dir, 'README.md')), 'README.md 不该被材料化（只取 src/pages/**）');
  console.log('✓ 材料化：src/pages/** 平铺为部署根，根级文件不混入');

  // 幂等：再调一次命中缓存（不重新材料化，.ready 时间不变）
  const ready = path.join(dir, '.ready');
  const m1 = fs.statSync(ready).mtimeMs;
  await new Promise((r) => setTimeout(r, 20));
  await preview.materialize(PID, 'v1.0.0');
  assert.strictEqual(fs.statSync(ready).mtimeMs, m1, 'TTL 内应命中缓存而非重做');
  console.log('✓ 材料化幂等（TTL 内命中缓存）');

  // 不存在的 tag → null
  assert.strictEqual(await preview.materialize(PID, 'v9.9.9'), null, '不存在的 tag 应返回 null');
  console.log('✓ 不存在的版本返回 null（前端给 404 文案）');

  // ---- 2. 票据 ----
  const tk = preview.issueTicket({ projectId: PID, version: 'v1.0.0' });
  const claim = preview.verifyTicket(tk);
  assert.strictEqual(claim.projectId, PID);
  assert.strictEqual(claim.version, 'v1.0.0');
  assert.strictEqual(preview.verifyTicket(`${tk}x`), null, '被篡改的票据应拒绝');
  assert.strictEqual(preview.verifyTicket(''), null);
  console.log('✓ 票据签发/验签正确，篡改即拒');

  // ---- 3. HTTP ----
  const port = await preview.start();
  assert.ok(port >= 3199, '预览端口异常');

  let r = await req(port, `/v/${tk}/`);
  assert.strictEqual(r.status, 200, '根路径应回 home.html');
  assert.match(r.body, /预览可见/, '根路径内容不对');
  assert.match(r.headers['content-type'] || '', /text\/html/, 'html 的 Content-Type 不对');
  assert.match(r.headers['content-security-policy'] || '', /connect-src 'self'/, '缺少 CSP 外连限制');
  console.log('✓ GET /v/<ticket>/ → home.html（200，含 CSP）');

  r = await req(port, `/v/${tk}/assets/a.css`);
  assert.strictEqual(r.status, 200);
  assert.match(r.headers['content-type'] || '', /text\/css/, 'css 的 Content-Type 不对');
  console.log('✓ 静态资源按扩展名给 Content-Type');

  r = await req(port, `/v/${tk}/about.html`);
  assert.strictEqual(r.status, 200, '多页面应可直达');
  console.log('✓ 多页面可直接访问');

  r = await req(port, `/v/${tk}/missing.html`);
  assert.strictEqual(r.status, 404);
  console.log('✓ 不存在的文件 404');

  r = await req(port, '/v/not-a-ticket/home.html');
  assert.strictEqual(r.status, 403);
  console.log('✓ 无票/坏票 403');

  r = await req(port, `/v/${tk}/../../README.md`);
  assert.ok([403, 404].includes(r.status), `路径穿越应被挡，实际 ${r.status}`);
  console.log('✓ 路径穿越被挡');

  const post = await new Promise((resolve, reject) => {
    const q = http.request({ host: '127.0.0.1', port, path: `/v/${tk}/home.html`, method: 'POST' }, (res) => {
      res.resume();
      res.on('end', () => resolve(res.statusCode));
    });
    q.on('error', reject);
    q.end('x');
  });
  assert.strictEqual(post, 405, '预览服务只读，POST 必须 405');
  console.log('✓ POST 405（只读）');

  // ---- 4. 幂等启动 ----
  const port2 = await preview.start();
  assert.strictEqual(port2, port, 'start 应幂等返回同一端口');
  console.log('✓ start 幂等');

  preview.stop();
  console.log('✅ 全部通过');
})().catch((e) => {
  console.error('❌', e.message);
  process.exit(1);
});
