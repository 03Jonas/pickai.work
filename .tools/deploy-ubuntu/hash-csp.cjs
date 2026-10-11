// 计算 index.html 内联 <script> 的 CSP sha256（用于 script-src 精确放行，避免 unsafe-inline）
const fs = require('fs');
const crypto = require('crypto');
for (const f of process.argv.slice(2)) {
  const html = fs.readFileSync(f, 'utf8');
  const re = /<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g;
  let m, i = 0;
  while ((m = re.exec(html))) {
    const h = crypto.createHash('sha256').update(m[1], 'utf8').digest('base64');
    console.log(`${f}#${++i} len=${m[1].length}  'sha256-${h}'`);
  }
}
