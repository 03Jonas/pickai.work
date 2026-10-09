/**
 * JAI-work · 产出物生成器 · PPT（Ⅱ 渲染型）
 *
 * 设计文档：docs/jai-work-v1.0/13-可配置工作流框架/13-可配置工作流框架.md §7.3
 *
 * 机制：**LLM 只出结构化数据（JSON），后端用 pptxgenjs 渲染成 .pptx**。
 *
 * LLM 输出协议：
 *   { "title": "演示标题",
 *     "slides": [{ "title": "页标题", "bullets": ["要点1", "要点2"], "notes": "备注" }] }
 */

const path = require('node:path');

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

const GEN_OPTS = { maxTokens: 8192, temperature: 0.5, timeout: 120000, json: true };
const MATERIAL_LIMIT = 20000;
const MAX_SLIDES = 40;
const MAX_BULLETS = 12;

const PROTOCOL = [
  '只输出一个合法 JSON，结构如下（不要包裹解释文字，不要 markdown 围栏）：',
  '{"title":"演示标题","slides":[{"title":"页标题","bullets":["要点一","要点二"],"notes":"讲者备注"}]}',
  '要求：',
  '- 每页 3~6 条 bullets，每条 40 字以内、独立成句、不要序号；',
  '- 首页是封面（title 为演示标题，bullets 可为空）；末页是总结或行动项；',
  '- notes 写给讲者看的补充说明（可为空字符串）；',
  '- 不要留空页、不要写 TODO 或占位符。',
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
      '你是 JAI-work 的演示文稿生成器。请按下面的**任务说明与材料**，直接产出 PPT 的结构化内容；'
      + '只处理材料里实际存在的内容，**不要自行补充与材料无关的结构**（如站点规划、页面清单、数据表）。',
      '', '## 输出协议（必须严格遵守）', PROTOCOL,
      '', '## 任务说明',
      `- 任务名称：${(answerJson?.meta && answerJson.meta.project_name) || '未命名'}`,
      `- 任务描述：${(answerJson?.meta && answerJson.meta.description) || '（未填写，按材料内容处理）'}`,
    ]
    : [
      '你是 JAI-work 的演示文稿生成器。请根据下面**已由用户确认**的需求，产出 PPT 的结构化内容。',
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
      parts.push('', '## 上一轮产物的结构（在此基础上修正）',
        prevFiles.map((f) => `--- ${f.path} ---\n${String(f.content).slice(0, 4000)}`).join('\n\n').slice(0, 12000));
    }
  }
  const override = String((config && config.nodePrompts && config.nodePrompts.generate) || '').trim();
  if (override) parts.push('', '## 管理员补充要求（在不违反上述输出协议的前提下优先遵守）', override);
  if (skillText) parts.push('', '## 领域知识包（内容应体现这些领域知识）', skillText);
  return parts.join('\n');
}

/** 解析 + 结构围栏 */
function parseDeck(raw) {
  const m = String(raw || '').match(/\{[\s\S]*\}/);
  if (!m) {
    return { ok: false, error: '输出中未找到 JSON', stage: 'validate', errors: [{ type: 'PARSE', message: '输出里没有找到 JSON 结构' }] };
  }
  let o;
  try { o = JSON.parse(m[0]); } catch (e) {
    return { ok: false, error: `JSON 解析失败：${e.message}`, stage: 'validate', errors: [{ type: 'PARSE', message: `JSON 解析失败：${e.message}` }] };
  }
  if (!Array.isArray(o.slides) || !o.slides.length) {
    return { ok: false, error: '缺少 slides 数组', stage: 'validate', errors: [{ type: 'PARSE', message: '输出缺少 slides 数组' }] };
  }
  if (o.slides.length > MAX_SLIDES) {
    return { ok: false, error: `页数超过上限 ${MAX_SLIDES}`, stage: 'validate', errors: [{ type: 'PARSE', message: `页数超过 ${MAX_SLIDES}` }] };
  }
  for (const [i, s] of o.slides.entries()) {
    if (!s || typeof s.title !== 'string' || !s.title.trim()) {
      return { ok: false, error: `第 ${i + 1} 页缺少标题`, stage: 'validate', errors: [{ type: 'PARSE', message: `第 ${i + 1} 页 title 为空` }] };
    }
    const b = Array.isArray(s.bullets) ? s.bullets : [];
    if (b.length > MAX_BULLETS) {
      return { ok: false, error: `第 ${i + 1} 页要点过多`, stage: 'validate', errors: [{ type: 'PARSE', message: `第 ${i + 1} 页 bullets 超过 ${MAX_BULLETS} 条` }] };
    }
  }
  return { ok: true, deck: o };
}

/** 结构化数据 → pptx Buffer（16:9） */
async function renderPptx(deck, projectName) {
  const PptxGenJS = loadDep('pptxgenjs');
  const Pptx = PptxGenJS.default || PptxGenJS;
  const pptx = new Pptx();
  pptx.defineLayout({ name: 'JAI_16x9', width: 13.33, height: 7.5 });
  pptx.layout = 'JAI_16x9';
  pptx.author = 'JAI-work';
  pptx.title = String(deck.title || projectName);

  deck.slides.forEach((s, idx) => {
    const slide = pptx.addSlide();
    const isCover = idx === 0;
    if (isCover) {
      slide.addText(String(s.title || deck.title || projectName), {
        x: 0.8, y: 2.4, w: 11.7, h: 1.6, fontSize: 40, bold: true, align: 'center', color: '1F2937',
      });
      const sub = (Array.isArray(s.bullets) ? s.bullets : []).join(' · ');
      if (sub) {
        slide.addText(sub, { x: 1.2, y: 4.2, w: 10.9, h: 0.9, fontSize: 18, align: 'center', color: '6B7280' });
      }
    } else {
      slide.addText(String(s.title), {
        x: 0.6, y: 0.45, w: 12.1, h: 0.9, fontSize: 28, bold: true, color: '111827',
      });
      const bullets = (Array.isArray(s.bullets) ? s.bullets : [])
        .filter((x) => typeof x === 'string' && x.trim())
        .map((x) => ({ text: String(x).trim(), options: { bullet: true, breakLine: true } }));
      if (bullets.length) {
        slide.addText(bullets, { x: 0.9, y: 1.6, w: 11.6, h: 5.2, fontSize: 18, color: '374151', lineSpacingMultiple: 1.3 });
      }
    }
    if (s.notes) {
      try { slide.addNotes(String(s.notes)); } catch { /* 备注可选 */ }
    }
  });

  const buf = await pptx.write({ outputType: 'nodebuffer' });
  return { buffer: Buffer.isBuffer(buf) ? buf : Buffer.from(buf), fileName: `${sanitizeName(projectName)}.pptx` };
}

/**
 * 生成 PPT 产出物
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

  const parsed = parseDeck(raw);
  if (!parsed.ok) return parsed;

  try {
    const projectName = (prd && prd.project && prd.project.name) || '交付物';
    const { buffer, fileName } = await renderPptx(parsed.deck, projectName);
    return { ok: true, files: [{ path: fileName, buffer }], summary: `${parsed.deck.slides.length} 页` };
  } catch (e) {
    return {
      ok: false,
      error: `渲染 pptx 失败：${e.message}`,
      stage: 'validate',
      errors: [{ type: 'RENDER', message: `渲染 pptx 失败：${e.message}` }],
    };
  }
}

module.exports = { generate, parseDeck, renderPptx, loadDep, PROTOCOL };
