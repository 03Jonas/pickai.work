/**
 * JAI-work · 产出物生成器 · 文本类（Ⅰ 直出型）
 *
 * 设计文档：docs/jai-work-v1.0/13-可配置工作流框架/13-可配置工作流框架.md §2.4 / §7.3
 *
 * **一个生成器覆盖 md / json / csv / 源码包** —— 这正是框架抽象的验证点：
 * Ⅰ 类产出物（LLM 出文本 → 直接落盘）本质相同，差异只在**输出协议**与**落盘规则**。
 *
 * 契约：
 *   generate(ctx) → { ok, files: [{ path, content }], summary?, error?, errors?, stage? }
 *   ctx = { artifact, prd, answerJson, caller, config, skillText, errors, attempt, prevFiles, material }
 *
 * 与 c5-generate 一致的约定：
 *   · LLM 输出不合法 → 返回 { ok:false, errors:[...], stage:'validate' }，由编排器进修复循环
 *   · 修复轮（attempt > 1 且 errors 非空）把失败项与上一轮产物回传，要求"修正"而非"重做"
 */

// 生成参数（json:false —— 单文件产出物由模型直接吐正文，不强制 JSON 模式）
const GEN_OPTS = { maxTokens: 8192, temperature: 0.7, timeout: 120000, json: false };
// 素材与上一轮产物回传上限（控制 prompt 体量）
const MATERIAL_LIMIT = 20000;
const PREV_LIMIT = 20000;

/** 每种产出物的输出协议与落盘规则（加一种文本形态 = 加一条） */
const SPECS = {
  md: {
    filename: (name) => `${name}.md`,
    protocol: [
      '输出一份完整的 Markdown 文档。',
      '要求：以一级标题（# ）开头；标题层级连续、不跳级；代码用围栏代码块并标注语言；',
      '不要输出任何解释性前言或后记，直接给文档正文。',
    ].join('\n'),
  },
  json: {
    filename: (name) => `${name}.json`,
    protocol: [
      '只输出一个合法的 JSON（对象或数组）。',
      '要求：不要包裹任何解释文字；不要使用 markdown 代码围栏；字符串内的双引号必须转义。',
    ].join('\n'),
  },
  csv: {
    filename: (name) => `${name}.csv`,
    protocol: [
      '只输出 CSV 文本。',
      '要求：第一行是表头；字段以英文逗号分隔；字段内容含逗号、引号或换行时用双引号包裹，',
      '并把内部的双引号写成两个；不要输出任何解释文字。',
    ].join('\n'),
  },
  code: {
    multi: true,
    protocol: [
      '输出一个可运行的最小源码项目，**只输出 JSON**，结构如下：',
      '{"files":[{"path":"相对路径","content":"文件全文"}],"summary":"一句话说明"}',
      '要求：path 用正斜杠、不含 .. 也不以 / 开头；必须包含一个入口文件（如 main.py / index.js / run.sh）；',
      '代码要能直接运行，不要留 TODO 或占位符。',
    ].join('\n'),
  },
};

/** 文件名安全化（与编排器 sanitizeFileName 同口径，避免非法字符） */
function sanitizeName(s) {
  return String(s || '交付物')
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60) || '交付物';
}

/** 去掉模型可能加的 markdown 围栏（```lang ... ```） */
function stripFence(s) {
  const t = String(s || '').trim();
  const m = /^```[a-zA-Z0-9_+-]*\r?\n([\s\S]*?)\r?\n?```$/.exec(t);
  return m ? m[1] : t;
}

/** 把结论卡（PRD）渲染成人类可读的提示词片段 */
function renderSpec(prd, answerJson) {
  const lines = [];
  const p = (prd && prd.project) || {};
  if (p.name) lines.push(`- 名称：${p.name}`);
  if (p.type) lines.push(`- 类型：${p.type}`);
  if (p.summary) lines.push(`- 概述：${p.summary}`);
  if (p.target_user) lines.push(`- 目标用户：${p.target_user}`);

  const body = typeof prd === 'string'
    ? prd
    : (prd && (prd.markdown || prd.content || prd.text)) || '';
  if (body) {
    lines.push('', String(body).slice(0, 8000));
  } else {
    // 结构化 PRD：整体序列化（截断），保证信息不丢
    try {
      lines.push('', JSON.stringify({ prd, answerJson }, null, 2).slice(0, 8000));
    } catch { /* 循环引用等异常忽略 */ }
  }
  return lines.join('\n') || '（无附加说明）';
}

