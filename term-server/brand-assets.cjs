/**
 * pickai.work V2.2 · 品牌图「随配置下发到实例本地」
 *
 * 【为什么需要这个模块】
 * 品牌设置里的图（中台 Logo / 中台登录背景 / 用户端 Logo、登录背景、默认背景）与邮件样式的
 * 两张图（Banner / Logo），上传后都存在**终端**的 `data/uploads`，**实例本地没有该文件**。
 * 此前下发的是**终端绝对地址**（`config.publicUrl()`），三条路全部通向图裂：
 *   ① 终端未配 `JAI_TERM_PUBLIC_URL` → 生成回环地址 `http://127.0.0.1:3200/...`：
 *      指向**客户端自己**的 3200 端口；且页面是 https，加载 http 图属**混合内容**，被浏览器直接阻断；
 *   ② 即使配了正确的终端域名 → 跨域取图，被实例站点 CSP `img-src 'self'` **拦掉**；
 *   ③ 实例**交付给客户后**，图片依赖终端域名可达 —— 与「实例可独立部署」的定位相悖。
 *
 * 2026-10-17 在新服务器实测（实例中台 Logo 图裂）后改为：**图随配置一起下发到实例本地**，
 * 页面统一用**相对路径** `/api/uploads/<file>`（走实例自己的 origin）：
 *   · 同源 → 不受 CSP `img-src 'self'` 限制（**不必为品牌图放宽 CSP**）；
 *   · https 同源 → 无混合内容；
 *   · 离线 / 交付后可用。
 *
 * 【文件去哪】
 * 实例数据目录 `<instances>/<id>/data/uploads/` —— 与实例 api 的 `GET /api/uploads/:file`
 * （`server/media.cjs`：`UPLOADS_DIR = <DATA_DIR>/uploads`）一一对应。
 * 容器驱动的实例该目录同时挂载进容器 `/data` → 宿主写入即容器内可见，**无需重启实例**。
 *
 * 【幂等】
 *   · 实例侧已能读到（内置 `server/assets/` 随代码部署、或本地已有同名同大小文件）→ 跳过；
 *   · 重复调用无副作用（心跳会周期性调用，见 `agent-api.cjs` 的 `mailConfigOf`）。
 *
 * ⚠️ 本模块**只做文件搬运**，不判断「该不该下发」。品牌「只播种一次」的语义仍由实例侧
 *    `K_BRAND_SEEDED` 控制 —— 这里只保证**文件一定比配置先到**。
 */

const fs = require('node:fs');
const path = require('node:path');
const logger = require('./logger.cjs');
const media = require('./media.cjs');
const { pathsOf, SOURCE_DIR } = require('./drivers/runtime-paths.cjs');

/** 合法文件名（与 `server/media.cjs` 的 readUpload 白名单一致） */
const NAME_RE = /^[a-z0-9_-]+\.(png|jpg|jpeg|gif|webp)$/i;

/**
 * 图片引用 → 文件名。
 * 同时接受**相对路径**（`/api/uploads/x.png`）与**绝对地址**（`https://<任意 host>/api/uploads/x.png`）——
 * 后者涵盖历史脏数据（终端域名 / 回环地址两种）与用户手工粘贴的情形。
 * @returns {string|null} 文件名；非本平台引用（外链图床等）→ null
 */
const REF_RE = /^(?:https?:\/\/[^/]+)?\/api\/uploads\/([a-z0-9_-]+\.(?:png|jpg|jpeg|gif|webp))$/i;
function uploadFileOf(v) {
  const m = REF_RE.exec(String(v == null ? '' : v).trim());
  return m ? m[1] : null;
}

/**
 * 归一化图片引用：绝对地址（任意 host）→ 相对路径 `/api/uploads/<file>`；其余**原样返回**。
 * 用于品牌字段下发：相对路径在外链（图床）场景下不该被改写。
 */
function normalizeUploadRef(v) {
  const f = uploadFileOf(v);
  return f ? `/api/uploads/${f}` : v;
}

/** 是否为本平台的图片引用（相对或绝对） */
function isUploadRef(v) {
  return !!uploadFileOf(v);
}

/**
 * 实例侧本就能读到该文件？
 * 实例的 `readUpload`（`server/admin-api.cjs`）在实例 uploads 找不到时会回退仓库 **`bg/`**
 * （内置默认资源 logo / 壁纸，随业务代码一起部署）→ 这类文件不必复制，省掉每个实例 ~850KB 冗余。
 */
function readableInInstance(file) {
  try {
    return fs.existsSync(path.join(SOURCE_DIR, 'bg', file));
  } catch { return false; }
}

/** 终端上传图的命名（`media.uploadBrandImage` 生成：`<prefix>-<时间戳36>-<随机4>.<ext>`） */
const BRAND_FILE_RE = /^brand-[a-z0-9]+-[a-z0-9]+\.(png|jpg|jpeg|gif|webp)$/i;

