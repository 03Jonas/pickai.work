/** 补 api.js：setWorkflowCover（封面功能当时漏掉）+ autoProcessTicket */
const fs = require('fs');
const f = 'D:/Work/WorkBuddy/JAI work/jai-work-v1.0/console/src/api.js';
let s = fs.readFileSync(f, 'utf8');
if (!s.includes('setWorkflowCover')) {
  const anchor = '  unlockMode(mode, payload) { return post(`/admin/modes/${encodeURIComponent(mode)}/unlock`, payload); },';
  if (!s.includes(anchor)) { console.log('ANCHOR MISSING'); process.exit(1); }
  const add = [
    anchor,
    '',
    "  // 工作流封面：{dataUrl} 上传并设置 / {cover:''} 清除（用户端「新工作」卡片封面）",
    '  setWorkflowCover(mode, payload) { return post(`/admin/modes/${encodeURIComponent(mode)}/cover`, payload); },',
    '',
    '  // 提需求工单 → AI 自动建工作流（仅提交者可见；幂等）',
    '  autoProcessTicket(id) { return post(`/admin/tickets/${encodeURIComponent(id)}/auto-process`); },',
  ].join('\n');
  s = s.replace(anchor, add);
  fs.writeFileSync(f, s);
  console.log('✓ api.js 已补 setWorkflowCover + autoProcessTicket');
} else {
  console.log('· setWorkflowCover 已存在，仅补 autoProcessTicket');
  if (!s.includes('autoProcessTicket')) {
    const anchor2 = '  setWorkflowCover(mode, payload) { return post(`/admin/modes/${encodeURIComponent(mode)}/cover`, payload); },';
    s = s.replace(anchor2, anchor2 + '\n  autoProcessTicket(id) { return post(`/admin/tickets/${encodeURIComponent(id)}/auto-process`); },');
    fs.writeFileSync(f, s);
    console.log('✓ 已补 autoProcessTicket');
  }
}
