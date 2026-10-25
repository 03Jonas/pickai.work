/**
 * pickai.work · C5 生成引擎（T4 · LLM 写代码闭环 · 阶段 1 静态页）
 * 职责：PRD → 逐页调用 LLM 生成静态站文件树 → 解析校验 → 返回 files
 *
 * 设计要点（docs/02-技术方案/07-LLM生成闭环-技术方案.md §2）：
 * 1. 逐页生成：第 1 次调用出 assets/styles.css + home.html（定基调），后续每页一次
 * 2. few-shot 锚点：site 脚手架单页裁剪示例，让 LLM 看着合格样例写
 * 3. 安全围栏：path 白名单 / 入口必含 home.html / 单文件 ≤200KB / 文件数 ≤12
 *    / JS 语法 new Function / HTML 必含 DOCTYPE 与 </html> / 本地资源引用核对
 * 4. 静默降级：caller=null（无可用 Key）→ {ok:false, error:'no_llm'}，编排器走模板
 * 5. 修复循环：attempt>1 且 errors 非空时，prompt 切换为「修复」模式（只重生成失败文件）
 * 6. 演示账号凭据：产物涉及账号时强制「用户名 admin + 平台下发的随机 8 位密码」，
 *    禁弱口令（规范源 = docs/02-技术方案/pickai.work-流程内核v1.md §3.3）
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

// ---- T11：带后端产物（runtime = 'node'）----
// node 模式额外允许两个固定路径；其余规则不变（仍是白名单，不做任意文件放开）
const PATH_RE_PKG = /^package\.json$/;
const PATH_RE_SERVER = /^server\.js$/;
/**
 * 允许的运行时依赖（**版本锁死**，仅 express 类微框架）。
 * 白名单是安全边界：不在表内的一律拒绝 —— 天然挡住 native 模块（需编译）、
 * 也挡住任何「偷偷拉包」的供应链风险。
 */
const ALLOWED_DEPS = { express: '4.19.2' };

// 默认页面清单（编排器按模式传 pages 时以传入为准；此为兜底 = site 5 页）
const SITE_PAGES = ['home.html', 'about.html', 'service.html', 'contact.html', 'activity.html'];

// 注（2026-10-02 移除）：原「模式 → 脚手架 few-shot」机制已删除，scaffolds/ 目录一并移除。
// 生成时的**代码规范与结构参考**改由挂载的 Skill（领域知识包）+ 知识库（参考资料）提供，
// 不再受预设模板约束风格与目录结构 —— 需要补充规范时从这两个维度加即可。

// 逐页生成时，把「锚点首页 HTML」喂给后续页面的截断上限（控制 prompt 大小；与脚手架无关）
const ANCHOR_HTML_CHARS = 4000;

// 生成参数（方案 §2.2）
const GEN_OPTS = { maxTokens: 8192, temperature: 0.7, timeout: 120000, json: true };

// ---- 演示账号凭据（产品硬规则 · 2026-09-30 定案）----
// 产物若涉及账号体系（登录/注册/后台），演示账号一律「用户名 admin + 随机 8 位密码」，
// 禁止 admin/123456 这类弱口令。密码由平台生成后下发（不让 LLM 自己编，避免重复/不合规）。
// 规则源：docs/02-技术方案/pickai.work-流程内核v1.md §3.3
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
function truncate(s, n) {
  if (!s || s.length <= n) return s || '';
  return s.slice(0, n) + '\n<!-- ……（示例截断，保持同等质量与结构） -->';
}

