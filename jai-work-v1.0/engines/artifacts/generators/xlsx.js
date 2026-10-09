/**
 * JAI-work · 产出物生成器 · Excel（Ⅱ 渲染型）
 *
 * 设计文档：docs/jai-work-v1.0/13-可配置工作流框架/13-可配置工作流框架.md §2.4 Ⅱ 类 / §7.3
 *
 * 机制：**LLM 只输出结构化数据（JSON），后端用 SheetJS 渲染成真正的 .xlsx**。
 * 不让模型直接写二进制 —— 这是 Ⅱ 类产出物的统一做法（docx / pptx 同理）。
 *
 * LLM 输出协议：
 *   {
 *     "sheets": [{
 *       "name": "考勤表",
 *       "columns": [{ "key": "name", "title": "姓名", "width": 12 }],
 *       "rows": [["张三", "10-01", 8]],
 *       "formulas": [{ "cell": "D2", "expr": "SUM(C2:C2)" }],
 *       "merges": ["A1:D1"]
 *     }]
 *   }
 */

const path = require('node:path');

/**
 * 依赖定位：xlsx 装在 server/node_modules（engines 不在其解析链上，项目也无顶层 node_modules）。
 * 显式按候选根目录探测，避免硬编码单一绝对路径。
 */
function loadDep(name) {
  const roots = [
    path.join(__dirname, '..', '..', '..', 'server', 'node_modules'),
    path.join(__dirname, '..', '..', '..', 'node_modules'),
  ];
  for (const r of roots) {
    try { return require(path.join(r, name)); } catch { /* 试下一个 */ }
  }
  return require(name); // 回退标准解析
}

const GEN_OPTS = { maxTokens: 8192, temperature: 0.3, timeout: 120000, json: true };
const MATERIAL_LIMIT = 20000;
const MAX_ROWS = 5000;   // 单表行数上限（防超长输出拖垮渲染）
const MAX_COLS = 60;
const MAX_SHEETS = 12;

const PROTOCOL = [
  '只输出一个合法 JSON，结构如下（不要包裹解释文字，不要 markdown 围栏）：',
  '{"sheets":[{"name":"工作表名","columns":[{"title":"列标题","width":12}],',
  ' "rows":[["第一列值","第二列值"]],"formulas":[{"cell":"D2","expr":"SUM(C2:C2)"}],"merges":["A1:D1"]}]}',
  '要求：',
  '- rows 是二维数组，每行的列数必须与 columns 一致；',
  '- 表头由 columns 提供，**不要**把表头重复写进 rows；',
  '- 数字写成数字（不要加引号），日期写成 YYYY-MM-DD 字符串；',
  '- 需要计算时用 formulas 给出单元格公式（expr 不含前导 =）；',
  '- 不要留空表或占位行。',
].join('\n');

function sanitizeName(s) {
  return String(s || '交付物').replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) || '交付物';
}

/** 结论卡渲染（与 text 生成器同口径，保持提示词结构一致） */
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
      '你是 JAI-work 的表格生成器。请按下面的**任务说明与材料**，直接产出 Excel 表格的结构化数据；'
      + '只处理材料里实际存在的内容，**不要自行补充与材料无关的结构**（如站点规划、页面清单、数据表）。',
      '', '## 输出协议（必须严格遵守）', PROTOCOL,
      '', '## 任务说明',
      `- 任务名称：${(answerJson?.meta && answerJson.meta.project_name) || '未命名'}`,
      `- 任务描述：${(answerJson?.meta && answerJson.meta.description) || '（未填写，按材料内容处理）'}`,
    ]
    : [
      '你是 JAI-work 的表格生成器。请根据下面**已由用户确认**的需求，产出 Excel 表格的结构化数据。',
      '', '## 输出协议（必须严格遵守）', PROTOCOL,
      '', '## 已确认的需求（结论卡）', renderSpec(prd, answerJson),
    ];
  if (material && material.text) {
    parts.push('', '## 用户上传的素材（表格内容必须基于它）', String(material.text).slice(0, MATERIAL_LIMIT));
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
  if (skillText) parts.push('', '## 领域知识包（表格内容应体现这些领域知识）', skillText);
  return parts.join('\n');
}

