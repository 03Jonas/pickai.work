/** 新建工作流默认可见范围 = 内测组（2026-10-02）：内测期策略，管理员可在工作流设置里改 */
const fs = require('fs');
const BASE = 'D:/Work/WorkBuddy/JAI work/jai-work-v1.0/';

// ---------- 1) 后端 createMode：未指定 audience 时默认按分组勾内测组 ----------
const ap = BASE + 'server/admin-api.cjs';
let a = fs.readFileSync(ap, 'utf8');
if (a.includes('INTERNAL_BETA_GROUP_NAME')) { console.log('backend already patched'); } else {
  const A = `    // v3 配置面：新建时即可指定输入方式 / 产出物形态 / 节点提示词（AI 草稿直接带入；缺省由归一化兜底）
    input: b.input,
    outputs: b.outputs,
    nodePrompts: b.nodePrompts,
  });`;
  if (!a.includes(A)) { console.log('A MISSING'); process.exit(1); }
  a = a.replace(A, `    // v3 配置面：新建时即可指定输入方式 / 产出物形态 / 节点提示词（AI 草稿直接带入；缺省由归一化兜底）
    input: b.input,
    outputs: b.outputs,
    nodePrompts: b.nodePrompts,
    // 可见范围：**新建时未指定 → 默认按分组勾「内测组」**（内测期策略：新工作流先只给内测用户跑，
    // 确认没问题再在工作流设置里放宽；分组被删则回退公开，避免出现"谁也看不到"的死工作流）
    audience: b.audience || defaultAudience(),
  });`);

  // 辅助函数
  const anchor = '/** 删除工作流（**「继续迭代」为系统内置工作流不可删**';
  if (!a.includes(anchor)) { console.log('ANCHOR MISSING'); process.exit(1); }
  a = a.replace(anchor, `/** 内测组分组名（系统分组，不可删改） */
const INTERNAL_BETA_GROUP_NAME = '内测组';

/** 新建工作流的默认可见范围：按分组勾内测组；分组不存在则回退公开 */
function defaultAudience() {
  const beta = db.listUserGroups().find((g) => g.name === INTERNAL_BETA_GROUP_NAME);
  return beta ? { scope: 'group', groupIds: [beta.id], userIds: [] } : { scope: 'public', groupIds: [], userIds: [] };
}

` + anchor);

  fs.writeFileSync(ap, a);
  console.log('admin-api patched');
}

// ---------- 2) 前端：新建成功后提示默认可见范围 ----------
const wp = BASE + 'console/src/pages/WorkflowsPage.jsx';
let w = fs.readFileSync(wp, 'utf8');
if (w.includes('wf_new_default_audience')) { console.log('frontend already patched'); } else {
  const B = `      setCreateOpen(false);
      setDraft(EMPTY_DRAFT);`;
  if (!w.includes(B)) { console.log('B MISSING'); process.exit(1); }
  w = w.replace(B, `      // 新建工作流默认只对内测组可见（内测期策略），提示一句免得以为没生效
      if (r.config && r.config.audience && r.config.audience.scope === 'group' && (r.config.audience.groupIds || []).length) {
        setCreateMsg({ type: 'info', text: t('wf_new_default_audience') });
      }
      setCreateOpen(false);
      setDraft(EMPTY_DRAFT);`);
  fs.writeFileSync(wp, w);
  console.log('WorkflowsPage patched');
}

// ---------- 3) i18n ----------
const I18N = {
  'zh.js': "  wf_new_default_audience: '新工作流默认只对「内测组」可见（内测期策略）；要放开请到工作流设置里改可见范围。',",
  'en.js': "  wf_new_default_audience: 'New workflows are visible to the internal-beta group only (beta policy). Change visibility in workflow settings when you are ready to open it up.',",
  'th.js': "  wf_new_default_audience: 'เวิร์กโฟลว์ใหม่จะเห็นได้เฉพาะกลุ่มทดสอบภายใน (นโยบายเบต้า) เมื่อพร้อมเปิดตัว ให้แก้สิทธิ์การมองเห็นในการตั้งค่าเวิร์กโฟลว์',",
};
for (const [f, line] of Object.entries(I18N)) {
  const fp = BASE + 'console/src/i18n/' + f;
  let s = fs.readFileSync(fp, 'utf8');
  if (s.includes('wf_new_default_audience')) continue;
  const m = s.match(/^(\s*)wf_new_note:.*$/m);
  if (!m) { console.log('i18n anchor missing ' + f); continue; }
  s = s.replace(m[0], m[0] + '\n' + line);
  fs.writeFileSync(fp, s);
  console.log('i18n patched ' + f);
}
