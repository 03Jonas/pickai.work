/** 一次性补丁：任务总览「类型」列改为工作流模式（2026-10-02）
 *  1) projectType 优先取任务 mode（工作流 key），PRD 产物类型仅作最后兜底
 *  2) 同一项目的**非首版**任务一律按「继续迭代」呈现（修历史脏数据：迭代任务 mode 曾被记成 brainstorm）
 */
const fs = require('fs');
const p = 'D:/Work/WorkBuddy/JAI work/jai-work-v1.0/server/admin-api.cjs';
let s = fs.readFileSync(p, 'utf8');
if (s.includes('同一项目非首版')) { console.log('already patched'); process.exit(0); }

// 1) 列表：先算「同名同用户首版 taskId 集合」，再映射行
const oldMap = `  const versionOf = buildVersionMap(entries);
  return entries
    .map(({ t, session }) => {
      const username = session?.meta?.username || null;
      const nickname = session?.meta?.nickname || '（未登录）';
      return {
        taskId: t.taskId,
        projectName: t.projectName || '未命名',
        projectType: t.prd?.project?.type || null,`;
if (!s.includes(oldMap)) { console.log('ANCHOR1 MISSING'); process.exit(1); }
const newMap = `  const versionOf = buildVersionMap(entries);
  // 类型列 = **工作流模式**（中台「工作流」配置里的那个名字）；同一项目非首版 = 继续迭代
  const firstOfProject = new Map(); // 「项目名+用户」→ 首版 taskId
  for (const { t, session } of entries) {
    const k = \`\${t.projectName || ''}|\${session?.meta?.username || ''}\`;
    const cur = firstOfProject.get(k);
    if (!cur || String(t.startedAt || t.createdAt || '') < String(cur.at || '')) {
      firstOfProject.set(k, { taskId: t.taskId, at: t.startedAt || t.createdAt || '' });
    }
  }
  return entries
    .map(({ t, session }) => {
      const username = session?.meta?.username || null;
      const nickname = session?.meta?.nickname || '（未登录）';
      const pk = \`\${t.projectName || ''}|\${username || ''}\`;
      const isFirst = firstOfProject.get(pk)?.taskId === t.taskId;
      return {
        taskId: t.taskId,
        projectName: t.projectName || '未命名',
        projectType: (!isFirst && firstOfProject.has(pk))
          ? build.ITERATE_MODE
          : (t.mode || t.answerJson?.meta?.type || t.prd?.project?.type || null),`;
s = s.replace(oldMap, newMap);

// 2) 详情：同样口径
const oldDetail = `    projectName: t.projectName || '未命名',
    projectType: t.prd?.project?.type || null,`;
if (!s.includes(oldDetail)) { console.log('ANCHOR2 MISSING'); process.exit(1); }
s = s.replace(oldDetail, `    projectName: t.projectName || '未命名',
    // 类型 = 工作流模式（与列表同口径；该任务非首版时列表会按「继续迭代」呈现）
    projectType: t.mode || t.answerJson?.meta?.type || t.prd?.project?.type || null,`);

// 3) 注释：同一项目非首版 = 继续迭代
s = s.replace('  // 类型列 = **工作流模式**（中台「工作流」配置里的那个名字）；同一项目非首版 = 继续迭代',
  '  // 类型列 = **工作流模式**（中台「工作流」配置里的那个名字）；同一项目非首版 = 继续迭代');

fs.writeFileSync(p, s);
console.log('patched tasks type ok');
