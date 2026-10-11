/** 修复：useConfirm 确认弹窗未渲染 → 删除/确认类操作点击"没反应"（2026-10-11）
 *  WordsPage / MailPage：解构了 confirmDialog 但从未渲染进 JSX → confirm() 的 Promise 永远挂起。
 *  UsersPage：连解构行都丢了（import 死代码），delGroup 引用未定义的 confirm → 直接抛错。
 */
const fs = require('fs');
const path = require('path');
const pages = path.join(__dirname, '..', '..', '..', 'jai-work-v1.0', 'console', 'src', 'pages');
const p = (file) => path.join(pages, file);
let step = 0;
const done = (m) => console.log('  ✓ ' + (++step) + '. ' + m);

function renderConfirm(file) {
  let s = fs.readFileSync(p(file), 'utf8');
  if (s.includes('{confirmDialog}')) { console.log('· ' + file + ' 已渲染，跳过'); return; }
  const tail = '    </Box>\n  );\n}';
  const i = s.lastIndexOf(tail);
  if (i < 0) { console.log('✗ ' + file + ' 尾部锚点缺失'); process.exit(1); }
  s = s.slice(0, i) + '      {confirmDialog}\n' + s.slice(i);
  fs.writeFileSync(p(file), s);
  done(file + '：渲染 {confirmDialog}');
}

// ① WordsPage
renderConfirm('WordsPage.jsx');

// ② MailPage
renderConfirm('MailPage.jsx');

// ③ UsersPage：补解构行 + 渲染
{
  let s = fs.readFileSync(p('UsersPage.jsx'), 'utf8');
  if (!s.includes('[confirmDialog, confirm]')) {
    const anchor = '  const delGroup = async (g) => {';
    if (!s.includes(anchor)) { console.log('✗ UsersPage 解构锚点缺失'); process.exit(1); }
    s = s.replace(anchor, "  const [confirmDialog, confirm] = useConfirm();\n\n" + anchor);
  }
  fs.writeFileSync(p('UsersPage.jsx'), s);
  done('UsersPage.jsx：补解构行');
  renderConfirm('UsersPage.jsx');
}

console.log('\n三页修复完成');
