/**
 * pickai.work · QA「生产库配置表」快照工具
 *
 * 为什么需要：QA 测试与 jai-work 服务共用同一个 server/data/jai-work.db。
 * 测试清理若直接 DELETE 配置表（brand_settings / menu_settings / mail_settings …），
 * 会把真实环境里用户在界面上保存过的配置一起抹掉。
 *
 * 2026-09-30 事故：users-background 测试的 cleanup 执行
 *   DELETE FROM brand_settings WHERE key IN ('app_default_bg', 'app_default_bg_opacity')
 * 删掉了用户在中台「品牌管理 → 用户端」设置的默认背景图，
 * 表现为「昨晚设好的默认背景图，今天不见了」。
 *
 * 正确姿势：测试开始前 snapshot() 记录原值，结束时 restore() 还原，全程不删他人数据。
 * table / where 由调用方硬编码（不来自外部输入），不存在注入面。
 */

/** 快照表内符合条件的行（where 省略 = 整表） */
function snapshot(db, table, where = '', params = []) {
  const sql = where ? `SELECT * FROM ${table} WHERE ${where}` : `SELECT * FROM ${table}`;
  return db.prepare(sql).all(...params);
}

/** 还原：先清掉同条件的行，再把快照写回（列名取自快照首行，支持任意表结构） */
function restore(db, table, rows, where = '', params = []) {
  if (where) db.prepare(`DELETE FROM ${table} WHERE ${where}`).run(...params);
  else db.prepare(`DELETE FROM ${table}`).run();
  if (!rows || !rows.length) return;
  const cols = Object.keys(rows[0]);
  const st = db.prepare(
    `INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`,
  );
  for (const r of rows) st.run(...cols.map((c) => r[c]));
}

module.exports = { snapshot, restore };
