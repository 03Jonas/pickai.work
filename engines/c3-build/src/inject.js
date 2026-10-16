/**
 * pickai.work · C3 引擎 · 占位符注入 + 风格 token + 页面裁剪
 * 纯字符串替换：{{xxx}} → fieldMap[xxx]（缺值保底保留原占位符，开发期可发现）
 */

const path = require('node:path');
const fs = require('node:fs');

const PLACEHOLDER_RE = /\{\{([a-zA-Z0-9_]+)\}\}/g;

/**
 * @param {Object} args
 * @param {string} args.workdir - 项目工作目录
 * @param {Object} args.fieldMap - 占位符 → 值
 * @param {Object} args.style - 风格 token（CSS 变量值）
 * @param {string[]} args.wantedPages - 保留的页面文件名（含 .html）
 * @param {string} args.pagesDir - 页面目录（相对 workdir）
 * @returns {{ filesWritten: number, pageFiles: string[] }}
 */
function injectAll({ workdir, fieldMap, style, wantedPages, pagesDir }) {
  // 1) 合并 fieldMap（fieldMap 在前，style 在后，避免 style 覆盖站点字段）
  const merged = { ...style, ...fieldMap };

  // 2) 遍历所有文件
  const targets = walkTextFiles(workdir);
  let filesWritten = 0;
  for (const fp of targets) {
    const rel = path.relative(workdir, fp);
    let text = fs.readFileSync(fp, 'utf8');
    const before = text;
    text = text.replace(PLACEHOLDER_RE, (_, key) => {
      const v = merged[key];
      if (v === undefined || v === null) return `{{${key}}}`; // 缺值保留占位符
      return String(v);
    });
    if (text !== before) {
      fs.writeFileSync(fp, text, 'utf8');
      filesWritten += 1;
    }
  }

  // 3) 页面裁剪：移除不在 wantedPages 的 HTML（删除不计入 filesWritten，它只统计实际写入）
  const pagesAbs = path.join(workdir, pagesDir);
  const pageFiles = [];
  if (fs.existsSync(pagesAbs)) {
    for (const name of fs.readdirSync(pagesAbs)) {
      if (!name.endsWith('.html')) continue;
      if (wantedPages.includes(name)) {
        pageFiles.push(path.join(pagesAbs, name));
      } else {
        fs.unlinkSync(path.join(pagesAbs, name));
      }
    }
  }

  return { filesWritten, pageFiles };
}

/** 遍历目录下所有文本文件（HTML/CSS/JS/MD/JSON） */
function walkTextFiles(dir) {
  const out = [];
  const stack = [dir];
  while (stack.length) {
    const cur = stack.pop();
    let entries;
    try { entries = fs.readdirSync(cur, { withFileTypes: true }); } catch { continue; }
    for (const e of entries) {
      const fp = path.join(cur, e.name);
      if (e.isDirectory()) {
        // 跳过 node_modules / .git
        if (e.name === 'node_modules' || e.name === '.git') continue;
        stack.push(fp);
      } else if (e.isFile()) {
        if (/\.(html|css|js|md|json|svg|txt)$/i.test(e.name)) out.push(fp);
      }
    }
  }
  return out;
}

module.exports = { injectAll, PLACEHOLDER_RE };
