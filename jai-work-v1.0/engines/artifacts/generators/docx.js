/**
 * JAI-work · 产出物生成器 · Word（Ⅱ 渲染型）
 *
 * 设计文档：docs/jai-work-v1.0/13-可配置工作流框架/13-可配置工作流框架.md §7.3
 *
 * 机制：**LLM 出「受限 HTML」→ html-to-docx 转成 .docx**。
 * 为什么不让 LLM 直接出 docx 结构：模型写 HTML 的稳定性显著高于写 OOXML 专用结构，
 * 且标签白名单本身就是安全围栏（同时挡掉 script/style 注入）。
 */

const path = require('node:path');

/** 依赖定位：依赖装在 server/node_modules（engines 不在其解析链上） */
function loadDep(name) {
  const roots = [
    path.join(__dirname, '..', '..', '..', 'server', 'node_modules'),
    path.join(__dirname, '..', '..', '..', 'node_modules'),
  ];
  for (const r of roots) {
    try { return require(path.join(r, name)); } catch { /* 试下一个 */ }
  }
  return require(name);
}

const GEN_OPTS = { maxTokens: 8192, temperature: 0.5, timeout: 120000, json: false };
const MATERIAL_LIMIT = 20000;
const MAX_HTML = 300 * 1024; // 受限 HTML 体积上限

// 允许的标签白名单（不在表内的标签会被剥掉，只保留其文字内容）
const ALLOWED = new Set([
  'h1', 'h2', 'h3', 'p', 'ul', 'ol', 'li',
  'table', 'thead', 'tbody', 'tr', 'td', 'th',
  'strong', 'em', 'b', 'i', 'u', 'br', 'blockquote', 'hr',
]);

const PROTOCOL = [
  '输出一份**受限 HTML 片段**：不要 <html>/<head>/<body> 外壳，不要 markdown 围栏，不要任何解释文字。',
  `只允许这些标签：${[...ALLOWED].join(' / ')}`,
  '要求：用 <h1> 作文档标题、<h2>/<h3> 作小节；正文用 <p>；列表用 <ul>/<ol> + <li>；表格用 <table> + <tr> + <th>/<td>；',
  '不要写 style / class / id 等任何属性；不要用 <script>、<style>、<iframe>、<img>；不要留 TODO 或占位符。',
].join('\n');

function sanitizeName(s) {
  return String(s || '交付物').replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) || '交付物';
}

function renderSpec(prd, answerJson) {
  const lines = [];
  const p = (prd && prd.project) || {};
  if (p.name) lines.push(`- 名称：${p.name}`);
  if (p.type) lines.push(`- 类型：${p.type}`);
  if (p.summary) lines.push(`- 概述：${p.summary}`);
  const body = typeof prd === 'string' ? prd : (prd && (prd.markdown || prd.content || prd.text)) || '';
  if (body) lines.push('', String(body).slice(0, 8000));
  else {
    try { lines.push('', JSON.stringify({ prd, answerJson }, null, 2).slice(0, 8000)); } catch { /* ignore */ }
  }
  return lines.join('\n') || '（无附加说明）';
}

function buildPrompt({ prd, answerJson, material, errors, attempt, prevFiles, config, skillText, flow }) {
  // 单次任务型（result）：无需求书环节 —— 按「任务说明 + 材料」组织，不注入站点式结论卡
  // （否则产物会凭空出现页面清单/数据表等材料里没有的结构）。
  const isResult = flow === 'result' || (!prd && flow !== 'full');
  const parts = isResult
    ? [
      '你是 JAI-work 的文档生成器。请按下面的**任务说明与材料**，直接产出 Word 文档内容；'
      + '只处理材料里实际存在的内容，**不要自行补充与材料无关的结构**（如站点规划、页面清单、数据表）。',
      '', '## 输出协议（必须严格遵守）', PROTOCOL,
      '', '## 任务说明',
      `- 任务名称：${(answerJson?.meta && answerJson.meta.project_name) || '未命名'}`,
      `- 任务描述：${(answerJson?.meta && answerJson.meta.description) || '（未填写，按材料内容处理）'}`,
    ]
    : [
      '你是 JAI-work 的文档生成器。请根据下面**已由用户确认**的需求，产出 Word 文档内容。',
      '', '## 输出协议（必须严格遵守）', PROTOCOL,
      '', '## 已确认的需求（结论卡）', renderSpec(prd, answerJson),
    ];
  if (material && material.text) {
    parts.push('', '## 用户上传的素材（内容必须基于它）', String(material.text).slice(0, MATERIAL_LIMIT));
  }
  if (attempt > 1 && Array.isArray(errors) && errors.length) {
    parts.push('', '## 上一轮未通过的问题（请针对性修正）',
      errors.map((e) => `- ${e.message || e.name || String(e)}`).join('\n'));
    if (Array.isArray(prevFiles) && prevFiles.length) {
      parts.push('', '## 上一轮产物（在此基础上修正，不要推倒重来）',
        prevFiles.map((f) => `--- ${f.path} ---\n${String(f.content).slice(0, 4000)}`).join('\n\n').slice(0, 12000));
    }
  }
  const override = String((config && config.nodePrompts && config.nodePrompts.generate) || '').trim();
  if (override) parts.push('', '## 管理员补充要求（在不违反上述输出协议的前提下优先遵守）', override);
  if (skillText) parts.push('', '## 领域知识包（内容应体现这些领域知识）', skillText);
  return parts.join('\n');
}

