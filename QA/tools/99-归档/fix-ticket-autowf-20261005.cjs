/**
 * 工单「提需求」→ AI 自动创建工作流：修复 + 手动触发 + 结果回显（2026-10-05）
 * 根因：autoProcessTicket 有 3 处取值 bug —— name 取 d.meta.name（不存在 → 永远用工单标题原文）、
 *       skills 取 draft.suggestedSkills（不存在 → 永远不建 Skill）、丢 flow/disabledNodes（形态全建成项目型）。
 */
const fs = require('fs');
const path = require('path');
const root = 'D:/Work/WorkBuddy/JAI work/jai-work-v1.0';
const p = (rel) => path.join(root, rel);
let step = 0;
const done = (m) => console.log('  ✓ ' + (++step) + '. ' + m);
function patch(rel, pairs) {
  const f = p(rel);
  let s = fs.readFileSync(f, 'utf8');
  for (const [oldStr, newStr, label] of pairs) {
    if (!s.includes(oldStr)) { console.log('  ✗ 锚点缺失 [' + rel + '] ' + (label || oldStr.slice(0, 60))); process.exit(1); }
    s = s.replace(oldStr, newStr);
  }
  fs.writeFileSync(f, s);
}

// ---------- 1) 重写 autoProcessTicket ----------
patch('server/ticket.cjs', [
  [
    [
      'async function autoProcessTicket(ticketId) {',
      '  const t = db.getTicket(ticketId);',
      "  if (!t || t.type !== 'workflow') return;",
      '  const fail = (msg) => {',
      '    db.saveTicket({ ...t, admin_note: `AI 自动处理未成功：${msg}`, updated_at: nowIso() });',
      '  };',
      '  try {',
      "    const draft = await admin().draftWorkflow(t.content, { withSkills: true });",
      "    if (!draft || !draft.ok) return fail((draft && draft.error) || '生成草稿失败');",
      '    const d = draft.draft || {};',
      '    const created = admin().createMode({',
      '      key: d.key,',
      '      name: (d.meta && d.meta.name) || t.title,',
      "      desc: (d.meta && d.meta.desc) || '',",
      '      baseMode: d.baseMode,',
      '      input: d.input,',
      '      outputs: d.outputs,',
      '      nodePrompts: d.nodePrompts,',
      '      skills: draft.suggestedSkills,',
      "      audience: { scope: 'user', groupIds: [], userIds: [t.user_id] }, // ★ 仅提交者可见",
      "      status: 'active',",
      '    });',
      "    if (!created || !created.ok) return fail((created && created.error) || '创建工作流失败');",
      '    const cur = db.getTicket(ticketId) || t;',
      '    db.saveTicket({',
      '      ...cur,',
      "      status: 'replied',",
      '      ai_result: created.mode || null,',
      "      admin_note: 'AI 已根据你的需求自动创建了工作流（仅你可见），可在用户端向导里直接使用。',",
      '      updated_at: nowIso(),',
      '    });',
      '  } catch (e) {',
      "    fail((e && e.message) || '未知错误');",
      '  }',
      '}',
    ].join('\n'),
    [
      'async function autoProcessTicket(ticketId) {',
      '  const t = db.getTicket(ticketId);',
      "  if (!t || t.type !== 'workflow') return;",
      '  const fail = (msg) => {',
      '    db.saveTicket({ ...t, admin_note: `AI 自动处理未成功：${msg}`, updated_at: nowIso() });',
      '  };',
      '  // 防重复：同一工单只自动建一次（ai_result 记录已生成的工作流 key；重置需先清该字段）',
      "  if (t.ai_result) return { ok: false, status: 400, error: '该工单已处理过' };",
      '  try {',
      "    const draft = await admin().draftWorkflow(t.content, { withSkills: true, lang: 'zh' }); // 用户第一段话（工单内容），后续评论不参与",
      "    if (!draft || !draft.ok) return fail((draft && draft.error) || '生成草稿失败');",
      '    const d = draft.draft || {};',
      '    const created = admin().createMode({',
      '      key: d.key,',
      '      name: d.name || t.title, // ★ 修复：AI 提炼名（旧代码读 d.meta.name —— 该字段不存在，永远落到工单标题原文）',
      "      desc: d.desc || '',",
      '      baseMode: d.baseMode,',
      '      input: d.input,',
      '      outputs: d.outputs,',
      '      nodePrompts: d.nodePrompts,',
      '      flow: d.flow, // ★ 修复：AI 判定的工作形态（旧代码丢弃 → 全建成项目型）',
      '      disabledNodes: d.disabledNodes, // ★ 修复：配套节点开关',
      '      skills: d.suggestedSkills || [], // ★ 修复：建议 Skill 在 draft 里（旧代码读 draft.suggestedSkills —— undefined，永远不建不挂）',
      "      audience: { scope: 'user', groupIds: [], userIds: [t.user_id] }, // 仅提交者可见",
      "      status: 'active',",
      '    });',
      "    if (!created || !created.ok) return fail((created && created.error) || '创建工作流失败');",
      '    const sk = created.skills || { created: [], reused: [], mounted: [], failed: [] };',
      '    const wfName = (created.config && created.config.meta && created.config.meta.name) || created.mode;',
      '    const cur = db.getTicket(ticketId) || t;',
      '    db.saveTicket({',
      '      ...cur,',
      "      status: 'replied',",
      '      ai_result: created.mode || null,',
      '      admin_note: `AI 已自动创建工作流「${wfName}」（仅该用户可见）`,',
      '      updated_at: nowIso(),',
      '    });',
      '    // 给用户回一条评论（工单对话可见 + SSE 通知），闭环告知结果',
      '    const lines = [`已根据你的需求自动创建专属工作流「${wfName}」（仅你可见），在「新工作」里即可使用。`];',
      "    if (sk.created.length) lines.push(`同时创建了配套知识包：${sk.created.join('、')}`);",
      "    if (sk.failed.length) lines.push(`部分知识包创建失败（${sk.failed.map((x) => x.name).join('、')}），管理员会人工补建。`);",
      "    lines.push('如需调整，直接在本工单留言。');",
      "    addComment({ id: 'ai-assistant', username: 'AI 助手' }, ticketId, { content: lines.join('') }, { asAdmin: true });",
      '    return { ok: true, mode: created.mode, name: wfName };',
      '  } catch (e) {',
      "    fail((e && e.message) || '未知错误');",
      '  }',
      '}',
    ].join('\n'),
    '重写 autoProcessTicket',
  ],
]);
done('server/ticket.cjs：autoProcessTicket 修复 + 用户评论闭环');

