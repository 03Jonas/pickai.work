/**
 * JAI-work · 数据目录权限收紧（安全 P0 · H-7，零依赖）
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
 * 收紧数据目录权限。
 * @param {string} dataDir - 数据目录绝对路径（通常 server/data）
 * @returns {{ok:boolean, reason?:string, chmoded?:string[]}}
 */
function hardenDataDir(dataDir) {
  if (process.platform !== 'linux') return { ok: false, reason: 'non-linux-skip' };
  const chmoded = [];
  for (const name of SENSITIVE) {
    const fp = path.join(dataDir, name);
    try {
      if (fs.existsSync(fp)) {
        fs.chmodSync(fp, 0o600);
        chmoded.push(name);
      }
    } catch { /* 非属主 / 只读挂载 → 跳过，交给部署侧 chown */ }
  }
  try { fs.chmodSync(dataDir, 0o700); } catch { /* 同上 */ }
  return { ok: true, chmoded };
}

module.exports = { hardenDataDir, SENSITIVE };
