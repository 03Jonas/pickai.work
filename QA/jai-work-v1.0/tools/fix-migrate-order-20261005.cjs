/** 修复：把客服字段迁移块前移到 upsertUser prepare 之前 */
const fs = require('fs');
const p = 'D:/Work/WorkBuddy/JAI work/jai-work-v1.0/server/db.cjs';
let s = fs.readFileSync(p, 'utf8');

const migStart = s.indexOf('// 客服字段迁移（2026-10-05，幂等）');
const migEnd = s.indexOf('// ---- 用户分组（user_groups');
if (migStart < 0 || migEnd < 0) { console.log('MIG MISSING'); process.exit(1); }
const block = s.slice(migStart, migEnd);
s = s.slice(0, migStart) + s.slice(migEnd);

const anchor = 'const upsertUser = db.prepare(';
if (!s.includes(anchor)) { console.log('ANCHOR MISSING'); process.exit(1); }
s = s.replace(anchor, block + anchor);

fs.writeFileSync(p, s);
console.log('迁移块已前移');