// ---------- 2) index.cjs：手动触发路由（插在 status 路由之前，同为 admin POST 区） ----------
patch('server/index.cjs', [
  [
    "    // POST /api/admin/tickets/:id/status 中台改状态 { status, note }",
    [
      "    // POST /api/admin/tickets/:id/auto-process 手动触发「提需求」工单的 AI 自动建工作流（幂等：已处理返回 400）",
      "    const ticketAutoM = /^\\/admin\\/tickets\\/([^/]+)\\/auto-process$/.exec(p);",
      '    if (ticketAutoM && req.method === \'POST\') {',
      "      const a = guard(req, res, 'menu:tickets');",
      '      if (!a.ok) return;',
      "      const tkA = db.getTicket(decodeURIComponent(ticketAutoM[1]));",
      "      if (!tkA) return sendJson(res, { error: '工单不存在' }, 404);",
      "      if (tkA.type !== 'workflow') return sendJson(res, { error: '仅「提需求」类型的工单支持 AI 自动处理' }, 400);",
      '      const r = await ticket.autoProcessTicket(tkA.id);',
      '      return sendJson(res, r && r.ok ? r : { ok: false, error: (r && r.error) || \'AI 自动处理未成功（详情见工单备注）\' }, r && r.ok ? 200 : ((r && r.status) || 400));',
      '    }',
      '',
      "    // POST /api/admin/tickets/:id/status 中台改状态 { status, note }",
    ].join('\n'),
    '手动触发路由',
  ],
]);
done('server/index.cjs：POST /admin/tickets/:id/auto-process');
console.log('\n第一部分完成');