/** 剥掉 markdown 围栏 */
function stripFence(s) {
  const t = String(s || '').trim();
  const m = /^```[a-zA-Z0-9_+-]*\r?\n([\s\S]*?)\r?\n?```$/.exec(t);
  return m ? m[1] : t;
}

/**
 * 标签白名单清洗：剥掉不在白名单里的标签（保留其文字），并移除全部属性。
 * 这是安全围栏 —— 即便模型违规输出了 <script>，也不会进入最终文档。
 */
function sanitizeHtml(html) {
  let out = stripFence(html);
  // 先整块移除危险元素（含内容），避免只剥标签却留下脚本正文
  out = out.replace(/<(script|style|iframe|object|embed|link|meta)[\s\S]*?<\/\1>/gi, ' ');
  out = out.replace(/<(script|style|iframe|object|embed|link|meta)\b[^>]*\/?>/gi, ' ');
  // 剥掉白名单外的标签（保留内容）
  out = out.replace(/<\/?([a-zA-Z][a-zA-Z0-9]*)\b[^>]*>/g, (full, tag) => {
    const t = String(tag).toLowerCase();
    if (!ALLOWED.has(t)) return ' ';
    return full.replace(/^<([a-zA-Z][a-zA-Z0-9]*)[\s\S]*?>$/, '<$1>'); // 移除属性
  });
  return out.replace(/\n{3,}/g, '\n\n').trim();
}

/** 受限 HTML → docx Buffer */
async function renderDocx(html, projectName) {
  const HTMLtoDOCX = loadDep('html-to-docx');
  const full = `<!DOCTYPE html><html><head><meta charset="utf-8"></head><body>${html}</body></html>`;
  const buf = await HTMLtoDOCX(full, null, {
    table: { row: { cantSplit: true } },
    footer: false,
    pageNumber: false,
  });
  return { buffer: Buffer.isBuffer(buf) ? buf : Buffer.from(buf), fileName: `${sanitizeName(projectName)}.docx` };
}

/**
 * 生成 Word 产出物
 * @param {object} ctx { artifact, prd, answerJson, caller, config, skillText, errors, attempt, prevFiles, material }
 */
async function generate(ctx) {
  const {
    prd, answerJson, caller, config, skillText, flow,
    errors = [], attempt = 1, prevFiles = [], material = null,
  } = ctx || {};
  if (!caller) return { ok: false, error: 'no_llm' };

  const prompt = buildPrompt({ prd, answerJson, material, errors, attempt, prevFiles, config, skillText, flow });
  const raw = await caller(prompt, GEN_OPTS);
  if (!raw) return { ok: false, error: 'LLM 调用失败', stage: 'call' };

  const html = sanitizeHtml(raw);
  if (!html) {
    return { ok: false, error: '模型输出为空', stage: 'validate', errors: [{ type: 'PARSE', message: '输出为空或全是非法标签' }] };
  }
  if (html.length > MAX_HTML) {
    return { ok: false, error: '文档体积超过上限', stage: 'validate', errors: [{ type: 'PARSE', message: `内容超过 ${Math.round(MAX_HTML / 1024)}KB` }] };
  }
  // 至少要有一个块级结构，否则转出来是空白文档
  if (!/<(h1|h2|h3|p|ul|ol|table)\b/i.test(html)) {
    return { ok: false, error: '缺少正文结构', stage: 'validate', errors: [{ type: 'PARSE', message: '输出里没有可识别的正文结构（h1/h2/p/ul/table）' }] };
  }

  try {
    const projectName = (prd && prd.project && prd.project.name) || '交付物';
    const { buffer, fileName } = await renderDocx(html, projectName);
    return { ok: true, files: [{ path: fileName, buffer }], summary: 'Word 文档' };
  } catch (e) {
    return {
      ok: false,
      error: `渲染 docx 失败：${e.message}`,
      stage: 'validate',
      errors: [{ type: 'RENDER', message: `渲染 docx 失败：${e.message}` }],
    };
  }
}

module.exports = { generate, sanitizeHtml, renderDocx, loadDep, PROTOCOL, ALLOWED };
