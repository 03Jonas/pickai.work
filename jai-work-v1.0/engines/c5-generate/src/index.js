/**
 * JAI-work · C5 生成引擎（T4 · LLM 写代码闭环 · 阶段 1 静态页）
 * 职责：PRD → 逐页调用 LLM 生成静态站文件树 → 解析校验 → 返回 files
 *
 * 设计要点（docs/jai-work-v1.0/07-LLM生成闭环-技术方案/07-LLM生成闭环-技术方案.md §2）：
 * 1. 逐页生成：第 1 次调用出 assets/styles.css + home.html（定基调），后续每页一次
 * 2. few-shot 锚点：site 脚手架单页裁剪示例，让 LLM 看着合格样例写
 * 3. 安全围栏：path 白名单 / 入口必含 home.html / 单文件 ≤200KB / 文件数 ≤12
 *    / JS 语法 new Function / HTML 必含 DOCTYPE 与 </html> / 本地资源引用核对
 * 4. 静默降级：caller=null（无可用 Key）→ {ok:false, error:'no_llm'}，编排器走模板
 * 5. 修复循环：attempt>1 且 errors 非空时，prompt 切换为「修复」模式（只重生成失败文件）
 * 6. 演示账号凭据：产物涉及账号时强制「用户名 admin + 平台下发的随机 8 位密码」，
 *    禁弱口令（规范源 = docs/jai-work-v1.0/02-原型说明/JAI-work-流程内核v1.md §3.3）
 *    —— 密码由编排器 makeCredentials() 生成后传入，平台不让 LLM 自己编（避免重复/不合规）
 *
 * 本引擎只管「把 PRD 变成一棵合法的文件树」；试跑/修复编排/打包归 T5/T6/编排器。
 */

const path = require('node:path');
const fs = require('node:fs');
const { STYLE_PRESETS } = require('../../c3-build/src/index');

// ---- 约束常量（方案 §2.3）----
const MAX_FILE_BYTES = 200 * 1024;
const MAX_FILES = 12;
const PATH_RE_HTML = /^[a-z0-9][a-z0-9-]*\.html$/;
const PATH_RE_ASSET = /^assets\/[a-z0-9][a-z0-9-]*\.(css|js)$/;
const REQUIRED_ENTRY = 'home.html';

// 默认页面清单（编排器按模式传 pages 时以传入为准；此为兜底 = site 5 页）
const SITE_PAGES = ['home.html', 'about.html', 'service.html', 'contact.html', 'activity.html'];

// 模式 → few-shot 锚点脚手架目录（只作「合格样例」参考，模板结构知识由内置 skill 承载）
const MODE_SCAFFOLD = { site: 'site', portal: 'content', tool: 'form', doc: 'content', chat: 'site' };

// few-shot 锚点：home.html 裁剪上限（控制 prompt 大小）
const FEWSHOT_HTML_CHARS = 4000;
const FEWSHOT_CSS_CHARS = 1200;

// 生成参数（方案 §2.2）
const GEN_OPTS = { maxTokens: 8192, temperature: 0.7, timeout: 120000, json: true };

// ---- 演示账号凭据（产品硬规则 · 2026-09-30 定案）----
// 产物若涉及账号体系（登录/注册/后台），演示账号一律「用户名 admin + 随机 8 位密码」，
// 禁止 admin/123456 这类弱口令。密码由平台生成后下发（不让 LLM 自己编，避免重复/不合规）。
// 规则源：docs/jai-work-v1.0/02-原型说明/JAI-work-流程内核v1.md §3.3
const CRED_USERNAME = 'admin';
const CRED_CHARS = {
  upper: 'ABCDEFGHJKMNPQRSTUVWXYZ', // 剔除 I/O
  lower: 'abcdefghijkmnpqrstuvwxyz', // 剔除 l/o
  digit: '23456789', // 剔除 0/1
};