/** 拼提示词：输出协议 + 结论卡 + 素材 + 修复上下文 + 管理员提示词/skill */
function buildPrompt({ spec, prd, answerJson, material, errors, attempt, prevFiles, config, skillText }) {
  const parts = [
    '你是 JAI-work 的产出物生成器。请根据下面**已由用户确认**的需求，直接产出最终交付物。',
    '',
    '## 输出协议（必须严格遵守）',
    spec.protocol,
    '',
    '## 已确认的需求（结论卡）',
    renderSpec(prd, answerJson),
  ];

  if (material && material.text) {
    parts.push('', '## 用户上传的素材（生成时必须基于它）', String(material.text).slice(0, MATERIAL_LIMIT));
  }

  // 修复轮：把失败项与上一轮产物回传，要求针对性修正
  if (attempt > 1 && Array.isArray(errors) && errors.length) {
    parts.push('', '## 上一轮未通过的问题（请针对性修正）',
      errors.map((e) => `- ${e.message || e.name || String(e)}`).join('\n'));
    if (Array.isArray(prevFiles) && prevFiles.length) {
      parts.push('', '## 上一轮产物（在此基础上修正，不要推倒重来）',
        prevFiles.map((f) => `--- ${f.path} ---\n${f.content}`).join('\n\n').slice(0, PREV_LIMIT));
    }
  }

  const override = String((config && config.nodePrompts && config.nodePrompts.generate) || '').trim();
  if (override) {
    parts.push('', '## 管理员补充要求（在不违反上述输出协议的前提下优先遵守）', override);
  }
  if (skillText) {
    parts.push('', '## 领域知识包（生成内容应体现这些领域知识）', skillText);
  }
  return parts.join('\n');
}

/** 单文件产出物（md / json / csv）：模型直接吐正文 */
function parseSingle(raw, id, spec, projectName) {
  const content = stripFence(raw);
  if (!content) return { ok: false, error: 'LLM 输出为空', stage: 'parse' };

  if (id === 'json') {
    try {
      JSON.parse(content);
    } catch (e) {
      return {
        ok: false,
        error: `输出不是合法 JSON：${e.message}`,
        stage: 'validate',
        errors: [{ type: 'PARSE', message: `输出不是合法 JSON：${e.message}` }],
      };
    }
  }
  const path = spec.filename(projectName);
  return { ok: true, files: [{ path, content }], summary: `生成 ${path}` };
}

/** 多文件产出物（源码包）：模型输出 { files:[{path,content}] } */
function parseTree(raw) {
  const m = String(raw || '').match(/\{[\s\S]*\}/);
  if (!m) {
    return { ok: false, error: '输出中未找到 JSON', stage: 'validate', errors: [{ type: 'PARSE', message: '输出里没有找到 JSON 结构' }] };
  }
  let o;
  try {
    o = JSON.parse(m[0]);
  } catch (e) {
    return { ok: false, error: `JSON 解析失败：${e.message}`, stage: 'validate', errors: [{ type: 'PARSE', message: `JSON 解析失败：${e.message}` }] };
  }
  if (!Array.isArray(o.files) || !o.files.length) {
    return { ok: false, error: 'JSON 缺少 files 数组', stage: 'validate', errors: [{ type: 'PARSE', message: '输出缺少 files 数组' }] };
  }
  const files = [];
  for (const f of o.files) {
    if (!f || typeof f.path !== 'string' || typeof f.content !== 'string') {
      return { ok: false, error: 'files 元素须含 path 与 content 字符串', stage: 'validate', errors: [{ type: 'PARSE', message: 'files 元素格式不正确（需 path + content）' }] };
    }
    const p = f.path.trim().replace(/\\/g, '/');
    // 安全围栏：禁目录穿越与绝对路径（与 c5-generate 的 PATH 白名单同思路）
    if (!p || p.includes('..') || p.startsWith('/')) {
      return { ok: false, error: `非法文件路径：${p}`, stage: 'validate', errors: [{ type: 'PARSE', message: `非法文件路径：${p}` }] };
    }
    files.push({ path: p, content: f.content });
  }
  return { ok: true, files, summary: String(o.summary || '').slice(0, 200) };
}

/**
 * 生成文本类产出物
 * @param {object} ctx 见文件头契约
 */
async function generate(ctx) {
  const {
    artifact, prd, answerJson, caller, config, skillText, flow,
    errors = [], attempt = 1, prevFiles = [], material = null,
  } = ctx || {};
  if (!caller) return { ok: false, error: 'no_llm' };

  const id = (artifact && artifact.id) || 'md';
  const spec = SPECS[id];
  if (!spec) return { ok: false, error: `文本生成器不支持产出物 ${id}` };

  const projectName = sanitizeName((prd && prd.project && prd.project.name) || (answerJson?.meta?.project_name));
  const prompt = buildPrompt({ spec, prd, answerJson, material, errors, attempt, prevFiles, config, skillText, flow });

  const raw = await caller(prompt, GEN_OPTS);
  if (!raw) return { ok: false, error: 'LLM 调用失败', stage: 'call' };

  return spec.multi ? parseTree(raw) : parseSingle(raw, id, spec, projectName);
}

module.exports = { generate, SPECS, stripFence, parseTree, parseSingle, sanitizeName };
