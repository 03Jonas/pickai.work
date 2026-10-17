/**
 * pickai.work V2.2 · 品牌图「随配置下发到实例本地」回归脚本 —— 可复跑、**完全隔离**
 *
 * 背景（2026-10-17 新服务器实测）：实例中台 Logo 图裂。根因是品牌图下发的是**终端绝对地址** ——
 *   ① 终端漏配 `JAI_TERM_PUBLIC_URL` → 回环地址（指向客户端自己 + 混合内容被阻断）；
 *   ② 配了正确域名 → 跨域，被实例站点 CSP `img-src 'self'` 拦。
 * 根治：图**复制到实例本地** + 下发**相对路径** `/api/uploads/<file>`（走实例自己的 origin）。
 *
 * 覆盖：
 *   · 引用归一化 `normalizeUploadRef`：相对 / 终端域名绝对 / 回环绝对 → 相对；外链与 svg → 原样
 *   · 文件同步 `syncBrandImages`：首次复制、二次幂等跳过、源缺失记 missing、内置 assets 跳过
 *   · **端到端**：`buildConfigPayload().brand` 的图片字段必须是**相对路径**（不再被转绝对地址）
 *   · `ensureBrandAssets()` 幂等补齐
 *
 * 运行：node QA/terminal/tests/brand-assets-verify.cjs
 *
 * ⚠️ **数据隔离**：`JAI_DATA_DIR` / `JAI_INSTANCES_ROOT` 在 require **之前**指向临时目录，
 *    绝不污染真实 `term.db` 与 `term-server/instances/`（硬规范：环境变量必须先于 require 设置）。
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..', '..');
const TERM_DIR = path.join(ROOT, 'term-server');

// ---- 隔离：临时数据目录（必须早于任何 term-server 模块的 require）----
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'jai-brand-assets-'));
process.env.JAI_DATA_DIR = path.join(TMP, 'termdata');
process.env.JAI_INSTANCES_ROOT = path.join(TMP, 'instances');
process.env.NODE_ENV = 'test';
process.env.JAI_TERM_PUBLIC_URL = '';           // 刻意不配 → 复现「回环兜底」场景
fs.mkdirSync(path.join(process.env.JAI_DATA_DIR, 'uploads'), { recursive: true });
fs.mkdirSync(process.env.JAI_INSTANCES_ROOT, { recursive: true });

const brandAssets = require(path.join(TERM_DIR, 'brand-assets.cjs'));
const db = require(path.join(TERM_DIR, 'db.cjs'));
const termApi = require(path.join(TERM_DIR, 'term-api.cjs'));
const { pathsOf } = require(path.join(TERM_DIR, 'drivers', 'runtime-paths.cjs'));

let pass = 0;
const fails = [];
function ok(cond, msg) {
  if (cond) { pass += 1; console.log('  \u2713 ' + msg); } else { fails.push(msg); console.log('  \u2717 ' + msg); }
}

const INST = 'inst-0001';
const SRC = '/api/uploads/brand-probe-aaaa.png';

function dataUploads(instId) {
  return path.join(pathsOf(instId).dataDir, 'uploads');
}

function main() {
  console.log('\n[1] 引用归一化 normalizeUploadRef');
  ok(brandAssets.normalizeUploadRef('/api/uploads/a.png') === '/api/uploads/a.png', '相对路径 → 原样');
  ok(brandAssets.normalizeUploadRef('https://os.pickai.work/api/uploads/a.png') === '/api/uploads/a.png', '终端域名绝对地址 → 相对');
  ok(brandAssets.normalizeUploadRef('http://127.0.0.1:3200/api/uploads/a.png') === '/api/uploads/a.png', '回环绝对地址 → 相对（历史脏数据）');
  ok(brandAssets.normalizeUploadRef('https://demo.pickai.work/api/uploads/a.jpg') === '/api/uploads/a.jpg', '任意 host 绝对地址 → 相对');
  ok(brandAssets.normalizeUploadRef('https://cdn.example.com/a.png') === 'https://cdn.example.com/a.png', '外链图床 → 原样');
  ok(brandAssets.normalizeUploadRef('https://x.com/api/uploads/a.svg') === 'https://x.com/api/uploads/a.svg', 'svg 不在白名单 → 原样');
  ok(brandAssets.normalizeUploadRef('https://x.com/api/uploads/A.PNG') === '/api/uploads/A.PNG', '扩展名大小写不敏感');
  ok(brandAssets.normalizeUploadRef('') === '' && brandAssets.normalizeUploadRef(null) === null, '空值原样返回');
  ok(brandAssets.normalizeUploadRef('/api/uploads/../etc/passwd') === '/api/uploads/../etc/passwd', '穿越型字符串不被识别为引用');
  ok(brandAssets.uploadFileOf(SRC) === 'brand-probe-aaaa.png', 'uploadFileOf 取到文件名');
  ok(brandAssets.isUploadRef(SRC) === true && brandAssets.isUploadRef('x.png') === false, 'isUploadRef 判定');

  console.log('\n[2] 文件同步 syncBrandImages');
  fs.writeFileSync(path.join(process.env.JAI_DATA_DIR, 'uploads', 'brand-probe-aaaa.png'), 'PNGDATA');
  const r1 = brandAssets.syncBrandImages(INST, [SRC]);
  ok(r1.copied.length === 1 && r1.copied[0] === 'brand-probe-aaaa.png', '首次同步：文件被复制');
  ok(fs.existsSync(path.join(dataUploads(INST), 'brand-probe-aaaa.png')), '落点 = <instances>/<id>/data/uploads/');

  const r2 = brandAssets.syncBrandImages(INST, [SRC]);
  ok(r2.copied.length === 0 && r2.skipped.length === 1, '二次同步：幂等跳过（同名同大小）');

  const r3 = brandAssets.syncBrandImages(INST, ['/api/uploads/brand-nope-bbbb.png']);
  ok(r3.missing.length === 1 && r3.copied.length === 0, '源缺失 → 记入 missing，不抛错');

  const hasBuiltin = fs.existsSync(path.join(ROOT, 'bg', 'logo.png'));
  if (hasBuiltin) {
    const r4 = brandAssets.syncBrandImages(INST, ['/api/uploads/logo.png']);
    ok(r4.skipped.length === 1 && r4.copied.length === 0, '内置默认资源（仓库 bg/，实例已可读）→ 跳过，不产生冗余');
  } else {
    console.log('  - 跳过「内置默认资源」断言（bg/logo.png 不存在）');
  }
  ok(brandAssets.syncBrandImages('', [SRC]).copied.length === 0, '空实例 id → 不写入任何文件');
  ok(brandAssets.syncBrandImages(INST, []).total === 0, '空引用 → 安全返回');
  ok(brandAssets.syncBrandImages(INST, [SRC, SRC, null]).total === 1, '引用去重 + 忽略空值');

  console.log('\n[2b] 清理历史品牌图（prune：只保留当前引用的那一份）');
  const termUploads = path.join(process.env.JAI_DATA_DIR, 'uploads');
  const instUploads = dataUploads(INST);
  // 终端侧：一张仍被引用、一张已被淘汰
  fs.writeFileSync(path.join(termUploads, 'brand-keep-1111.png'), 'KEEP');
  fs.writeFileSync(path.join(termUploads, 'brand-stale-2222.png'), 'STALE');
  // 实例侧：两张都曾推送过去 + 一张实例自己上传的（终端侧没有）
  fs.mkdirSync(instUploads, { recursive: true });
  fs.writeFileSync(path.join(instUploads, 'brand-keep-1111.png'), 'KEEP');
  fs.writeFileSync(path.join(instUploads, 'brand-stale-2222.png'), 'STALE');
  fs.writeFileSync(path.join(instUploads, 'brand-local-3333.png'), 'LOCAL');

  const noPrune = brandAssets.syncBrandImages(INST, ['/api/uploads/brand-keep-1111.png']);
  ok(noPrune.pruned.length === 0 && fs.existsSync(path.join(instUploads, 'brand-stale-2222.png')), '默认不清理（prune 必须显式开启）');

  const pr = brandAssets.syncBrandImages(INST, ['/api/uploads/brand-keep-1111.png'], { prune: true });
  ok(pr.pruned.includes('brand-stale-2222.png'), '★ 终端已不再引用的旧图被删掉');
  ok(fs.existsSync(path.join(instUploads, 'brand-keep-1111.png')), '当前引用的图保留');
  ok(fs.existsSync(path.join(instUploads, 'brand-local-3333.png')), '★ 实例自己上传的图**不**被误删（终端无同名）');
  ok(!fs.existsSync(path.join(instUploads, 'brand-stale-2222.png')), '旧图确已从实例本地消失');

  console.log('\n[2c] prune 的 keep 全集必须含**邮件图**（★ 防误删 —— 2026-10-17 实测踩到过）');
  fs.writeFileSync(path.join(termUploads, 'brand-mail-4444.jpg'), 'MAIL');   // 终端有（= 是终端推的）
  fs.writeFileSync(path.join(termUploads, 'brand-old-5555.png'), 'OLD');     // 终端有但已废弃
  fs.mkdirSync(instUploads, { recursive: true });
  fs.writeFileSync(path.join(instUploads, 'brand-mail-4444.jpg'), 'MAIL');
  fs.writeFileSync(path.join(instUploads, 'brand-old-5555.png'), 'OLD');
  db.setMailSetting('mail_banner_url', '/api/uploads/brand-mail-4444.jpg');

  termApi.syncInstanceBrandAssets(INST);
  ok(fs.existsSync(path.join(instUploads, 'brand-mail-4444.jpg')), '★ 邮件 Banner 图**不**被误删（keep 集合含邮件图）');
  ok(!fs.existsSync(path.join(instUploads, 'brand-old-5555.png')), '已废弃的旧图仍被清理');

  console.log('\n[3] 端到端：期望配置里的品牌图必须是相对路径');
  db.setBrandDefault('console_logo', '/api/uploads/brand-probe-aaaa.png');
  db.setBrandDefault('console_login_bg', 'http://127.0.0.1:3200/api/uploads/brand-probe-aaaa.png');
  db.setBrandDefault('app_logo', 'https://cdn.example.com/external.png');
  const inst = {
    id: INST, name: 'T', slug: 'probe', app_port: 4101, console_port: 4201, server_port: 4301,
    menu_keys: '[]', package_id: null, grace_days: 7,
  };
  const payload = termApi.buildConfigPayload(inst);
  ok(payload.brand.console_logo === '/api/uploads/brand-probe-aaaa.png', '相对路径保持相对');
  ok(payload.brand.console_login_bg === '/api/uploads/brand-probe-aaaa.png', '回环绝对地址被归一为相对（不再写回环）');
  ok(payload.brand.app_logo === 'https://cdn.example.com/external.png', '外链图床原样下发');
  ok(!/127\.0\.0\.1/.test(JSON.stringify(payload.brand)), '★ 期望配置里不含任何回环地址');
  ok(termApi.brandImageRefs().length >= 1, 'brandImageRefs() 能收集到图片引用');

  console.log('\n[4] ensureBrandAssets 启动补齐（幂等）');
  db.saveInstance({
    id: INST, name: 'T2', status: 'draft', app_port: 4101, console_port: 4201, server_port: 4301,
    created_at: new Date().toISOString(),
  });
  fs.rmSync(dataUploads(INST), { recursive: true, force: true });
  const e1 = termApi.ensureBrandAssets();
  ok(e1.instances === 1 && e1.copied >= 1, `首次补齐复制了文件（instances=${e1.instances} copied=${e1.copied}）`);
  const e2 = termApi.ensureBrandAssets();
  ok(e2.copied === 0, '再次补齐：无复制（幂等）');
  ok(JSON.stringify(e1.missing) === '[]', '补齐过程无缺失告警');

  console.log(`\n===== ${pass} passed, ${fails.length} failed =====`);
  if (fails.length) { for (const f of fails) console.log('  FAIL: ' + f); }

  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch { /* 忽略 */ }
  process.exit(fails.length ? 1 : 0);
}

main();