/** 纯文本截断（不加任何标记 —— 源码被截断后不能插入 HTML 注释，那会污染产物） */
function clip(s, n) {
  const t = String(s || '');
  if (t.length <= n) return t;
  return t.slice(0, n) + '\n/* ……（上文已截断） */';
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
/** package.json 校验（T11）：依赖白名单 + 版本锁死 + 禁 devDependencies + start 脚本约定 */
function checkPackageJson(content) {
  let pkg;
  try { pkg = JSON.parse(content); } catch {
    return [{ type: 'GENERATE_PARSE', file: 'package.json', message: 'package.json 不是合法 JSON' }];
  }
  const errors = [];
  const deps = pkg.dependencies || {};
  for (const [name, ver] of Object.entries(deps)) {
    if (!Object.prototype.hasOwnProperty.call(ALLOWED_DEPS, name)) {
      errors.push({
        type: 'GENERATE_PARSE', file: 'package.json',
        message: `依赖 ${name} 不在白名单内（仅允许：${Object.keys(ALLOWED_DEPS).join('、')}）`,
      });
      continue;
    }
    if (String(ver) !== ALLOWED_DEPS[name]) {
      errors.push({
        type: 'GENERATE_PARSE', file: 'package.json',
        message: `依赖 ${name} 版本必须锁死为 ${ALLOWED_DEPS[name]}（当前 ${ver}，不接受 ^ ~ * latest）`,
      });
    }
  }
  if (pkg.devDependencies && Object.keys(pkg.devDependencies).length) {
    errors.push({ type: 'GENERATE_PARSE', file: 'package.json', message: '不允许 devDependencies（生产镜像不装开发依赖）' });
  }
  const start = pkg.scripts && pkg.scripts.start;
  if (!start || !/node\s+server\.js/.test(String(start))) {
    errors.push({ type: 'GENERATE_PARSE', file: 'package.json', message: 'scripts.start 必须为 "node server.js"' });
  }
  return errors;
}

/** server.js 校验（T11）：必须监听 PORT、实现 /api/health、禁 child_process、语法可解析 */
function checkServerJs(content) {
  const errors = [];
  if (!/process\.env\.PORT/.test(content)) {
    errors.push({ type: 'GENERATE_PARSE', file: 'server.js', message: 'server.js 必须监听 process.env.PORT' });
  }
  if (!/\/api\/health/.test(content)) {
    errors.push({ type: 'GENERATE_PARSE', file: 'server.js', message: 'server.js 必须实现 GET /api/health（探测依赖）' });
  }
  if (/child_process/.test(content)) {
    errors.push({ type: 'GENERATE_PARSE', file: 'server.js', message: 'server.js 不得引用 child_process' });
  }
  if (!jsSyntaxOk(content)) {
    errors.push({ type: 'SYNTAX', file: 'server.js', message: 'server.js 语法错误（new Function 解析失败）' });
  }
  return errors;
}

/**
 * 文件树校验（安全围栏 + 完整性）
 * @param {Array} files
 * @param {{runtime?:'static'|'node'}} [opts] runtime=node 时额外放行 package.json / server.js
 * @returns {{ ok: true, files: Array }} 或 { ok:false, errors:[{type,file,message}] }
 */
function validateFileTree(files, { runtime = 'static' } = {}) {
  const isNode = runtime === 'node';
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
    const allowed = PATH_RE_HTML.test(p) || PATH_RE_ASSET.test(p)
      || (isNode && (PATH_RE_PKG.test(p) || PATH_RE_SERVER.test(p)));
    if (!allowed) {
      errors.push({
        type: 'GENERATE_PARSE', file: p,
        message: isNode
          ? 'path 不在白名单内（仅允许 xxx.html / assets/*.css|js / package.json / server.js）'
          : 'path 不在白名单内（仅允许 xxx.html 与 assets/*.css|js）',
      });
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
    // assets/*.js 走通用语法检查；server.js 由 checkServerJs 统一处理（避免重复报错）
    if (PATH_RE_ASSET.test(p) && p.endsWith('.js') && !jsSyntaxOk(f.content)) {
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
    // T11：node 模式的两个固定文件走专项校验（依赖白名单 / 服务端约定）
    if (isNode && PATH_RE_PKG.test(p)) errors.push(...checkPackageJson(f.content));
    if (isNode && PATH_RE_SERVER.test(p)) errors.push(...checkServerJs(f.content));
  }
  if (!hasEntry) {
    errors.push({ type: 'GENERATE_PARSE', file: REQUIRED_ENTRY, message: `缺少入口 ${REQUIRED_ENTRY}（打包管线固定假设）` });
  }
  // T11：node 模式必须同时具备 server.js 与 package.json（容器启动依赖）
  if (isNode) {
    if (!paths.has('server.js')) {
      errors.push({ type: 'GENERATE_PARSE', file: 'server.js', message: 'node 产物缺少 server.js' });
    }
    if (!paths.has('package.json')) {
      errors.push({ type: 'GENERATE_PARSE', file: 'package.json', message: 'node 产物缺少 package.json' });
    }
  }
  return errors.length ? { ok: false, errors } : { ok: true, files };
}

// ---- Prompt 组装 ----

const SYSTEM_PROMPT = '你是 pickai.work 平台的静态网站生成引擎。只输出符合要求的 JSON，不输出解释性文字。产物文案使用与需求内容相同的语言（需求是中文就用简体中文，是 English 就用 English，其它同理；代码与标识符除外），代码规范整洁，适配手机端。';

/** T11：带后端产物（runtime=node）的额外硬性要求，拼进锚点提示词 */
const NODE_RULES = [
  '',
  '## 带后端产物的额外硬性要求（必须满足，否则自动检查判失败）',
  'A. package.json 固定为：{"name":"<小写英文短名>","private":true,"version":"1.0.0","scripts":{"start":"node server.js"},"dependencies":{"express":"4.19.2"}}',
  '   · 依赖只允许 express，版本必须写死 4.19.2（不能写 ^ ~ latest）；不得出现 devDependencies。',
  'B. server.js 必须：',
  '   · 监听 process.env.PORT（容器会注入），例如 app.listen(process.env.PORT || 3000)',
  '   · 实现 GET /api/health 返回 200 与 JSON（如 {"ok":true}）—— 探测依赖，缺了直接判失败',
  '   · 用 express.static(__dirname) 托管同目录下的静态页面（页面与 server.js 在同一目录）',
  '   · 业务数据存内存即可（本阶段不接外部数据库），对外提供 REST JSON 接口（如 GET/POST /api/xxx）',
  '   · 禁止 require child_process、禁止写文件、禁止 eval / new Function',
];

function anchorPrompt(prd, answerJson, targetPages, cred, runtime = 'static') {
  const isNode = runtime === 'node';
  const pageList = targetPages.join(' / ');
  const credLine = credentialRule(cred);
  return [
    isNode
      ? '为下面的项目生成一个完整【带后端】应用的【设计基调文件】：package.json、server.js、assets/styles.css 与 home.html。'
      : '为下面的项目生成一个完整静态网站的【设计基调文件】：assets/styles.css 与 home.html。',
    '',
    '## 项目信息',
    prdSummary(prd, answerJson),
    '',
    '## 硬性要求',
    isNode
      ? '1. 输出 JSON：{"files":[{"path":"package.json","content":"..."},{"path":"server.js","content":"..."},{"path":"assets/styles.css","content":"..."},{"path":"home.html","content":"..."}],"designNotes":"一句话设计说明"}'
      : '1. 输出 JSON：{"files":[{"path":"assets/styles.css","content":"..."},{"path":"home.html","content":"..."}],"designNotes":"一句话设计说明"}',
    isNode
      ? '2. path 只能是 xxx.html / assets/*.css|js / package.json / server.js（本轮四个文件都要给）'
      : '2. path 只能是 xxx.html 或 assets/*.css|js；入口必须叫 home.html',
    ...(isNode ? NODE_RULES : []),
    '3. styles.css 用 CSS 变量（--color-primary 等），按上面的视觉风格取色',
    '4. home.html 是本项目的入口页，页面结构按下方「领域知识包」里给出的区块顺序来做；手机端可用；引用 assets/styles.css 与 assets/main.js',
    `5. 导航只能链接到本站页面（${pageList}）或本地资源，禁外链脚本`,
    '6. 内容要贴合业务描述，文案真实可信，不用占位废话',
    ...(credLine ? [`7. ${credLine}`] : []),
    '',
    // 结构参考由「领域知识包（Skill）」+「参考资料（知识库）」注入（见 withExtras），不再给预设模板样例
    '8. 代码规范与页面结构以「领域知识包」为准；若提供了「参考资料」，据此填写真实业务内容，不要编造',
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
    truncate(anchor.homeHtml, ANCHOR_HTML_CHARS),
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
function withExtras(base, override, skillText, knowledgeText, langLine) {
  // ⚠️ 语言行放**最前**（最高优先级）：提示词主体是中文，不把判定结论写死时，模型会跟着**提示词的语言**走
  //    （实测：英文需求照样产出中文文案）。它只声明「输出语言」，**不触碰输出协议**（JSON / path 约束），
  //    故拼在最前是安全的。语言行的内容由**调用方**传入 —— engines 不反向依赖 server，保持分层。
  const parts = [];
  if (langLine) parts.push(langLine, '');
  parts.push(base);
  if (override) parts.push('', '## 管理员补充要求（在不违反上述输出格式的前提下优先遵守）', override);
  if (skillText) parts.push('', '## 领域知识包（skill，生成内容应体现这些领域知识）', skillText);
  // B13 知识库：**排在 Skill 之后** —— 先给「怎么做」（Skill），再给「依据什么」（知识库）
  if (knowledgeText) {
    parts.push('', '## 参考资料（知识库）\n请据此作答、不要编造；若与上面的领域知识包冲突，以领域知识包为准。', knowledgeText);
  }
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
async function generate({ prd, answerJson, caller, mode = 'site', attempt = 1, errors = [], prevFiles = [], pages, prompts = {}, skillTexts = {}, knowledgeTexts = {}, credentials = null, runtime = 'static', langLine = '' }) {
  const attemptsLog = [];
  if (!caller) return { ok: false, error: 'no_llm' };

  // 页面清单：编排器按模式下发（显式传空数组 = 真的没有页面 → 报错）；未传则回退 site 5 页
  const targetPages = (Array.isArray(pages) ? pages : SITE_PAGES).filter((p) => PATH_RE_HTML.test(p));
  if (!targetPages.length) return { ok: false, error: '目标页面清单为空', stage: 'validate' };

  // ---- 修复模式：只补失败文件 ----
  if (attempt > 1 && errors && errors.length) {
    const r = await caller(withExtras(fixPrompt(prd, answerJson, prevFiles, errors, credentials), prompts.fix, skillTexts.fix, knowledgeTexts.fix, langLine), GEN_OPTS);
    attemptsLog.push(`修复调用（attempt ${attempt}）`);
    if (!r) return { ok: false, error: 'LLM 修复调用失败', stage: 'call' };
    const parsed = parseFileTree(r);
    if (!parsed.ok) return { ok: false, error: parsed.error, errors, stage: 'parse' };
    // 修复输出与上一轮全量文件合并（新的覆盖旧的），再整体校验
    const byPath = new Map(prevFiles.map((f) => [f.path, f]));
    for (const f of parsed.files) byPath.set(f.path, f);
    const merged = [...byPath.values()];
    const v = validateFileTree(merged, { runtime });
    if (!v.ok) return { ok: false, error: '修复后仍校验失败', errors: v.errors, stage: 'validate' };
    return { ok: true, files: v.files, summary: `attempt ${attempt} 修复生成`, attemptsLog };
  }

  // ---- 标准模式：锚点页 → 逐页 ----
  // 注（2026-10-02）：此处原按模式取脚手架 few-shot 样例，现已移除 ——
  // 结构与规范参考改由 Skill（领域知识包）+ 知识库（参考资料）通过 withExtras 注入。

  // 1) 锚点：styles.css + home.html
  const isNodeRuntime = runtime === 'node';
  let raw = await caller(withExtras(anchorPrompt(prd, answerJson, targetPages, credentials, runtime), prompts.generate, skillTexts.generate, knowledgeTexts.generate, langLine), GEN_OPTS);
  attemptsLog.push(isNodeRuntime ? '锚点生成（package.json + server.js + styles.css + home.html）' : '锚点生成（styles.css + home.html）');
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

  // T11：node 模式锚点必须同时给出 server.js 与 package.json（缺则走修复通道，让 LLM 补齐）
  if (isNodeRuntime) {
    const missing = ['server.js', 'package.json'].filter((x) => !parsed.files.some((f) => f.path === x));
    if (missing.length) {
      return {
        ok: false,
        error: `锚点输出缺少 ${missing.join('、')}`,
        stage: 'validate',
        errors: missing.map((x) => ({ type: 'GENERATE_PARSE', file: x, message: `node 产物缺少 ${x}` })),
      };
    }
  }

  const byPath = new Map(parsed.files.map((f) => [f.path, f]));
  const anchor = { homeHtml: byPath.get(REQUIRED_ENTRY).content, designNotes };

  // 2) 其余页面逐页生成（带 main.js 补齐）
  if (!byPath.has('assets/main.js')) {
    byPath.set('assets/main.js', {
      path: 'assets/main.js',
      content: [
        '// pickai.work 生成 · 通用交互',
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
    raw = await caller(withExtras(pagePrompt(prd, answerJson, anchor, pageName, targetPages, credentials), prompts.generate, skillTexts.generate, knowledgeTexts.generate, langLine), GEN_OPTS);
    attemptsLog.push(`页面生成（${pageName}）`);
    if (!raw) return { ok: false, error: `LLM ${pageName} 调用失败`, stage: 'call' };
    parsed = parseFileTree(raw);
    if (!parsed.ok) return { ok: false, error: `${pageName}: ${parsed.error}`, stage: 'parse' };
    for (const f of parsed.files) byPath.set(f.path, f);
  }

  // 3) 全量校验（安全围栏 + 完整性 + 资源引用；node 模式额外校验后端约定）
  const all = [...byPath.values()];
  const v = validateFileTree(all, { runtime });
  if (!v.ok) return { ok: false, error: '文件树校验失败', errors: v.errors, stage: 'validate' };

  return {
    ok: true,
    files: v.files,
    summary: designNotes || (isNodeRuntime ? 'LLM 生成带后端应用' : 'LLM 生成静态站'),
    attemptsLog,
  };
}

/**
 * 增量生成提示词（2026-10-25 仓库化改造 · 真增量）
 *
 * 改造前「继续迭代」= 照 PRD 摘要重新生成一遍 → 每版都是全量重写，
 * 版本之间没有真实差异，git 历史全是噪声。
 * 现在把**上一版的完整文件树**喂给模型，让它在此基础上只改用户指定的部分。
 *
 * 输出协议与标准模式一致（完整文件树），这样下游落盘 / 校验 / 打包链路零改动。
 */
function incrementPrompt(prd, answerJson, baseFiles, changeNote, cred, runtime = 'static') {
  const isNode = runtime === 'node';
  const credLine = credentialRule(cred);
  const base = (baseFiles || [])
    .map((f) => `--- ${f.path} ---\n${clip(f.content, 12000)}`)
    .join('\n\n');
  return [
    '你正在修改一个**已经存在**的网站项目。请在下面这份现有代码的基础上，按用户要求做增量修改。',
    '',
    '## 项目信息',
    prdSummary(prd, answerJson),
    '',
    '## 本轮改动要求（用户原话）',
    changeNote || '（用户未给出具体改动要求，请只做必要的完善，不要擅自重构）',
    '',
    '## 现有代码（完整文件树，这是你的修改基线）',
    base,
    '',
    '## 硬性要求',
    '1. 输出 JSON：{"files":[{"path":"...","content":"..."}],"designNotes":"一句话说明本轮改了什么"}',
    '2. **输出的是修改后的完整文件树**：没被要求改动的文件，原样照抄（内容一字不改）输出；',
    '   被要求改动的文件，输出改后的完整内容。',
    '3. **严禁擅自重构**：不要改版式、不要改配色、不要改导航结构、不要「顺手优化」——',
    '   用户没要求的地方一律保持原样。',
    '4. path 只能是 xxx.html 或 assets/*.css|js' + (isNode ? ' / package.json / server.js' : '') + '；入口必须叫 home.html',
    '5. HTML 必须以 <!DOCTYPE html> 开头、以 </html> 结尾；JS 必须语法正确；引用的本地资源必须在 files 中给出',
    isNode ? '6. package.json 与 server.js 必须原样保留（除非用户明确要求改后端）' : '',
    credLine ? `${isNode ? '6' : '6'}. ${credLine}` : '',
  ].filter(Boolean).join('\n');
}

/**
 * 增量生成：基于上一版文件树 + 本轮改动要求，产出修改后的完整文件树
 *
 * @param {Object} args 同 generate()，另加：
 * @param {Array<{path:string,content:string}>} args.baseFiles 上一版完整文件树（基线）
 * @param {string} args.changeNote 本轮改动说明（用户原话）
 * @returns {Promise<{ok:true, files, summary, attemptsLog:string[]}|{ok:false, error, errors?, stage?}>}
 */
async function generateIncrement({
  prd, answerJson, caller, baseFiles = [], changeNote = '', mode = 'site',
  attempt = 1, errors = [], pages, prompts = {}, skillTexts = {}, knowledgeTexts = {},
  credentials = null, runtime = 'static', langLine = '',
}) {
  const attemptsLog = [];
  if (!caller) return { ok: false, error: 'no_llm' };
  if (!baseFiles.length) return { ok: false, error: '没有基线文件，无法增量生成', stage: 'validate' };

  // 修复轮（attempt>1）：带上错误与上一轮结果，要求针对性修正
  const useFix = attempt > 1 && errors && errors.length;
  const prompt = useFix
    ? withExtras(
      incrementPrompt(prd, answerJson, task_prevFiles(baseFiles), changeNote, credentials, runtime),
      prompts.fix, skillTexts.fix, knowledgeTexts.fix, langLine,
    )
    : withExtras(
      incrementPrompt(prd, answerJson, baseFiles, changeNote, credentials, runtime),
      prompts.generate, skillTexts.generate, knowledgeTexts.generate, langLine,
    );
  const raw = await caller(prompt, GEN_OPTS);
  attemptsLog.push(useFix ? `增量修复调用（attempt ${attempt}）` : '增量生成调用');
  if (!raw) return { ok: false, error: 'LLM 增量调用失败', stage: 'call' };
  const parsed = parseFileTree(raw);
  if (!parsed.ok) return { ok: false, error: parsed.error, errors, stage: 'parse' };

  // 合并语义：模型输出的是「修改后的完整文件树」→ 直接用它的输出作为结果，
  // 但要补齐它漏掉的文件（模型偶尔会只输出改动的那几个文件）。
  const byPath = new Map(baseFiles.map((f) => [f.path, f]));
  for (const f of parsed.files) byPath.set(f.path, f);
  const merged = [...byPath.values()];

  const v = validateFileTree(merged, { runtime });
  if (!v.ok) return { ok: false, error: '增量后校验失败', errors: v.errors, stage: 'validate' };

  let summary = '';
  try { summary = String(JSON.parse(raw.match(/\{[\s\S]*\}/)[0]).designNotes || ''); } catch { /* 可选字段 */ }
  return { ok: true, files: v.files, summary: summary || '增量修改完成', attemptsLog };
}

/** 修复轮用：把上一轮结果（可能已含模型输出）当作基线 */
function task_prevFiles(baseFiles) {
  return baseFiles;
}

module.exports = {
  generate, generateIncrement, parseFileTree, validateFileTree, jsSyntaxOk, localRefs, SITE_PAGES, MAX_FILES, MAX_FILE_BYTES,
  makeCredentials, detectCredentialUse, credentialRule, CRED_USERNAME,
  ALLOWED_DEPS, checkPackageJson, checkServerJs, // T11 导出（供测试与编排器复用）
};
