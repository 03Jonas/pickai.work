/**
 * 产物格式 → 色块配色 · 公共层
 *
 * 为什么抽出来：13 种产物格式的配色在用户端两处逐字重复 ——
 *   BuildPage 的 FMT_COLOR（仅颜色）与 ProjectPage 的 FMT（颜色 + 扩展名 tag），
 *   且形态已分叉（一处 string、一处元组），最容易改一处忘一处。
 *
 * canonical 在服务端 `engines/artifacts`（决定平台能输出哪些格式）；
 * 本表是它的前端镜像，颜色用于交付物的格式色块。
 *
 * 每项 = [底色, 色块上打的文字]。
 */
export const ARTIFACT_FORMATS = {
  html: ['#F97316', 'html'],
  md: ['#64748B', 'md'],
  json: ['#7C3AED', 'json'],
  csv: ['#16A34A', 'csv'],
  code: ['#334155', 'code'],
  xlsx: ['#217346', 'xlsx'],
  docx: ['#2B579A', 'docx'],
  doc: ['#2B579A', 'doc'],
  pptx: ['#D24726', 'pptx'],
  exe: ['#475569', 'exe'],
  zip: ['#B45309', 'zip'],
  pdf: ['#DC2626', 'pdf'],
  txt: ['#64748B', 'txt'],
};

/** 取格式配色：返回 [底色, tag]；未知扩展名回退灰色 + 原扩展名 */
export const formatOf = (ext) => ARTIFACT_FORMATS[ext] || ['#64748B', ext || 'file'];

/** 从文件名取小写扩展名 */
export const extOf = (name) => (name ? (String(name).split('.').pop() || '').toLowerCase() : '');
