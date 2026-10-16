/**
 * pickai.work V2.0 · 终端管理平台 · 图片上传与静态读取
 *
 * 与 v1.0 `server/admin-api.cjs` 的 uploadBrandImage / readUpload **同构**（同一套安全规则），
 * 但独立实现：终端平台要能独立部署，运行期不依赖 v1.0 目录。
 *
 * 安全规则（照搬 v1.0 安全 P0 · H-2）：
 *   · **不接受 SVG** —— SVG 可内嵌 <script>/on*，同源直出即存储型 XSS，故只收 png / jpg / gif / webp；
 *   · 大小上限 2MB；
 *   · 文件名由服务端生成（时间戳 + 随机串），不使用客户端文件名（防穿越 / 防覆盖）。
 *
 * 目录：
 *   data/uploads/  运行时上传（不入 git）
 *   assets/        内置默认资源（logo / 壁纸，随仓库部署）—— readUpload 的兜底来源
 */

const fs = require('node:fs');
const path = require('node:path');
const db = require('./db.cjs');

const UPLOADS_DIR = path.join(db.DATA_DIR, 'uploads');
const ASSETS_DIR = path.join(__dirname, 'assets');

const MAX_BYTES = 2 * 1024 * 1024;

/** 扩展名 → Content-Type */
const MIME = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
};

/**
 * 保存 base64 图片：data:image/<png|jpeg|gif|webp>;base64,xxxx
 * @returns {{ ok: true, url: string } | { ok: false, status: number, error: string }}
 */
function uploadBrandImage(dataUrl, prefix = 'brand') {
  const m = /^data:image\/(png|jpeg|gif|webp);base64,([A-Za-z0-9+/=\s]+)$/.exec(String(dataUrl || ''));
  if (!m) {
    return { ok: false, status: 400, error: '仅支持 png / jpg / gif / webp 图片的 base64 上传（出于安全考虑不支持 SVG）' };
  }
  const ext = m[1] === 'jpeg' ? 'jpg' : m[1];
  const buf = Buffer.from(m[2].replace(/\s+/g, ''), 'base64');
  if (buf.length === 0) return { ok: false, status: 400, error: '图片内容为空' };
  if (buf.length > MAX_BYTES) return { ok: false, status: 400, error: '图片不能超过 2MB，请压缩后再上传' };

  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  const file = `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}.${ext}`;
  fs.writeFileSync(path.join(UPLOADS_DIR, file), buf);
  return { ok: true, url: `/api/uploads/${file}` };
}

/**
 * 解析可读的上传文件路径（公开）。
 * 文件名白名单防目录穿越；uploads 无此文件时**回退内置 assets/**（logo、壁纸等随仓库部署的资源）。
 * @returns {string|null} 绝对路径；不存在返回 null
 */
function readUpload(file) {
  if (!/^[a-z0-9_-]+\.(png|jpg|jpeg|gif|webp)$/i.test(String(file || ''))) return null;
  const up = path.join(UPLOADS_DIR, file);
  if (fs.existsSync(up)) return up;
  const asset = path.join(ASSETS_DIR, file);
  if (fs.existsSync(asset)) return asset;
  return null;
}

function contentTypeOf(file) {
  const ext = String(file || '').split('.').pop().toLowerCase();
  return MIME[ext] || 'application/octet-stream';
}

module.exports = { uploadBrandImage, readUpload, contentTypeOf, UPLOADS_DIR, ASSETS_DIR, MAX_BYTES };
