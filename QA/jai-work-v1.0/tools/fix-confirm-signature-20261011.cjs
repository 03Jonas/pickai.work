/** 补：ModelsPage confirm 升对象式 + 简化 hook 兼容写法 */
const fs = require('fs');
const path = require('path');
// 相对本脚本定位项目根（禁绝对路径）：QA/jai-work-v1.0/tools/ → ../../../jai-work-v1.0/
const root = path.resolve(__dirname, '../../../jai-work-v1.0') + '/';
let step = 0;
const done = (m) => console.log('  ✓ ' + (++step) + '. ' + m);

// ① ModelsPage
{
  const f = root + 'console/src/pages/ModelsPage.jsx';
  let s = fs.readFileSync(f, 'utf8');
  const oldStr = "if (!(await confirm(t('models_del_confirm', { model: `${m.provider}/${m.model}` })))) return;";
  if (s.includes(oldStr)) {
    s = s.replace(oldStr, "if (!(await confirm({ title: t('delete'), message: t('models_del_confirm', { model: `${m.provider}/${m.model}` }), danger: true }))) return;");
    fs.writeFileSync(f, s);
    done('ModelsPage：confirm 升对象式（title + danger）');
  } else done('ModelsPage：已是对象式或锚点不同，跳过');
}

// ② 简化 hook 兼容写法（可读性）
{
  const f = root + 'shared/components/ConfirmDialog.jsx';
  let s = fs.readFileSync(f, 'utf8');
  const oldStr = [
    '  // 兼容两种调用：对象 { title, message, danger, confirmLabel } 或纯字符串消息（2026-10-11：',
    '  // 早前调用方多传字符串，展开后 title/message 均为空 → 弹窗空白，故在此归一化）',
    "  const confirm = (opts) => new Promise((resolve) => setState(",
    "    (typeof opts === 'string' ? { message: opts } : { ...(opts || {}) }).message !== undefined",
    "      ? (typeof opts === 'string' ? { message: opts, resolve } : { ...opts, resolve })",
    '      : { ...(opts || {}), resolve }));',
  ].join('\n');
  const newStr = [
    '  // 兼容两种调用：对象 { title, message, danger, confirmLabel } 或纯字符串消息（2026-10-11：',
    '  // 早前调用方多传字符串，展开后 title/message 均为空 → 弹窗空白，故在此归一化）',
    "  const confirm = (opts) => new Promise((resolve) => setState(",
    "    typeof opts === 'string' ? { message: opts, resolve } : { ...(opts || {}), resolve }));",
  ].join('\n');
  if (!s.includes(oldStr)) { console.log('✗ hook 简化锚点缺失'); process.exit(1); }
  s = s.replace(oldStr, newStr);
  fs.writeFileSync(f, s);
  done('ConfirmDialog：hook 兼容写法已简化');
}