/** 解析并做结构围栏校验（失败 → stage='validate' 进修复循环） */
function parseSheets(raw) {
  const m = String(raw || '').match(/\{[\s\S]*\}/);
  if (!m) {
    return { ok: false, error: '输出中未找到 JSON', stage: 'validate', errors: [{ type: 'PARSE', message: '输出里没有找到 JSON 结构' }] };
  }
  let o;
  try { o = JSON.parse(m[0]); } catch (e) {
    return { ok: false, error: `JSON 解析失败：${e.message}`, stage: 'validate', errors: [{ type: 'PARSE', message: `JSON 解析失败：${e.message}` }] };
  }
  if (!Array.isArray(o.sheets) || !o.sheets.length) {
    return { ok: false, error: '缺少 sheets 数组', stage: 'validate', errors: [{ type: 'PARSE', message: '输出缺少 sheets 数组' }] };
  }
  if (o.sheets.length > MAX_SHEETS) {
    return { ok: false, error: `工作表数超过上限 ${MAX_SHEETS}`, stage: 'validate', errors: [{ type: 'PARSE', message: `工作表数超过 ${MAX_SHEETS}` }] };
  }
  for (const [i, s] of o.sheets.entries()) {
    const cols = s && s.columns;
    if (!Array.isArray(cols) || !cols.length) {
      return { ok: false, error: `第 ${i + 1} 个工作表缺少 columns`, stage: 'validate', errors: [{ type: 'PARSE', message: `第 ${i + 1} 个工作表的 columns 为空` }] };
    }
    if (cols.length > MAX_COLS) {
      return { ok: false, error: `第 ${i + 1} 个工作表列数超过 ${MAX_COLS}`, stage: 'validate', errors: [{ type: 'PARSE', message: `列数超过 ${MAX_COLS}` }] };
    }
    const rows = Array.isArray(s.rows) ? s.rows : [];
    if (rows.length > MAX_ROWS) {
      return { ok: false, error: `第 ${i + 1} 个工作表行数超过 ${MAX_ROWS}`, stage: 'validate', errors: [{ type: 'PARSE', message: `行数超过 ${MAX_ROWS}` }] };
    }
    const bad = rows.findIndex((r) => !Array.isArray(r) || r.length !== cols.length);
    if (bad >= 0) {
      return {
        ok: false,
        error: `第 ${i + 1} 个工作表第 ${bad + 1} 行的列数与表头不一致`,
        stage: 'validate',
        errors: [{ type: 'PARSE', message: `第 ${bad + 1} 行的列数（${rows[bad]?.length}）与表头（${cols.length}）不一致` }],
      };
    }
  }
  return { ok: true, sheets: o.sheets };
}

/** 结构化数据 → xlsx Buffer */
function renderXlsx(sheets, projectName) {
  const XLSX = loadDep('xlsx');
  const wb = XLSX.utils.book_new();
  const used = new Set();

  sheets.forEach((s, i) => {
    // 表名合法化：≤31 字符、不含 : \ / ? * [ ]、不重名
    const base = String(s.name || `Sheet${i + 1}`)
      .replace(/[:\\/?*[\]]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 31) || `Sheet${i + 1}`;
    let name = base;
    let n = 2;
    // 重名时基于**已清理**的名字加序号（不能拿原始名截断，否则非法字符会漏回来）
    while (used.has(name)) { name = `${base.slice(0, 27)}_${n}`; n += 1; }
    used.add(name);

    const header = s.columns.map((c) => String((c && c.title) || ''));
    const aoa = [header, ...s.rows];
    const ws = XLSX.utils.aoa_to_sheet(aoa);

    // 列宽
    ws['!cols'] = s.columns.map((c) => ({ wch: Math.max(6, Math.min(60, Number(c && c.width) || 14)) }));
    // 合并单元格
    if (Array.isArray(s.merges) && s.merges.length) {
      const merges = [];
      for (const r of s.merges) {
        try { merges.push(XLSX.utils.decode_range(String(r))); } catch { /* 非法区间忽略 */ }
      }
      if (merges.length) ws['!merges'] = merges;
    }
    // 公式（expr 不含前导 =）；写完后**扩展 !ref**，否则公式行不在读取范围内
    if (Array.isArray(s.formulas)) {
      const range = ws['!ref'] ? XLSX.utils.decode_range(ws['!ref']) : null;
      for (const f of s.formulas) {
        const cell = String((f && f.cell) || '').toUpperCase();
        const expr = String((f && f.expr) || '').replace(/^=/, '');
        if (!/^[A-Z]{1,3}\d{1,7}$/.test(cell) || !expr) continue;
        // ⚠️ SheetJS 写公式单元格**必须带缓存值 v**，否则该单元格不会被写出（实测 0.18.5）
        ws[cell] = { t: 'n', f: expr, v: 0 };
        const addr = XLSX.utils.decode_cell(cell);
        if (range) {
          if (addr.r > range.e.r) range.e.r = addr.r;
          if (addr.c > range.e.c) range.e.c = addr.c;
        }
      }
      if (range) ws['!ref'] = XLSX.utils.encode_range(range);
    }
    XLSX.utils.book_append_sheet(wb, ws, name);
  });

  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx', compression: true });
  return { buffer: buf, fileName: `${sanitizeName(projectName)}.xlsx` };
}

/**
 * 生成 Excel 产出物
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

  const parsed = parseSheets(raw);
  if (!parsed.ok) return parsed;

  try {
    const projectName = (prd && prd.project && prd.project.name) || '交付物';
    const { buffer, fileName } = renderXlsx(parsed.sheets, projectName);
    return {
      ok: true,
      files: [{ path: fileName, buffer }],
      summary: `${parsed.sheets.length} 个工作表`,
    };
  } catch (e) {
    return {
      ok: false,
      error: `渲染 xlsx 失败：${e.message}`,
      stage: 'validate',
      errors: [{ type: 'RENDER', message: `渲染 xlsx 失败：${e.message}` }],
    };
  }
}

module.exports = { generate, parseSheets, renderXlsx, loadDep, PROTOCOL };
