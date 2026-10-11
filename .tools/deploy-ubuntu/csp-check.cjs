// 校验 nginx CSP 里的「内联脚本 sha256 白名单」是否与当前前端产物一致
//
// 为什么需要它：两端 index.html 各有 1 段内联启动兜底脚本，CSP 用其 sha256 精确放行
// （不放开 'unsafe-inline'）。一旦 index.html 的内联脚本被改动而没同步重算 hash，
// 该脚本会被浏览器拦截 —— 表现为启动失败时看不到错误码提示页（主功能不受影响，主脚本是外链）。
// 本脚本**只读比对**，不改任何文件，用于构建后/上传前自查。
//
// 用法：node .tools/deploy-ubuntu/csp-check.cjs [nginx 配置文件]
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = path.resolve(__dirname, '..', '..'); // 仓库根
const CONF = process.argv[2] || path.join(__dirname, 'nginx-jai-work-ip-ssl.conf');

const TARGETS = [
  ['用户端', path.join(ROOT, 'jai-work-v1.0', 'app', 'dist', 'index.html')],
  ['中台', path.join(ROOT, 'jai-work-v1.0', 'console', 'dist', 'index.html')],
];

/** 提取文件里所有「非外链」内联 <script> 的 sha256（与 hash-csp.cjs 同一算法） */
function inlineHashes(file) {
  const html = fs.readFileSync(file, 'utf8');
  const re = /<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g;
  const out = [];
  let m;
  while ((m = re.exec(html))) {
    out.push(crypto.createHash('sha256').update(m[1], 'utf8').digest('base64'));
  }
  return out;
}

if (!fs.existsSync(CONF)) {
  console.error(`[ERROR] 找不到 nginx 配置：${CONF}`);
  process.exit(2);
}

const inConf = new Set([...fs.readFileSync(CONF, 'utf8').matchAll(/'sha256-([^']+)'/g)].map((m) => m[1]));
if (inConf.size === 0) {
  console.error(`[ERROR] ${path.basename(CONF)} 里没有找到任何 'sha256-...' —— 该配置可能未启用 CSP。`);
  process.exit(2);
}

let missing = 0;
let checked = 0;
for (const [name, file] of TARGETS) {
  if (!fs.existsSync(file)) {
    console.log(`[SKIP] ${name} 产物不存在（未构建）：${path.relative(ROOT, file)}`);
    continue;
  }
  for (const hash of inlineHashes(file)) {
    checked++;
    const ok = inConf.has(hash);
    if (!ok) missing++;
    console.log(`[${ok ? 'OK' : 'FAIL'}] ${name} 'sha256-${hash}'`);
  }
}

if (checked === 0) {
  console.log('[WARN] 未检查到任何内联脚本 —— 请先构建两端前端产物。');
  process.exit(0);
}

if (missing) {
  console.log('');
  console.log(`[FAIL] 有 ${missing} 个内联脚本 hash 不在 CSP 白名单内 → 该脚本会被浏览器拦截`);
  console.log('       （仅影响启动失败的兜底提示页，主功能不受影响）。');
  console.log('   修复：node .tools/deploy-ubuntu/hash-csp.cjs jai-work-v1.0/app/dist/index.html jai-work-v1.0/console/dist/index.html');
  console.log('         把输出替换 nginx 配置 Content-Security-Policy 的 script-src hash，并**同步三处**：');
  console.log('         本地模板 .tools/deploy-ubuntu/nginx-jai-work-ip-ssl.conf / 服务器源 /opt/jai-work/jai-work.conf / 线上 /etc/nginx/sites-available/jai-work');
  process.exit(1);
}

console.log('\n[OK] 两端内联脚本 hash 均在 CSP 白名单内');
