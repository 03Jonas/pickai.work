/**
 * pickai.work · 产出物注册表的「内置实现」装配
 *
 * 由 server/build-orchestrator.cjs 在启动时调用 install() 一次。
 * 这里只注册**引擎层**的实现（c5-generate / text 生成器与校验器）；
 * html 的校验器依赖 server 层的 test-plan.cjs，由编排器自行分流（避免引擎反向依赖 server）。
 *
 * 加一种产出物 = 注册表加一条 + 这里注册「生成器 / 校验器」各一个，主流程不改。
 */
const artifacts = require('./index');
const c5 = require('../c5-generate/src/index');
const textGen = require('./generators/text');
const textVal = require('./validators/text');
const xlsxGen = require('./generators/xlsx');
const xlsxVal = require('./validators/xlsx');
const docxGen = require('./generators/docx');
const docxVal = require('./validators/docx');
const pptxGen = require('./generators/pptx');
const pptxVal = require('./validators/pptx');

let installed = false;

/** 幂等装配（重复调用无副作用） */
function install() {
  if (installed) return;
  installed = true;

  // ---- 生成器 ----
  // site：复用现有 c5-generate（等价重构，行为不变）
  artifacts.registerGenerator('site', (ctx) => c5.generate({
    prd: ctx.prd,
    answerJson: ctx.answerJson,
    caller: ctx.caller,
    mode: ctx.mode,
    // 注（2026-10-02）：原 scaffoldMode（脚手架 few-shot 锚点）已随脚手架机制移除
    pages: ctx.pages,
    attempt: ctx.attempt,
    errors: ctx.errors,
    prevFiles: ctx.prevFiles,
    prompts: ctx.prompts,
    skillTexts: ctx.skillTexts,
    credentials: ctx.credentials,
  }));
  // text：一个生成器覆盖 md / json / csv / 源码包
  artifacts.registerGenerator('text', textGen.generate);
  // xlsx：LLM 出结构化数据 → SheetJS 渲染成真 .xlsx（Ⅱ 渲染型）
  artifacts.registerGenerator('xlsx', xlsxGen.generate);

  // ---- 校验器（与生成器成对）----
  // 文本类四种形态共用一套实现，按 id 分派
  for (const id of ['md', 'json', 'csv', 'code']) {
    if (typeof textVal[id] === 'function') artifacts.registerValidator(id, textVal[id]);
  }
  artifacts.registerValidator('xlsx', xlsxVal.xlsx);
  // docx：LLM 出受限 HTML → html-to-docx 转 .docx
  artifacts.registerGenerator('docx', docxGen.generate);
  artifacts.registerValidator('docx', docxVal.docx);
  // pptx：LLM 出结构化 JSON → pptxgenjs 渲染 .pptx
  artifacts.registerGenerator('pptx', pptxGen.generate);
  artifacts.registerValidator('pptx', pptxVal.pptx);
}

module.exports = { install };