/** 生成 8 位随机密码：大小写字母 + 数字各至少一个，剔除易混字符（0/O/o/1/l/I） */
function makeCredentials() {
  const all = CRED_CHARS.upper + CRED_CHARS.lower + CRED_CHARS.digit;
  const pick = (s) => s[Math.floor(Math.random() * s.length)];
  const chars = [pick(CRED_CHARS.upper), pick(CRED_CHARS.lower), pick(CRED_CHARS.digit)];
  while (chars.length < 8) chars.push(pick(all));
  for (let i = chars.length - 1; i > 0; i--) { // 洗牌，避免前三位固定为「大写+小写+数字」的规律
    const j = Math.floor(Math.random() * (i + 1));
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return { username: CRED_USERNAME, password: chars.join('') };
}

/** 产物是否真的用到了下发密码（8 位随机串偶然撞车概率可忽略）→ 决定要不要展示给用户 */
function detectCredentialUse(files, cred) {
  if (!cred || !cred.password || !Array.isArray(files)) return false;
  return files.some((f) => f && typeof f.content === 'string' && f.content.includes(cred.password));
}

/** 凭据硬规则文本（拼进生成 prompt 的硬性要求；无凭据时返回 null） */
function credentialRule(cred) {
  if (!cred || !cred.password) return null;
  return `若本站/本页涉及登录、注册或后台管理：演示账号用户名固定为 ${cred.username}，密码必须使用 ${cred.password}；`
    + '禁止使用 123456 / admin888 / 000000 等弱口令，禁止自行编造其他密码，也不要把密码写成"默认密码""见文档"之类的占位说明';
}

// ---- 工具 ----
function readFewshot(mode) {
  const dir = MODE_SCAFFOLD[mode] || 'site';
  const pagesDir = path.join(__dirname, `../../../scaffolds/${dir}/src/pages`);
  const out = { html: '', css: '' };
  try {
    out.html = fs.readFileSync(path.join(pagesDir, 'home.html'), 'utf8');
  } catch { /* 脚手架缺失时无锚点，纯指令生成 */ }
  try {
    out.css = fs.readFileSync(path.join(pagesDir, 'assets/styles.css'), 'utf8');
  } catch { /* 同上 */ }
  return out;
}

function truncate(s, n) {
  if (!s || s.length <= n) return s || '';
  return s.slice(0, n) + '\n<!-- ……（示例截断，保持同等质量与结构） -->';
}

/** PRD → 生成用的摘要文本（控制大小，只保留 LLM 需要的字段） */
function prdSummary(prd, answerJson) {
  const p = prd || {};
  const styleKey = (answerJson?.user?.U5?.label || 'business').toLowerCase();
  const preset = STYLE_PRESETS[styleKey] || STYLE_PRESETS.business;
  const lines = [];
  lines.push(`站点名称：${p.project?.name || '未命名'}`);
  lines.push(`业务描述：${p.project?.desc || ''}`);
  if (p.features?.length) {
    lines.push('核心功能：');
    for (const f of p.features) lines.push(`- ${f.label || f.id}：${f.desc || ''}`);
  }
  if (Array.isArray(p.pages) && p.pages.length) {
    lines.push(`页面规划：${p.pages.map((x) => `${x.name}(${x.route})`).join('、')}`);
  }
  lines.push(`视觉风格：主色 ${preset.primaryColor}，辅色 ${preset.primaryColorSoft}，圆角 ${preset.radius}，背景 ${preset.bgColor}，文字色 ${preset.textColor}`);
  // 「上传文档建站」模式：文档原文即核心素材，必须进 prompt（截断防超长）
  const docText = String(answerJson?.meta?.doc_text || '').trim();
  if (docText) {
    lines.push('');
    lines.push('## 用户上传的文档原文（本站内容素材以此为准，不要编造与之冲突的信息）');
    lines.push(docText.slice(0, 6000));
  }
  return lines.join('\n');
}

// ---- 解析与校验（方案 §2.3，独立导出供单测）----

/** 宽松提取 LLM 输出中的文件树 JSON（复用 llm.cjs 同款思路：剥代码块、取首个 JSON） */
function parseFileTree(rawText) {
  if (typeof rawText !== 'string' || !rawText.trim()) return { ok: false, error: 'LLM 输出为空' };
  const m = rawText.match(/\{[\s\S]*\}/);
  if (!m) return { ok: false, error: 'LLM 输出中未找到 JSON' };
  let o;
  try { o = JSON.parse(m[0]); } catch (e) { return { ok: false, error: `JSON 解析失败: ${e.message}` }; }
  if (!o || typeof o !== 'object' || !Array.isArray(o.files)) {
    return { ok: false, error: 'JSON 结构不符（缺少 files 数组）' };
  }
  const files = [];
  for (const f of o.files) {
    if (!f || typeof f.path !== 'string' || typeof f.content !== 'string') {
      return { ok: false, error: 'files 元素须含 path 与 content 字符串' };
    }
    files.push({ path: f.path.trim(), content: f.content });
  }
  return { ok: true, files };
}

/** JS 语法检查（仅查语法不执行） */
function jsSyntaxOk(src) {
  try { new Function(src); return true; } catch { return false; }
}

/** 收集 HTML 中引用的本地资源（assets/* 与同目录 .html） */
function localRefs(html) {
  const refs = new Set();
  const re = /(?:href|src)=["']([^"']+)["']/g;
  let m;
  while ((m = re.exec(html))) {
    const u = m[1];
    // 跳过：锚点、任意 URI scheme（http/https/tel/mailto/sms/whatsapp…，RFC 3986 scheme 语法）
    if (u.startsWith('#') || u.startsWith('data:') || /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(u)) continue;
    if (u.startsWith('/') || u.startsWith('..')) continue; // 越界引用由白名单兜底拦截
    refs.add(u.replace(/[?#].*$/, ''));
  }
  return [...refs];
}

/**
 * 文件树校验（安全围栏 + 完整性）
 * @returns {{ ok: true, files: Array }} 或 { ok:false, errors:[{type,file,message}] }
 */
function validateFileTree(files) {
  const errors = [];
  if (!Array.isArray(files) || !files.length) {
    return { ok: false, errors: [{ type: 'GENERATE_PARSE', file: '-', message: '文件树为空' }] };
  }
  if (files.length > MAX_FILES) {
    errors.push({ type: 'GENERATE_PARSE', file: '-', message: `文件数 ${files.length} 超上限 ${MAX_FILES}` });
  }
  const paths = new Set();
  let hasEntry = false;
  for (const f of files) {
    const p = f.path;
    // path 白名单：禁绝对路径 / 穿越扩展名（沙箱 ROOT 绑 src/pages）
    if (!PATH_RE_HTML.test(p) && !PATH_RE_ASSET.test(p)) {
      errors.push({ type: 'GENERATE_PARSE', file: p, message: 'path 不在白名单内（仅允许 xxx.html 与 assets/*.css|js）' });
      continue;
    }
    if (p.includes('..') || path.isAbsolute(p)) {
      errors.push({ type: 'GENERATE_PARSE', file: p, message: 'path 含穿越或绝对路径' });
      continue;
    }
    if (paths.has(p)) {
      errors.push({ type: 'GENERATE_PARSE', file: p, message: 'path 重复' });
      continue;
    }
    paths.add(p);
    if (p === REQUIRED_ENTRY) hasEntry = true;
    // 大小上限
    const bytes = Buffer.byteLength(f.content, 'utf8');
    if (bytes > MAX_FILE_BYTES) {
      errors.push({ type: 'GENERATE_PARSE', file: p, message: `文件 ${bytes} 字节超上限 ${MAX_FILE_BYTES}` });
    }
    // 语法/截断检查
    if (p.endsWith('.js') && !jsSyntaxOk(f.content)) {
      errors.push({ type: 'SYNTAX', file: p, message: 'JS 语法错误（new Function 解析失败）' });
    }
    if (p.endsWith('.html')) {
      if (!/<!DOCTYPE/i.test(f.content)) {
        errors.push({ type: 'SYNTAX', file: p, message: 'HTML 缺少 <!DOCTYPE（疑似截断）' });
      }
      if (!/<\/html>/i.test(f.content)) {
        errors.push({ type: 'SYNTAX', file: p, message: 'HTML 缺少 </html>（疑似截断）' });
      }
      // 本地资源引用核对（只对当前文件树内已存在的路径报错；跨页引用也合法）
      for (const ref of localRefs(f.content)) {
        if (!paths.has(ref) && !files.some((x) => x.path === ref)) {
          errors.push({ type: 'REFERENCE', file: p, message: `引用了不存在的本地资源: ${ref}` });
        }
      }
    }
  }
  if (!hasEntry) {
    errors.push({ type: 'GENERATE_PARSE', file: REQUIRED_ENTRY, message: `缺少入口 ${REQUIRED_ENTRY}（打包管线固定假设）` });
  }
  return errors.length ? { ok: false, errors } : { ok: true, files };
}

// ---- Prompt 组装 ----

const SYSTEM_PROMPT = '你是 JAI-work 平台的静态网站生成引擎。只输出符合要求的 JSON，不输出解释性文字。全程简体中文内容，代码规范整洁，适配手机端。';

function anchorPrompt(prd, answerJson, fewshot, targetPages, cred) {
  const pageList = targetPages.join(' / ');
  const credLine = credentialRule(cred);
  return [
    '为下面的项目生成一个完整静态网站的【设计基调文件】：assets/styles.css 与 home.html。',
    '',
    '## 项目信息',
    prdSummary(prd, answerJson),
    '',
    '## 硬性要求',
    '1. 输出 JSON：{"files":[{"path":"assets/styles.css","content":"..."},{"path":"home.html","content":"..."}],"designNotes":"一句话设计说明"}',
    '2. path 只能是 xxx.html 或 assets/*.css|js；入口必须叫 home.html',
    '3. styles.css 用 CSS 变量（--color-primary 等），按上面的视觉风格取色',
    '4. home.html 是本项目的入口页，页面结构按下方「领域知识包」里给出的区块顺序来做；手机端可用；引用 assets/styles.css 与 assets/main.js',
    `5. 导航只能链接到本站页面（${pageList}）或本地资源，禁外链脚本`,
    '6. 内容要贴合业务描述，文案真实可信，不用占位废话',
    ...(credLine ? [`7. ${credLine}`] : []),
    '',
    '## 合格示例（结构参考，禁止照抄内容）',
    '--- 示例 home.html（截断）---',
    truncate(fewshot.html, FEWSHOT_HTML_CHARS),
    '--- 示例 styles.css（截断）---',
    truncate(fewshot.css, FEWSHOT_CSS_CHARS),
  ].join('\n');
}

function pagePrompt(prd, answerJson, anchor, pageName, targetPages, cred) {
  const p = prd || {};
  const pageMeta = (Array.isArray(p.pages) ? p.pages : []).find((x) => x.route === pageName);
  const others = targetPages.filter((x) => x !== pageName);
  return [
    `为下面的项目生成静态页面【${pageName}】。`,
    '',
    '## 项目信息',
    prdSummary(prd, answerJson),
    '',
    pageMeta ? `## 本页定位\n${pageMeta.name}：路由 ${pageMeta.route}` : `## 本页定位\n${pageName}`,
    '',
    '## 硬性要求',
    '1. 输出 JSON：{"files":[{"path":"' + pageName + '","content":"..."}]}',
    '2. 页面结构与已生成的 home.html 保持同一设计体系（导航/页脚/配色一致）',
    `3. 导航链接与 home.html 完全一致（共 ${targetPages.length} 页：${targetPages.join('/')}），当前页加 active 样式`,
    `4. 本页只做 ${pageName} 该做的事，不要重复堆砌其他页面（${others.join('/')}）的内容；引用 assets/styles.css 与 assets/main.js；内容贴合业务；手机端可用`,
    credentialRule(cred) ? `5. ${credentialRule(cred)}` : '',
    '',
    '## 已生成的 home.html（设计锚点，保持风格一致）',
    truncate(anchor.homeHtml, FEWSHOT_HTML_CHARS),
    anchor.designNotes ? `## 设计说明\n${anchor.designNotes}` : '',
  ].filter(Boolean).join('\n');
}

function fixPrompt(prd, answerJson, files, errors, cred) {
  const errLines = errors.slice(0, 10).map((e) => `- [${e.type}] ${e.file}：${e.message}`).join('\n');
  const brokenFile = errors.find((e) => e.file && e.file !== '-' && files.some((f) => f.path === e.file));
  const brokenSrc = brokenFile ? files.find((f) => f.path === brokenFile.file) : null;
  return [
    '你之前生成的静态网站文件在自动检查中发现了问题，请修复并重新输出。',
    '',
    '## 项目信息',
    prdSummary(prd, answerJson),
    '',
    '## 发现的问题',
    errLines,
    '',
    '## 硬性要求',
    '1. 输出 JSON：{"files":[...]}，只包含【需要修复或缺失】的文件（path+content 全量给出）',
    '2. path 只能是 xxx.html 或 assets/*.css|js；home.html 必须存在且完整',
    '3. HTML 必须以 <!DOCTYPE html> 开头、以 </html> 结尾；JS 必须语法正确；引用的本地资源必须在 files 中给出',
    credentialRule(cred) ? `4. ${credentialRule(cred)}` : '',
    '',
    brokenSrc ? `## 问题文件当前内容（${brokenSrc.path}，截断）\n` + truncate(brokenSrc.content, 6000) : '',
  ].filter(Boolean).join('\n');
}

/**
 * 拼节点附加内容（中台工作流「提示词覆盖 + skill 挂载」）：
 * 生成/修复节点的 prompt 含必须遵守的输出协议（JSON/path 约束），整体替换会让产物必坏，
 * 故采用「追加」语义：管理员补充要求 + 领域知识包，拼在协议要求之后。
 * （对话/PRD 节点是纯人设提示词，走 system 整体替换，见 llm.cjs opts.systemPrompt）
 */
function withExtras(base, override, skillText) {
  const parts = [base];
  if (override) parts.push('', '## 管理员补充要求（在不违反上述输出格式的前提下优先遵守）', override);
  if (skillText) parts.push('', '## 领域知识包（skill，生成内容应体现这些领域知识）', skillText);
  return parts.join('\n');
}

// ---- 主入口 ----

/**
 * 生成静态站文件树
 * @param {Object} args
 * @param {Object} args.prd - C2 输出 PRD
 * @param {Object} args.answerJson - 对话答案字典
 * @param {Function|null} args.caller - LLM 调用器（llm.cjs makeCaller 产物；null → no_llm）
 * @param {string} [args.mode] - 工作模式（site/portal/tool/doc/chat）：决定 few-shot 锚点脚手架
 * @param {number} [args.attempt] - 修复轮次（1 起）
 * @param {Array} [args.errors] - 上一轮探测错误（{type,file,message}）
 * @param {Array} [args.prevFiles] - 上一轮生成的文件树（修复模式合并用）
 * @param {string[]} [args.pages] - 目标页面清单（编排器按模式下发；默认 site 5 页）
 * @param {{generate?:string, fix?:string}} [args.prompts] - 管理员提示词覆盖（节点级）
 * @param {{generate?:string, fix?:string}} [args.skillTexts] - 挂载 skill 的拼接文本
 * @param {{username:string, password:string}} [args.credentials] - 平台下发的演示账号凭据
 *        （产物涉及账号时强制使用；由编排器 makeCredentials() 生成，见本文件顶部说明）
 * @returns {Promise<{ok:true, files, summary, attemptsLog: string[]}|{ok:false, error, errors?, stage?}>}
 */
async function generate({ prd, answerJson, caller, mode = 'site', scaffoldMode, attempt = 1, errors = [], prevFiles = [], pages, prompts = {}, skillTexts = {}, credentials = null }) {
  const attemptsLog = [];
  if (!caller) return { ok: false, error: 'no_llm' };

  // 页面清单：编排器按模式下发（显式传空数组 = 真的没有页面 → 报错）；未传则回退 site 5 页
  const targetPages = (Array.isArray(pages) ? pages : SITE_PAGES).filter((p) => PATH_RE_HTML.test(p));
  if (!targetPages.length) return { ok: false, error: '目标页面清单为空', stage: 'validate' };

  // ---- 修复模式：只补失败文件 ----
  if (attempt > 1 && errors && errors.length) {
    const r = await caller(withExtras(fixPrompt(prd, answerJson, prevFiles, errors, credentials), prompts.fix, skillTexts.fix), GEN_OPTS);
    attemptsLog.push(`修复调用（attempt ${attempt}）`);
    if (!r) return { ok: false, error: 'LLM 修复调用失败', stage: 'call' };
    const parsed = parseFileTree(r);
    if (!parsed.ok) return { ok: false, error: parsed.error, errors, stage: 'parse' };
    // 修复输出与上一轮全量文件合并（新的覆盖旧的），再整体校验
    const byPath = new Map(prevFiles.map((f) => [f.path, f]));
    for (const f of parsed.files) byPath.set(f.path, f);
    const merged = [...byPath.values()];
    const v = validateFileTree(merged);
    if (!v.ok) return { ok: false, error: '修复后仍校验失败', errors: v.errors, stage: 'validate' };
    return { ok: true, files: v.files, summary: `attempt ${attempt} 修复生成`, attemptsLog };
  }

  // ---- 标准模式：锚点页 → 逐页 ----
  // scaffoldMode：自定义（中台新建的细分）模式没有自己的脚手架，取基础模式的做 few-shot 锚点
  const fewshot = readFewshot(scaffoldMode || mode);

  // 1) 锚点：styles.css + home.html
  let raw = await caller(withExtras(anchorPrompt(prd, answerJson, fewshot, targetPages, credentials), prompts.generate, skillTexts.generate), GEN_OPTS);
  attemptsLog.push('锚点生成（styles.css + home.html）');
  if (!raw) return { ok: false, error: 'LLM 锚点调用失败', stage: 'call' };
  let parsed = parseFileTree(raw);
  if (!parsed.ok) return { ok: false, error: parsed.error, stage: 'parse' };
  let designNotes = '';
  try { designNotes = String(JSON.parse(raw.match(/\{[\s\S]*\}/)[0]).designNotes || ''); } catch { /* 可选字段 */ }

  // 锚点轻校验（先不卡死：home 引用的 main.js 由后续补齐）
  const hasAnchorHtml = parsed.files.some((f) => f.path === REQUIRED_ENTRY);
  if (!hasAnchorHtml) {
    // 缺入口属可修复问题 → 走 validate 通道（修复循环），不直接判死
    return {
      ok: false,
      error: '锚点输出缺少 home.html',
      stage: 'validate',
      errors: [{ type: 'GENERATE_PARSE', file: REQUIRED_ENTRY, message: `缺少入口 ${REQUIRED_ENTRY}` }],
    };
  }

  const byPath = new Map(parsed.files.map((f) => [f.path, f]));
  const anchor = { homeHtml: byPath.get(REQUIRED_ENTRY).content, designNotes };

  // 2) 其余页面逐页生成（带 main.js 补齐）
  if (!byPath.has('assets/main.js')) {
    byPath.set('assets/main.js', {
      path: 'assets/main.js',
      content: [
        '// JAI-work 生成 · 通用交互',
        "document.addEventListener('DOMContentLoaded', function () {",
        "  const t = document.querySelector('.nav-toggle');",
        "  const l = document.querySelector('.nav-links');",
        '  if (t && l) t.addEventListener(\'click\', function () { l.classList.toggle(\'open\'); });',
        '});',
      ].join('\n'),
    });
  }

  for (const pageName of targetPages) {
    if (pageName === REQUIRED_ENTRY) continue;
    raw = await caller(withExtras(pagePrompt(prd, answerJson, anchor, pageName, targetPages, credentials), prompts.generate, skillTexts.generate), GEN_OPTS);
    attemptsLog.push(`页面生成（${pageName}）`);
    if (!raw) return { ok: false, error: `LLM ${pageName} 调用失败`, stage: 'call' };
    parsed = parseFileTree(raw);
    if (!parsed.ok) return { ok: false, error: `${pageName}: ${parsed.error}`, stage: 'parse' };
    for (const f of parsed.files) byPath.set(f.path, f);
  }

  // 3) 全量校验（安全围栏 + 完整性 + 资源引用）
  const all = [...byPath.values()];
  const v = validateFileTree(all);
  if (!v.ok) return { ok: false, error: '文件树校验失败', errors: v.errors, stage: 'validate' };

  return { ok: true, files: v.files, summary: designNotes || 'LLM 生成静态站', attemptsLog };
}

module.exports = { generate, parseFileTree, validateFileTree, jsSyntaxOk, localRefs, SITE_PAGES, MAX_FILES, MAX_FILE_BYTES, makeCredentials, detectCredentialUse, credentialRule, CRED_USERNAME };
