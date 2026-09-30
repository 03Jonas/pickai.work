/**
 * JAI-work · C5 生成引擎 · 静态探测器（T5 · 错误分类回传）
 * 职责：沙箱试跑后对产物做纯静态探测（D1 决策：不装无头浏览器）
 *
 * 检查项（docs/jai-work-v1.0/07-LLM生成闭环-技术方案/07-LLM生成闭环-技术方案.md §3）：
 * | 检查项       | 方法                      | 错误类型    |
 * | 页面可达     | HTTP GET 200              | HTTP        |
 * | 页面非空     | body > 100 字节           | EMPTY       |
 * | 无占位符残留 | {{xxx}} 扫描              | PLACEHOLDER |
 * | 资源可达     | 页内引用本地资源 GET 200  | REFERENCE   |
 *
 * 错误对象统一 { type, file, message }；与 c5 校验错误同构，修复 prompt 可直接消费。
 */

const fs = require('node:fs');
const path = require('node:path');
const { localRefs } = require('./index');

const EMPTY_BODY_BYTES = 100;
const HTTP_TIMEOUT_MS = 5000;

/** HTTP GET（返回 status + body；失败不抛错，返回 {error}） */
function fetchUrl(url) {
  return new Promise((resolve) => {
    const http = require('node:http');
    const req = http.get(url, (res) => {
      let data = '';
      res.on('data', (c) => { data += c; });
      res.on('end', () => resolve({ status: res.statusCode, body: data }));
    });
    req.on('error', (e) => resolve({ error: e.message }));
    req.setTimeout(HTTP_TIMEOUT_MS, () => { req.destroy(); resolve({ error: 'timeout' }); });
  });
}

/**
 * 静态探测
 * @param {Object} args
 * @param {string} args.previewUrl - 沙箱预览地址（http://localhost:xxxx）
 * @param {string[]} args.pages - 页面文件名（home.html 等）
 * @param {string} args.workdir - 产物目录（workdir/src/pages），用于收集资源引用
 * @returns {Promise<{ok: boolean, errors: Array<{type,file,message}>}>}
 */
async function probe({ previewUrl, pages, workdir }) {
  const errors = [];

  for (const page of pages) {
    // 1) 页面可达 + 非空 + 无占位符
    const r = await fetchUrl(`${previewUrl}/${page}`);
    if (r.error) {
      errors.push({ type: 'HTTP', file: page, message: `请求失败: ${r.error}` });
      continue;
    }
    if (r.status !== 200) {
      errors.push({ type: 'HTTP', file: page, message: `HTTP ${r.status}` });
      continue;
    }
    if (Buffer.byteLength(r.body, 'utf8') <= EMPTY_BODY_BYTES) {
      errors.push({ type: 'EMPTY', file: page, message: `页面内容仅 ${Buffer.byteLength(r.body, 'utf8')} 字节（疑似白屏）` });
    }
    const leftover = r.body.match(/\{\{[a-zA-Z0-9_]+\}\}/);
    if (leftover) {
      errors.push({ type: 'PLACEHOLDER', file: page, message: `占位符残留 ${leftover[0]}` });
    }

    // 2) 页内引用的本地资源可达
    for (const ref of localRefs(r.body)) {
      const refRes = await fetchUrl(`${previewUrl}/${ref}`);
      if (refRes.error || refRes.status !== 200) {
        errors.push({ type: 'REFERENCE', file: page, message: `资源 ${ref} 不可达（${refRes.error || refRes.status}）` });
      }
    }
  }

  return { ok: errors.length === 0, errors };
}

/**
 * 从文件树（未落盘时）探测：语法/截断/引用完整性（写盘前快速失败路径）
 * 与 validateFileTree 的差别：不做安全围栏（path 白名单等），只做可交付性检查
 */
function probeFiles(files) {
  const errors = [];
  const paths = new Set(files.map((f) => f.path));
  for (const f of files) {
    if (f.path.endsWith('.html')) {
      if (!/<!DOCTYPE/i.test(f.content)) errors.push({ type: 'SYNTAX', file: f.path, message: '缺 <!DOCTYPE（疑似截断）' });
      if (!/<\/html>/i.test(f.content)) errors.push({ type: 'SYNTAX', file: f.path, message: '缺 </html>（疑似截断）' });
      for (const ref of localRefs(f.content)) {
        if (!paths.has(ref)) errors.push({ type: 'REFERENCE', file: f.path, message: `引用不存在的本地资源: ${ref}` });
      }
    }
  }
  return { ok: errors.length === 0, errors };
}

module.exports = { probe, probeFiles, fetchUrl };
