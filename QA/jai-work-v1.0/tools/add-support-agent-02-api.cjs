/** 「是否为客服」+ 工单选客服 —— 后端接口层（2026-10-05） */
const fs = require('fs');
const ROOT = 'D:/Work/WorkBuddy/JAI work/jai-work-v1.0/server/';

// ========== 1) admin-api：账号 CRUD 支持 is_support / supportTypes ==========
const ap = ROOT + 'admin-api.cjs';
let a = fs.readFileSync(ap, 'utf8');
if (a.includes('SUPPORT_TYPES_ALL')) { console.log('admin-api 已改'); } else {
  const A1 = '/** 新增中台账号 {username, password, nickname?, permissions?} */';
  if (!a.includes(A1)) { console.log('A1 MISSING'); process.exit(1); }
  a = a.replace(A1, `/** 工单类型全集（与 db.TICKET_TYPES 同源；客服默认负责全部） */
const SUPPORT_TYPES_ALL = db.TICKET_TYPES;

/** 客服字段归一化：isSupport 布尔；types 白名单数组（勾满 = 全部 → 存 null，将来新增类型自动覆盖） */
function normalizeSupport(body, prev) {
  const isSupport = body.isSupport === undefined ? !!(prev && prev.is_support) : !!body.isSupport;
  let types = prev ? (prev.support_types || null) : null;
  if (body.supportTypes !== undefined) {
    const clean = (Array.isArray(body.supportTypes) ? body.supportTypes : [])
      .map(String).filter((x) => SUPPORT_TYPES_ALL.includes(x));
    types = clean.length && clean.length < SUPPORT_TYPES_ALL.length ? clean : null;
  }
  return { isSupport, types };
}

${A1}`);

  const A2 = `    created_at: new Date().toISOString(),
    menu_permissions: normalizePermissions(body.permissions),
  });`;
  if (!a.includes(A2)) { console.log('A2 MISSING'); process.exit(1); }
  a = a.replace(A2, `    created_at: new Date().toISOString(),
    menu_permissions: normalizePermissions(body.permissions),
    // 客服：新建时勾上则默认负责全部类型（未显式传 supportTypes 时）
    ...(() => {
      const sup = normalizeSupport(
        { isSupport: body.isSupport, supportTypes: body.supportTypes === undefined ? SUPPORT_TYPES_ALL : body.supportTypes },
        null,
      );
      return { is_support: sup.isSupport ? 1 : 0, support_types: sup.types };
    })(),
  });`);

  const A3 = `  if (body.permissions !== undefined) {
    patch.menu_permissions = normalizePermissions(body.permissions);
  }`;
  if (!a.includes(A3)) { console.log('A3 MISSING'); process.exit(1); }
  a = a.replace(A3, `${A3}
  if (body.isSupport !== undefined || body.supportTypes !== undefined) {
    const sup = normalizeSupport(body, target);
    patch.is_support = sup.isSupport ? 1 : 0;
    patch.support_types = sup.types;
  }`);

  fs.writeFileSync(ap, a);
  console.log('admin-api patched');
}

// ========== 2) db.cjs：tickets 加 support_id 列 ==========
const dbp = ROOT + 'db.cjs';
let d = fs.readFileSync(dbp, 'utf8');
if (d.includes("ADD COLUMN support_id")) { console.log('db.cjs 已改'); } else {
  // 2a) 建表
  const D1 = `    created_at       TEXT NOT NULL,
    updated_at       TEXT NOT NULL,
    handled_at       TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_tickets_user`;
  if (!d.includes(D1)) { console.log('D1 MISSING'); process.exit(1); }
  d = d.replace(D1, `    created_at       TEXT NOT NULL,
    updated_at       TEXT NOT NULL,
    handled_at       TEXT,
    support_id       TEXT                              -- 分配/选择的客服（users.id，中台 is_support 账号）
  );
  CREATE INDEX IF NOT EXISTS idx_tickets_user`);

  // 2b) 迁移（追加到已存在的客服字段迁移块内）
  const D2 = `  if (!cols.includes('support_types')) db.exec('ALTER TABLE users ADD COLUMN support_types TEXT');`;
  if (!d.includes(D2)) { console.log('D2 MISSING'); process.exit(1); }
  d = d.replace(D2, `${D2}
  const tcols = db.prepare('PRAGMA table_info(tickets)').all().map((c) => c.name);
  if (!tcols.includes('support_id')) db.exec('ALTER TABLE tickets ADD COLUMN support_id TEXT');`);

  fs.writeFileSync(dbp, d);
  console.log('db.cjs tickets 列已加');
}
