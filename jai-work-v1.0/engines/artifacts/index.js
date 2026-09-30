/**
 * JAI-work · 产出物注册表（artifact registry）
 *
 * 设计文档：docs/jai-work-v1.0/13-可配置工作流框架/13-可配置工作流框架.md §7.2
 *
 * 职责：声明"一个工作流最终能产出什么形态"，以及每种形态由谁生成、由谁校验、
 *       怎么预览、怎么交付。**纯数据 + 纯函数，不含任何业务逻辑。**
 *
 * 三条设计约束（来自框架设计）：
 * 1. 加一种产出物 = 注册表加一条 + 实现「生成器 / 校验器」各一个，**主流程一行不改**。
 * 2. 是否打包**不由本表声明** —— 由运行时按交付物文件数自动判定（见 server/build-orchestrator.cjs
 *    的 deliverStage：1 个文件直接给，≥2 个打成 container 指定的包）。本表只声明 container 类型。
 * 3. `kind` / `buildCost` / `risk` / `deferred` 驱动编排器的分流、限流与中台展示。
 *
 * kind 取值（按"生成机制"分类，不是按文件后缀）：
 *   text     —— Ⅰ 直出型：LLM 出文本 → 直接落盘（html / md / json / csv / 源码包）
 *   document —— Ⅱ 渲染型：LLM 出结构化数据 → 库渲染成二进制（docx / xlsx / pptx）
 *   binary   —— Ⅲ 编译型：LLM 出源码 → 工具链编译（exe 等，本期暂缓）
 *   media    —— Ⅳ 生成型：调专用模型（图片 / 视频 / 3D，未实现）
 */

/** 默认产出物：无配置 / 配置损坏时的兜底，保证"配置坏了不会挂站" */
const DEFAULT_ID = 'html';

const ARTIFACTS = {
  // ---- Ⅰ 直出型 ----
  html: {
    id: 'html', kind: 'text', label: '网站',
    ext: '.zip', mime: 'application/zip',
    generator: 'site', validator: 'html', preview: 'sandbox', container: 'zip',
    multiFile: true, buildCost: 'fast', risk: 'low',
  },
  md: {
    id: 'md', kind: 'text', label: 'Markdown 文档',
    ext: '.md', mime: 'text/markdown',
    generator: 'text', validator: 'md', preview: 'text', container: 'zip',
    multiFile: false, buildCost: 'fast', risk: 'low',
  },
  json: {
    id: 'json', kind: 'text', label: 'JSON 数据',
    ext: '.json', mime: 'application/json',
    generator: 'text', validator: 'json', preview: 'text', container: 'zip',
    multiFile: false, buildCost: 'fast', risk: 'low',
  },
  csv: {
    id: 'csv', kind: 'text', label: 'CSV 表格',
    ext: '.csv', mime: 'text/csv',
    generator: 'text', validator: 'csv', preview: 'text', container: 'zip',
    multiFile: false, buildCost: 'fast', risk: 'low',
  },
  code: {
    id: 'code', kind: 'text', label: '源码包',
    ext: '.zip', mime: 'application/zip',
    generator: 'text', validator: 'code', preview: 'text', container: 'zip',
    multiFile: true, buildCost: 'fast', risk: 'low',
  },

  // ---- Ⅱ 渲染型 ----
  xlsx: {
    id: 'xlsx', kind: 'document', label: 'Excel 表格',
    ext: '.xlsx',
    mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    generator: 'xlsx', validator: 'xlsx', preview: 'download', container: 'zip',
    multiFile: false, buildCost: 'fast', risk: 'low',
  },
  docx: {
    id: 'docx', kind: 'document', label: 'Word 文档',
    ext: '.docx',
    mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    generator: 'docx', validator: 'docx', preview: 'download', container: 'zip',
    multiFile: false, buildCost: 'fast', risk: 'low',
  },
  pptx: {
    id: 'pptx', kind: 'document', label: 'PPT 演示文稿',
    ext: '.pptx',
    mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    generator: 'pptx', validator: 'pptx', preview: 'download', container: 'zip',
    multiFile: false, buildCost: 'fast', risk: 'low',
  },

  // ---- Ⅲ 编译型（本期暂缓，deferred=true 仅作设计留位，中台不展示）----
  exe: {
    id: 'exe', kind: 'binary', label: '可执行程序',
    ext: '.zip', mime: 'application/zip',
    generator: 'exe', validator: 'exe', preview: 'none', container: 'zip',
    toolchain: 'go', platforms: ['win-x64', 'linux-x64', 'mac-arm64'],
    multiFile: true, buildCost: 'slow', risk: 'high', requiresReview: true,
    deferred: true, // 本期不实施：见设计文档 §2.4 / §九
  },
};

/**
 * 取产出物定义；未知 id 一律回退默认（配置坏了不会挂站）
 * @param {string} id
 * @returns {object}
 */
function get(id) {
  return ARTIFACTS[String(id || '').trim().toLowerCase()] || ARTIFACTS[DEFAULT_ID];
}

/** 全量列表（含 deferred，供中台按需过滤） */
function list() {
  return Object.values(ARTIFACTS);
}

/** 中台可勾选的产出物（排除本期暂缓的） */
function selectable() {
  return list().filter((a) => !a.deferred);
}

/** 该 id 是否存在且可勾选 */
function isSelectable(id) {
  const a = ARTIFACTS[String(id || '').trim().toLowerCase()];
  return !!a && !a.deferred;
}

/**
 * 归一化 outputs 数组：小写化、剔除非法与暂缓项、去重；全空回退 [DEFAULT_ID]
 * @param {unknown} input
 * @returns {string[]}
 */
function normalizeOutputs(input) {
  const arr = Array.isArray(input) ? input : [];
  const out = [];
  for (const x of arr) {
    const id = String(x || '').trim().toLowerCase();
    if (isSelectable(id) && !out.includes(id)) out.push(id);
  }
  return out.length ? out : [DEFAULT_ID];
}

/** 该产出物是否多文件产物（决定是否需要打包：多文件才打） */
function isMultiFile(id) {
  return !!get(id).multiFile;
}

// ---- 生成器 / 校验器注册表 ----
// 本文件保持「纯数据 + 纯查找」：实现由 builtin.js 在启动时装配（避免与引擎层循环依赖）。
const GENERATORS = new Map();
const VALIDATORS = new Map();

function registerGenerator(name, fn) { GENERATORS.set(name, fn); }
function registerValidator(name, fn) { VALIDATORS.set(name, fn); }
/** 取生成器实现（未注册返回 null，由调用方兜底） */
function getGenerator(name) { return GENERATORS.get(String(name || '')) || null; }
/** 取校验器实现（未注册返回 null，由调用方兜底） */
function getValidator(name) { return VALIDATORS.get(String(name || '')) || null; }

module.exports = {
  ARTIFACTS, DEFAULT_ID,
  get, list, selectable, isSelectable, normalizeOutputs, isMultiFile,
  registerGenerator, registerValidator, getGenerator, getValidator,
};
