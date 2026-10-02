/** 修正：AI 优化 Dialog 被误插到 SvgNode 组件内 → 移到 WorkflowEditor 组件末尾 */
const fs = require('fs');
const p = 'D:/Work/WorkBuddy/JAI work/jai-work-v1.0/console/src/pages/WorkflowEditor.jsx';
const lines = fs.readFileSync(p, 'utf8').split('\n');

const start = lines.findIndex((l) => l.includes('{/* ---- AI 优化当前工作流 ---- */}'));
if (start < 0) { console.log('dialog block not found'); process.exit(1); }
// 结束：该 Dialog 的闭合行
let end = -1;
for (let i = start; i < lines.length; i += 1) {
  if (lines[i].trim() === '</Dialog>') { end = i; break; }
}
if (end < 0) { console.log('dialog close not found'); process.exit(1); }
const block = lines.slice(start, end + 1);
console.log('移动块行数：' + block.length + '（原 ' + (start + 1) + '-' + (end + 1) + '）');

// 删掉原位置
lines.splice(start, end - start + 1);

// 插入点：WorkflowEditor 组件 return 根 Box 的结束行（最后一个恰为 4 空格缩进的 </Box>）
let insertAt = -1;
for (let i = lines.length - 1; i >= 0; i -= 1) {
  if (lines[i] === '    </Box>') { insertAt = i; break; }
}
if (insertAt < 0) { console.log('root Box end not found'); process.exit(1); }
lines.splice(insertAt, 0, ...block, '');
console.log('新位置：第 ' + (insertAt + 1) + ' 行起');

fs.writeFileSync(p, lines.join('\n'));
console.log('moved ok');
