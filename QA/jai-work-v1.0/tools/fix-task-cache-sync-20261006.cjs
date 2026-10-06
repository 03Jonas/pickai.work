/**
 * 修复：任务改动"落库了但同进程读不到"（2026-10-06）
 * 根因：build.getTask() 返回**浅拷贝副本**（剥离 prd/answerJson/prevFiles）。index.cjs 里
 *       「getTask() 拿副本 → 改 → db.saveTask(副本)」的写法只更新了库，**进程内缓存 Map 仍是旧对象**；
 *       同一进程后续读取命中旧缓存 → 用户端"退出重进记录没了"（重启服务后又"回来"——正是此特征）。
 * 影响：① /api/qa 问答记录（主诉）；② 项目评论新增；③ 项目评论删除。
 * 修复：build 提供语义函数 saveTask(task)——**替换缓存条目 + 落库**，三处统一改用它。
 */
const fs = require('fs');
const path = require('path');
const root = 'D:/Work/WorkBuddy/JAI work/jai-work-v1.0';
const p = (rel) => path.join(root, rel);
let step = 0;
const done = (m) => console.log('  ✓ ' + (++step) + '. ' + m);

// ---------- 1) build-orchestrator：saveTask + 导出 ----------
{
  const f = p('server/build-orchestrator.cjs');
  let s = fs.readFileSync(f, 'utf8');
  const anchor = '/** 查任务（对外；轻量：剥离 prd/answerJson/prevFiles 大对象） */';
  if (!s.includes(anchor)) { console.log('✗ build 插入锚点缺失'); process.exit(1); }
  const fn = [
    '/**',
    ' * 落库任务并**同步进程内缓存**（2026-10-06）。',
    ' * ⚠️ getTask() 返回浅拷贝副本：直接改副本再 db.saveTask 只更新库，缓存 Map 仍旧对象 ——',
    ' * 同一进程后续读取（回读历史/列表）命中旧缓存 → 表现为「改完不生效 / 聊天记录丢失」，',
    ' * 而重启服务后又"恢复"（缓存清空）。凡「读任务→改字段→落库」一律用本函数。',
    ' * @returns {boolean} 是否已落库',
    ' */',
    'function saveTask(task) {',
    '  if (!task || !task.taskId) return false;',
    '  tasks.set(String(task.taskId), task); // 用最新副本替换缓存条目 → 缓存与库一致',
    '  db.saveTask(task);',
    '  return true;',
    '}',
    '',
    anchor,
  ].join('\n');
  s = s.replace(anchor, fn);
  // 导出
  s = s.replace('module.exports = { createQaTask, STATUS, STAGES, startBuild, stopBuild, acceptBuild, getTask, getTaskBySession,',
    'module.exports = { createQaTask, STATUS, STAGES, startBuild, stopBuild, acceptBuild, getTask, saveTask, getTaskBySession,');
  fs.writeFileSync(f, s);
  done('build-orchestrator.cjs：saveTask（替换缓存 + 落库）+ 导出');
}

// ---------- 2) index.cjs：三处 db.saveTask(task) → build.saveTask(task) ----------
{
  const f = p('server/index.cjs');
  let s = fs.readFileSync(f, 'utf8');
  const before = (s.match(/db\.saveTask\(task\);/g) || []).length;
  s = s.replace(/db\.saveTask\(task\);/g, 'build.saveTask(task); // 落库 + 同步缓存（避免 getTask 副本导致同进程读到旧数据）');
  const after = (s.match(/db\.saveTask\(task\);/g) || []).length;
  fs.writeFileSync(f, s);
  done('index.cjs：' + before + ' 处改为 build.saveTask（剩余 ' + after + ' 处）');
}

console.log('\n修复完成');
