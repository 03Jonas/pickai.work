/** 系列补丁 4：GET /api/support-agents（用户端取客服名单）+ 工单返回附客服信息 */
const fs = require('fs');
const ROOT = 'D:/Work/WorkBuddy/JAI work/jai-work-v1.0/server/';

// ========== 1) index.cjs：客服名单接口 + 工单附客服 ==========
const ip = ROOT + 'index.cjs';
let s = fs.readFileSync(ip, 'utf8');
if (s.includes('/support-agents')) { console.log('index.cjs 已改'); } else {
  // 1a) 客服名单接口（GET，必须写在 405 守卫之前）
  const I1 = `    // GET /api/tickets 我的工单（服务端按登录用户强制过滤，不信任前端传参）`;
  if (!s.includes(I1)) { console.log('I1 MISSING'); process.exit(1); }
  s = s.replace(I1, `    // GET /api/support-agents?type=xxx 可用客服名单（用户端提交工单时选择；按类型过滤）
    // ⚠️ 必须写在下方 \`req.method !== 'POST'\` 全局 405 守卫之前（项目硬规范）
    if (p === '/support-agents' && req.method === 'GET') {
      const a = guard(req, res, 'auth');
      if (!a.ok) return;
      const type = String((req.url.split('?')[1] || '').replace(/^.*type=([^&]*).*$/, '$1') || '').trim();
      const agents = db.listSupportAgents(/^[a-z_]+$/.test(type) ? type : null);
      return sendJson(res, { ok: true, agents });
    }

${I1}`);

  // 1b) 用户端工单列表：附所选客服（昵称/头像）
  const I2 = `          return { ...tk, comments, unread: hasUnreadReply(tk, comments) };`;
  if (!s.includes(I2)) { console.log('I2 MISSING'); process.exit(1); }
  s = s.replace(I2, `          const sup = tk.support_id ? db.findUserById(String(tk.support_id)) : null;
          return {
            ...tk,
            supportName: sup ? (sup.nickname || sup.username) : null,
            supportAvatarUrl: sup ? (db.publicUser(sup).avatarUrl || null) : null,
            comments,
            unread: hasUnreadReply(tk, comments),
          };`);

  fs.writeFileSync(ip, s);
  console.log('index.cjs patched');
}

// ========== 2) 工单详情：同样附客服 ==========
// 详情在 ticket.cjs 里组装？先看 index.cjs 的 /tickets/:id 分支（若直接回 db.getTicket 就补在这里）
const detailAnchor = `    const ticketGetM = /^\\/tickets\\/([^/]+)$/.exec(p);`;
if (s.includes(detailAnchor) && !s.includes('supportName: supDetail')) {
  const lines = s.split('\n');
  const idx = lines.findIndex((l) => l.includes('const ticketGetM = /^'));
  // 打印该分支内容以便人工确认（自动改风险高）
  console.log('详情分支起始行 ' + (idx + 1) + '，内容：');
  console.log(lines.slice(idx, idx + 22).join('\n'));
}
