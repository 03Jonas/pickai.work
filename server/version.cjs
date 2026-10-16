/**
 * pickai.work · 交付版本号（全项目唯一口径，零依赖）
 *
 * 规则：同一「idea 名字 + 归属用户」的**每一次任务** = 一个版本 ——
 *   第 1 次 v1.0.0，第 2 次 v1.1.0，第 3 次 v1.2.0 …（每次 +0.1，十进制进位：v1.9.0 之后是 v2.0.0）
 *
 * 由两处共用，避免口径漂移：
 *   - build-orchestrator.computeVersion()：任务创建时定格版本（决定压缩包文件名）
 *   - admin-api.listTasks()：中台列表给改造前的历史任务按同一口径补算
 */

/**
 * @param {number} seq 该「项目名 + 归属用户」下的第几次任务（从 1 开始）
 * @returns {string} 形如 v1.0.0
 */
function formatVersion(seq) {
  const n = Math.max(1, Math.floor(Number(seq) || 1));
  const major = 1 + Math.floor((n - 1) / 10);
  const minor = (n - 1) % 10;
  return `v${major}.${minor}.0`;
}

/**
 * 版本号补算表：按「项目名 + 归属用户」分组，组内按创建时间升序编号 → 第 n 条任务 = 第 n 版。
 *
 * 任务创建时已定格的 t.version 优先（与压缩包文件名一致）；改造前的历史任务没有该字段，
 * 用这里按同一口径补算，保证列表整列不出现空档。中台任务总览与用户端「我的项目 / 版本历史」共用。
 * @param {Array<{t:Object, session:Object|null}>} entries
 * @returns {Map<string,string>} taskId → vX.Y.Z
 */
function buildVersionMap(entries) {
  const groups = new Map();
  for (const { t, session } of entries) {
    const owner = t.sessionUsername || session?.meta?.username || '';
    const key = `${t.projectName || '未命名'}\u0000${owner}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(t);
  }
  const map = new Map();
  for (const list of groups.values()) {
    list.sort((a, b) => {
      const ka = String(a.startedAt || a.createdAt || '');
      const kb = String(b.startedAt || b.createdAt || '');
      return ka.localeCompare(kb) || String(a.taskId).localeCompare(String(b.taskId));
    });
    list.forEach((t, i) => map.set(t.taskId, formatVersion(i + 1)));
  }
  return map;
}

module.exports = { formatVersion, buildVersionMap };