/**
 * 清理「终端推送过、但当前已不再被引用」的历史品牌图。
 *
 * 为什么需要：终端每改一次品牌就产生一批新图，旧图若一直留在实例本地会越堆越多
 * （实例交付给客户后这些文件也跟着走），用户还会疑惑「为什么旧的还在」。
 *
 * 判据（**只删本终端推过去的**，绝不碰实例自己上传的）：
 *   ① 文件名形如终端品牌图（`brand-*`）；
 *   ② 在**当前引用集合之外**；
 *   ③ **终端侧仍能读到同名文件**（`media.readUpload`）—— 这条是「这是终端推的」的证据：
 *      实例在中台自己上传的图不会出现在终端的 uploads/assets 里。
 *
 * @returns {{removed:string[], bytes:number}}
 */
function pruneStaleBrandImages(instId, refs = []) {
  // ⚠️ 兼容两种入参：引用路径（`/api/uploads/x.png`）与**裸文件名**（`x.png`）。
  //    曾经只按引用路径解析，而调用方传的是文件名 → keep 为空 → **把实例的品牌图全删了**
  //    （2026-10-17 被 `QA/terminal/tests/brand-assets-verify.cjs` 的 [2b] 段抓到）。
  const keep = new Set(
    (Array.isArray(refs) ? refs : [refs])
      .map((v) => uploadFileOf(v) || (NAME_RE.test(String(v == null ? '' : v).trim()) ? String(v).trim() : null))
      .filter(Boolean),
  );
  const destDir = path.join(pathsOf(String(instId)).dataDir, 'uploads');
  const out = { removed: [], bytes: 0 };
  let names;
  try { names = fs.readdirSync(destDir); } catch { return out; }
  for (const name of names) {
    if (keep.has(name)) continue;
    if (!BRAND_FILE_RE.test(name)) continue;        // 只动终端品牌图命名（bg/ 内置资源不匹配）
    if (!media.readUpload(name)) continue;          // 终端也找不到 → 是实例自己的，保留
    const fp = path.join(destDir, name);
    try {
      const size = fs.statSync(fp).size;
      fs.rmSync(fp);
      out.removed.push(name);
      out.bytes += size;
    } catch { /* 删不掉就留着，下轮再试 */ }
  }
  if (out.removed.length) {
    logger.info('已清理实例本地的历史品牌图（终端已不再引用）', {
      instance: String(instId), count: out.removed.length, kb: Math.round(out.bytes / 1024), files: out.removed,
    });
  }
  return out;
}

/**
 * 把一组图片引用同步到指定实例的本地 uploads。
 *
 * @param {string} instId  实例 id（`inst-0001`）
 * @param {Array<string|null|undefined>} refs  图片引用（相对路径或绝对地址；其它值忽略）
 * @param {{prune?: boolean}} [opts] `prune=true` → 顺带清理「终端推过但已不再引用」的历史图。
 *        ⚠️ 只在**调用方传的是当前引用全集**时才可开启（`term-api.syncInstanceBrandAssets` 满足）。
 * @returns {{ok:boolean, total:number, copied:string[], skipped:string[], missing:string[], failed:Array<{file:string,error:string}>, pruned:string[]}}
 */
function syncBrandImages(instId, refs = [], opts = {}) {
  const files = [...new Set((Array.isArray(refs) ? refs : [refs]).map(uploadFileOf).filter(Boolean))];
  const res = { ok: true, total: files.length, copied: [], skipped: [], missing: [], failed: [], pruned: [] };
  if (!files.length || !instId) return res;

  const destDir = path.join(pathsOf(String(instId)).dataDir, 'uploads');
  try {
    fs.mkdirSync(destDir, { recursive: true });
  } catch (err) {
    res.ok = false;
    res.failed.push({ file: '*', error: `创建实例 uploads 目录失败：${String((err && err.message) || err)}` });
    return res;
  }

  for (const file of files) {
    if (readableInInstance(file)) { res.skipped.push(file); continue; }
    const src = media.readUpload(file); // 终端 uploads → 内置 assets 回退
    if (!src) { res.missing.push(file); continue; }
    const dst = path.join(destDir, file);
    try {
      const s = fs.statSync(src);
      if (fs.existsSync(dst) && fs.statSync(dst).size === s.size) { res.skipped.push(file); continue; }
      fs.copyFileSync(src, dst);
      res.copied.push(file);
    } catch (err) {
      res.failed.push({ file, error: String((err && err.message) || err) });
    }
  }

  // 清理历史品牌图（只保留当前引用的那几份）：终端改品牌后，实例本地的旧图会自动消失。
  // ⚠️ 仅在调用方声明「refs 是当前引用全集」时执行（见 opts.prune）。
  if (opts.prune) {
    const pruned = pruneStaleBrandImages(instId, files);
    res.pruned = pruned.removed;
  }

  if (res.copied.length) {
    logger.info('品牌图已同步到实例本地', { instance: String(instId), count: res.copied.length, files: res.copied });
  }
  if (res.missing.length) {
    logger.warn('品牌图同步：终端侧找不到源文件（该图在实例里会 404）', { instance: String(instId), files: res.missing });
  }
  if (res.failed.length) {
    logger.warn('品牌图同步部分失败', { instance: String(instId), failed: res.failed });
    res.ok = false;
  }
  return res;
}

module.exports = {
  NAME_RE,
  uploadFileOf,
  normalizeUploadRef,
  isUploadRef,
  syncBrandImages,
  pruneStaleBrandImages,
};
