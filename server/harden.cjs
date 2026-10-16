/**
 * pickai.work · 数据目录权限收紧（安全 P0 · H-7，零依赖）
 *
 * 背景：`server/data/` 下的 `.secret`（凭证加密主密钥）与 SQLite 库默认受 umask 影响，
 * 常见为 0644 —— 同机其它用户可读，等于拿到 BYOK Key 的解密能力。
 *
 * 做法：Linux 下把敏感文件收到 0600、目录收到 0700。
 * 边界：
 *   - 非 Linux（Windows/macOS 开发机）直接跳过，不报错；
 *   - 非文件属主 / 只读挂载等导致 chmod 失败 → 静默跳过，**绝不阻断启动**；
 *   - 幂等：可反复调用。
 *
 * 部署侧还有一层（systemd 加固 + 部署手册的 chown/chmod），二者互为补充。
 */
const fs = require('node:fs');
const path = require('node:path');

/** data 目录下需要收紧的敏感文件（相对文件名） */
const SENSITIVE = ['.secret', 'jai-work.db', 'jai-work.db-wal', 'jai-work.db-shm'];

/**
 * L-⑤（2026-10-07）：**DB 备份文件**同样含历史敏感数据（旧平台 Key / 口令哈希 / SMTP 授权码），
 * 原先不在上面的固定清单里 → 用模式匹配一并收紧为 0600。
 * （备份文件不会被自动删除，是否清理需人工决定。）
 */
const SENSITIVE_PATTERNS = [/\.db\.bak/i, /^jai-work\.db\./i];

/**
 * 收紧数据目录权限。
 * @param {string} dataDir - 数据目录绝对路径（通常 server/data）
 * @returns {{ok:boolean, reason?:string, chmoded?:string[]}}
 */
function hardenDataDir(dataDir) {
  if (process.platform !== 'linux') return { ok: false, reason: 'non-linux-skip' };
  const chmoded = [];
  // 1) 固定清单
  for (const name of SENSITIVE) {
    const fp = path.join(dataDir, name);
    try {
      if (fs.existsSync(fp)) {
        fs.chmodSync(fp, 0o600);
        chmoded.push(name);
      }
    } catch { /* 非属主 / 只读挂载 → 跳过，交给部署侧 chown */ }
  }
  // 2) 模式匹配（备份文件等；固定清单已处理的不重复）
  let entries = [];
  try { entries = fs.readdirSync(dataDir); } catch { /* 目录不可读 → 跳过 */ }
  for (const name of entries) {
    if (SENSITIVE.includes(name)) continue;
    if (!SENSITIVE_PATTERNS.some((re) => re.test(name))) continue;
    const fp = path.join(dataDir, name);
    try {
      if (fs.statSync(fp).isFile()) {
        fs.chmodSync(fp, 0o600);
        chmoded.push(name);
      }
    } catch { /* 同上，跳过 */ }
  }
  try { fs.chmodSync(dataDir, 0o700); } catch { /* 同上 */ }
  // 3) M-C（2026-10-11）：**同级的其它数据目录变体**（如 `data-local-backup-*` 本地备份）同样含
  //    `.secret` + 全量 DB —— 一并收紧为 0700，降低「同机其它用户可读」的风险。
  //    （备份目录是否保留由人工决定，这里只做权限收紧，不删除任何文件。）
  try {
    const parent = path.dirname(dataDir);
    const base = path.basename(dataDir);
    for (const name of fs.readdirSync(parent)) {
      if (name === base) continue;
      if (!/^data[-_].*/.test(name)) continue;
      const fp = path.join(parent, name);
      try { if (fs.statSync(fp).isDirectory()) { fs.chmodSync(fp, 0o700); chmoded.push(`${name}/`); } } catch { /* 跳过 */ }
    }
  } catch { /* 父目录不可读 → 跳过 */ }
  return { ok: true, chmoded };
}

module.exports = { hardenDataDir, SENSITIVE, SENSITIVE_PATTERNS };
