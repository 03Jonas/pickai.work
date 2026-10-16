/**
 * pickai.work · 公共层 · 官网（单页）配置 schema —— **唯一权威源**
 *
 * 设计文档：docs/02-技术方案/28-平台官网配置模块（终端）设计.md
 *
 * 三条纪律：
 *  ① **schema 驱动**：新增区块只需在此注册（fields + defaults），编辑器与渲染器**零改动**
 *     （与项目「产出物注册表」「菜单目录」同一套思路）。
 *  ② **纯 JS、零依赖**：本文件不引 React / MUI —— 终端（配置器）与静态站（渲染）共用同一份。
 *  ③ **一切输入都不可信**：`normalizeConfig()` 负责补默认、丢未知、卡枚举、剥危险链接与脚本。
 *
 * 文案约定：label 以 `site_` 开头 ⇒ 视为 i18n key（编辑器侧翻译）；否则按字面量。
 *   渲染器**不依赖 i18n** —— 页面上所有可见文案都来自运营填写（决策：官网内容不做多语言）。
 */

// ============================================================================
// 一、链接
// ============================================================================

/** 链接类型：none 纯展示 / url 外链 / anchor 页内区块 / page 站内页面 / preset 预设入口 */
export const LINK_TYPES = ['none', 'url', 'anchor', 'page', 'preset'];

/** 允许的链接协议（⚠️ 禁 javascript: / data: —— 防 XSS） */
export const SAFE_PROTOCOLS = ['http:', 'https:', 'mailto:', 'tel:'];

/** 预设入口（免手输；href 由渲染方通过 presets 注入，默认见 PRESET_DEFAULTS） */
export const PRESETS = [
  { value: 'login', label: 'site_ps_login' },
  { value: 'website', label: 'site_ps_website' },
  { value: 'email', label: 'site_ps_email' },
  { value: 'tel', label: 'site_ps_tel' },
];
export const PRESET_KEYS = PRESETS.map((p) => p.value);

/**
 * 预设入口的**默认地址**。
 * ⚠️ 用**相对路径**（`/u`）而不是写死 `https://pickai.work/u`：
 *    官网本身就跑在裸域上，相对路径等价且**换域名不用改配置**（更稳）。
 *
 * ⚠️ `login` 是**统一登录入口**（2026-10-16 起官网只放这一个按钮）：
 *    点它 → 弹「输入实例」弹窗，**登录目标（用户端 / 中台）在弹窗里选**。
 *    这里的 href 只是**无 JS / 中键打开时的兜底**（回落到用户端入口）。
 *
 * ⚠️ 曾有的「用户端登录 / 中台登录」两项已**直接移除**（2026-10-16 用户拍板）：官网是全新的、
 *    没有存量配置，不做兼容。
 */
export const PRESET_DEFAULTS = {
  login: '/u',
  website: '/',
  email: 'mailto:',
  tel: 'tel:',
};

const MAX_URL = 800;
/** 站内页面 id（= 官网设计的 id，形如 `site_xxxx`）：只做「像不像」的轻校验，存在性由编辑器下拉保证 */
const isPageId = (v) => /^[A-Za-z0-9_-]{4,64}$/.test(String(v || '').trim());
const isRelativePath = (v) => typeof v === 'string' && v.startsWith('/') && !v.startsWith('//');

/** 是否合法且协议安全的绝对 URL */
export function isSafeUrl(v) {
  const s = String(v || '').trim();
  if (!s) return false;
  try {
    const u = new URL(s);
    return SAFE_PROTOCOLS.includes(u.protocol);
  } catch { return false; }
}

/**
 * 把链接对象解析成可直接用于 href 的字符串（渲染器用）。
 * @param {object} link      { type, value, target }
 * @param {object} presets   预设覆盖（可选），如 { login:'https://x.cn/u' }
 */
export function hrefOf(link, presets) {
  if (!link || typeof link !== 'object') return '';
  const { type, value } = link;
  if (type === 'anchor') {
    const v = String(value || '').trim();
    if (!v) return '';
    return v.startsWith('#') ? v : `#${v}`;
  }
  if (type === 'url') return isSafeUrl(value) || isRelativePath(value) ? String(value).trim() : '';
  // 站内页面：官网由多个「设计」组成（一套设计 = 一个单页）→ `?p=<设计id>`
  if (type === 'page') return isPageId(value) ? `/?p=${String(value).trim()}` : '';
  if (type === 'preset') {
    const p = { ...PRESET_DEFAULTS, ...(presets || {}) };
    return PRESET_KEYS.includes(value) ? String(p[value] || '') : '';
  }
  return '';
}

/** 归一化链接对象（非法一律降级为 none） */
export function normalizeLink(raw) {
  const o = raw && typeof raw === 'object' ? raw : {};
  let type = LINK_TYPES.includes(o.type) ? o.type : 'none';
  let value = str(o.value, MAX_URL);
  if (type === 'url' && !(isSafeUrl(value) || isRelativePath(value))) { type = 'none'; value = ''; }
  if (type === 'anchor' && !value) type = 'none';
  if (type === 'page') {
    value = String(value).trim();
    if (!isPageId(value)) { type = 'none'; value = ''; }
  }
  if (type === 'preset' && !PRESET_KEYS.includes(value)) { type = 'none'; value = ''; }
  const target = o.target === '_blank' ? '_blank' : '_self';
  return { type, value, target };
}

// ============================================================================
// 二、通用工具
// ============================================================================

/** 截断为字符串（防超长 / 防非字符串） */
export function str(v, max) {
  if (v === null || v === undefined) return '';
  const s = typeof v === 'string' ? v : String(v);
  return max && s.length > max ? s.slice(0, max) : s;
}

const clamp = (n, min, max, fallback) => {
  const x = Number(n);
  if (!Number.isFinite(x)) return fallback;
  return Math.min(max, Math.max(min, x));
};

/**
 * 富文本清理（**兜底防线**）：剥脚本容器 / 事件属性 / 危险协议。
 * ⚠️ 这是「客户端 + 服务端共用」的轻量白名单 —— 不追求完备，但能挡住最常见的注入向量。
 */
export function sanitizeHtml(html) {
  let s = String(html || '');
  // 1) 整段剔除危险容器（含内容）
  s = s.replace(/<\s*(script|style|iframe|object|embed|link|meta|base|form)\b[\s\S]*?<\s*\/\s*\1\s*>/gi, '');
  s = s.replace(/<\s*(script|style|iframe|object|embed|link|meta|base|form)\b[^>]*\/?>/gi, '');
  // 2) 剔除事件属性 on*
  s = s.replace(/\son[a-z]+\s*=\s*("([^"]*)"|'([^']*)'|[^\s>]+)/gi, '');
  // 3) 剔除 javascript: / vbscript:（href / src / xlink:href）
  s = s.replace(/\b(href|src|xlink:href)\s*=\s*("|')?\s*(javascript|vbscript)\s*:[^"'>\s]*/gi, '$1="#removed"');
  // 4) data: 仅允许 data:image/（其余剔除）
  s = s.replace(/\b(src)\s*=\s*("|')data:(?!image\/)[^"']*("|')/gi, 'src=$2$3');
  return str(s, 20000);
}

// ============================================================================
// 三、页面级字段（theme / nav / seo）
// ============================================================================

export const PAGE_SECTIONS = [
  {
    key: 'theme',
    label: 'site_sec_theme',
    fields: [
      // ⚠️ primary 只读 —— 由品牌色决定（决策 #5：默认锁品牌色，要改去「品牌信息」）
      { key: 'radius', type: 'number', label: 'site_f_radius', min: 0, max: 32, step: 1, default: 16 },
      { key: 'fontScale', type: 'number', label: 'site_f_font_scale', min: 0.9, max: 1.2, step: 0.05, default: 1 },
      { key: 'maxWidth', type: 'number', label: 'site_f_max_width', min: 960, max: 1440, step: 20, default: 1200 },
      { key: 'bg', type: 'color', label: 'site_f_bg', default: '#FFFFFF' },
    ],
  },
  {
    key: 'nav',
    label: 'site_sec_nav',
    fields: [
      { key: 'logoSource', type: 'select', label: 'site_f_logo_source', default: 'brand', options: [
        { value: 'brand', label: 'site_opt_logo_brand' },
        { value: 'custom', label: 'site_opt_logo_custom' },
      ] },
      { key: 'logoUrl', type: 'image', label: 'site_f_logo_url' },
      { key: 'title', type: 'text', label: 'site_f_nav_title', default: 'pickai.work' },
      { key: 'menu', type: 'list', label: 'site_f_nav_menu', itemLabel: 'site_f_menu_item', max: 8, fields: [
        { key: 'label', type: 'text', label: 'site_f_label', default: '' },
        { key: 'link', type: 'link', label: 'site_f_link' },
      ] },
      { key: 'loginLinks', type: 'list', label: 'site_f_login_links', itemLabel: 'site_f_login_item', max: 4,
        hint: 'site_hint_login_links', fields: [
          { key: 'label', type: 'text', label: 'site_f_label', default: '' },
          { key: 'link', type: 'link', label: 'site_f_link' },
        ] },
      { key: 'sticky', type: 'switch', label: 'site_f_sticky', default: true },
    ],
  },
  {
    key: 'seo',
    label: 'site_sec_seo',
    fields: [
      { key: 'title', type: 'text', label: 'site_f_seo_title', max: 120 },
      { key: 'description', type: 'textarea', label: 'site_f_seo_desc', max: 300 },
      { key: 'favicon', type: 'image', label: 'site_f_favicon' },
    ],
  },
];

// ============================================================================
// 四、区块注册表（一期 11 种）
// ============================================================================

const ALIGN_OPTS = [
  { value: 'left', label: 'site_opt_left' },
  { value: 'center', label: 'site_opt_center' },
  { value: 'right', label: 'site_opt_right' },
];

const COL_OPTS = [
  { value: '2', label: '2' },
  { value: '3', label: '3' },
  { value: '4', label: '4' },
];

const BTN_VARIANTS = [
  { value: 'contained', label: 'site_opt_btn_primary' },
  { value: 'outlined', label: 'site_opt_btn_outline' },
  { value: 'text', label: 'site_opt_btn_text' },
];

/** 通用「按钮列表」字段（hero / cta 复用） */
const BUTTONS_FIELD = (label = 'site_f_buttons', max = 2) => ({
  key: 'buttons', type: 'list', label, itemLabel: 'site_f_button', max, fields: [
    { key: 'label', type: 'text', label: 'site_f_btn_label', max: 40 },
    { key: 'link', type: 'link', label: 'site_f_link' },
    { key: 'variant', type: 'select', label: 'site_f_btn_variant', default: 'contained', options: BTN_VARIANTS },
  ],
});

export const BLOCKS = {
  // ---- 1. 主视觉 ----
  hero: {
    type: 'hero', label: 'site_blk_hero', icon: 'Image',
    fields: [
      { key: 'bgImage', type: 'image', label: 'site_f_bg_image' },
      { key: 'title', type: 'text', label: 'site_f_title', max: 80 },
      { key: 'subtitle', type: 'textarea', label: 'site_f_subtitle', max: 300 },
      { key: 'align', type: 'select', label: 'site_f_align', default: 'center', options: ALIGN_OPTS },
      { key: 'overlay', type: 'number', label: 'site_f_overlay', min: 0, max: 90, step: 5, default: 45 },
      { key: 'height', type: 'number', label: 'site_f_height', min: 280, max: 800, step: 20, default: 480 },
      BUTTONS_FIELD(),
    ],
    defaults: {
      bgImage: '', title: '让每个想法都能落地', subtitle: '中文对话 → 需求定稿 → 自动开发 → 私有化交付',
      align: 'center', overlay: 45, height: 480,
      buttons: [{ label: '立即体验', link: { type: 'preset', value: 'login', target: '_self' }, variant: 'contained' }],
    },
  },

  // ---- 2. 图文区 ----
  textImage: {
    type: 'textImage', label: 'site_blk_text_image', icon: 'ViewQuilt',
    fields: [
      { key: 'image', type: 'image', label: 'site_f_image' },
      { key: 'imagePosition', type: 'select', label: 'site_f_image_pos', default: 'left', options: [
        { value: 'left', label: 'site_opt_img_left' },
        { value: 'right', label: 'site_opt_img_right' },
      ] },
      { key: 'title', type: 'text', label: 'site_f_title', max: 80 },
      { key: 'body', type: 'richtext', label: 'site_f_body' },
      BUTTONS_FIELD('site_f_button', 1),
    ],
    defaults: {
      image: '', imagePosition: 'left', title: '从一句话到可交付的产品',
      body: '<p>用自然语言描述你的想法，平台负责澄清需求、生成方案、自动开发与测试，最终交付可私有化部署的完整系统。</p>',
      buttons: [],
    },
  },

  // ---- 3. 功能卡片 ----
  features: {
    type: 'features', label: 'site_blk_features', icon: 'GridOn',
    fields: [
      { key: 'title', type: 'text', label: 'site_f_title', max: 80 },
      { key: 'subtitle', type: 'textarea', label: 'site_f_subtitle', max: 300 },
      { key: 'columns', type: 'select', label: 'site_f_columns', default: '3', options: COL_OPTS },
      { key: 'items', type: 'list', label: 'site_f_items', itemLabel: 'site_f_card', max: 12, fields: [
        { key: 'image', type: 'image', label: 'site_f_icon' },
        { key: 'title', type: 'text', label: 'site_f_card_title', max: 60 },
        { key: 'desc', type: 'textarea', label: 'site_f_desc', max: 400 },
        { key: 'link', type: 'link', label: 'site_f_link' },
      ] },
    ],
    defaults: {
      title: '核心能力', subtitle: '', columns: '3',
      items: [
        { image: '', title: '中文原生', desc: '全程中文对话，无需任何技术背景。', link: { type: 'none', value: '', target: '_self' } },
        { image: '', title: '私有化部署', desc: '代码与数据完全落在自己的服务器。', link: { type: 'none', value: '', target: '_self' } },
        { image: '', title: '行业模板', desc: '沉淀行业模板库，开箱即用。', link: { type: 'none', value: '', target: '_self' } },
      ],
    },
  },

  // ---- 4. 列表 ----
  list: {
    type: 'list', label: 'site_blk_list', icon: 'FormatListBulleted',
    fields: [
      { key: 'title', type: 'text', label: 'site_f_title', max: 80 },
      { key: 'style', type: 'select', label: 'site_f_list_style', default: 'number', options: [
        { value: 'number', label: 'site_opt_list_number' },
        { value: 'icon', label: 'site_opt_list_icon' },
        { value: 'dot', label: 'site_opt_list_dot' },
      ] },
      { key: 'items', type: 'list', label: 'site_f_items', itemLabel: 'site_f_item', max: 20, fields: [
        { key: 'image', type: 'image', label: 'site_f_icon' },
        { key: 'title', type: 'text', label: 'site_f_item_title', max: 60 },
        { key: 'desc', type: 'textarea', label: 'site_f_desc', max: 400 },
      ] },
    ],
    defaults: {
      title: '', style: 'number',
      items: [
        { image: '', title: '需求澄清', desc: 'AI 追问补齐关键信息，输出可执行的 PRD。' },
        { image: '', title: '自动开发', desc: '按方案生成代码并自动修复缺陷。' },
        { image: '', title: '交付上线', desc: '一键部署到自有服务器，数据不出内网。' },
      ],
    },
  },

  // ---- 5. 步骤流程 ----
  steps: {
    type: 'steps', label: 'site_blk_steps', icon: 'LinearScale',
    fields: [
      { key: 'title', type: 'text', label: 'site_f_title', max: 80 },
      { key: 'direction', type: 'select', label: 'site_f_direction', default: 'horizontal', options: [
        { value: 'horizontal', label: 'site_opt_horizontal' },
        { value: 'vertical', label: 'site_opt_vertical' },
      ] },
      { key: 'items', type: 'list', label: 'site_f_items', itemLabel: 'site_f_step', max: 8, fields: [
        { key: 'title', type: 'text', label: 'site_f_step_title', max: 60 },
        { key: 'desc', type: 'textarea', label: 'site_f_desc', max: 300 },
      ] },
    ],
    defaults: {
      title: '三步开始', direction: 'horizontal',
      items: [
        { title: '描述想法', desc: '用中文说清你要什么。' },
        { title: '确认方案', desc: 'AI 输出需求与方案，你点头即可。' },
        { title: '拿到成品', desc: '自动开发测试，交付可部署系统。' },
      ],
    },
  },

  // ---- 6. 图集 ----
  gallery: {
    type: 'gallery', label: 'site_blk_gallery', icon: 'PhotoLibrary',
    fields: [
      { key: 'title', type: 'text', label: 'site_f_title', max: 80 },
      { key: 'columns', type: 'select', label: 'site_f_columns', default: '3', options: COL_OPTS },
      { key: 'items', type: 'list', label: 'site_f_images', itemLabel: 'site_f_image_item', max: 24, fields: [
        { key: 'image', type: 'image', label: 'site_f_image' },
        { key: 'caption', type: 'text', label: 'site_f_caption', max: 80 },
        { key: 'link', type: 'link', label: 'site_f_link' },
      ] },
    ],
    defaults: { title: '', columns: '3', items: [] },
  },

  // ---- 7. 常见问题 ----
  faq: {
    type: 'faq', label: 'site_blk_faq', icon: 'HelpOutline',
    fields: [
      { key: 'title', type: 'text', label: 'site_f_title', max: 80 },
      { key: 'items', type: 'list', label: 'site_f_items', itemLabel: 'site_f_qa', max: 20, fields: [
        { key: 'question', type: 'text', label: 'site_f_question', max: 120 },
        { key: 'answer', type: 'richtext', label: 'site_f_answer' },
      ] },
      { key: 'defaultOpen', type: 'number', label: 'site_f_default_open', min: -1, max: 20, step: 1, default: -1 },
    ],
    defaults: {
      title: '常见问题', defaultOpen: -1,
      items: [
        { question: '需要技术人员参与吗？', answer: '<p>不需要。全程中文对话，非技术同事即可完成。</p>' },
        { question: '数据安全吗？', answer: '<p>支持私有化部署，代码与数据都留在你自己的服务器上。</p>' },
      ],
    },
  },

  // ---- 8. 数据指标 ----
  stats: {
    type: 'stats', label: 'site_blk_stats', icon: 'QueryStats',
    fields: [
      { key: 'title', type: 'text', label: 'site_f_title', max: 80 },
      { key: 'columns', type: 'select', label: 'site_f_columns', default: '3', options: COL_OPTS },
      { key: 'items', type: 'list', label: 'site_f_items', itemLabel: 'site_f_stat', max: 8, fields: [
        { key: 'value', type: 'text', label: 'site_f_stat_value', max: 20 },
        { key: 'unit', type: 'text', label: 'site_f_stat_unit', max: 12 },
        { key: 'label', type: 'text', label: 'site_f_stat_label', max: 40 },
      ] },
    ],
    defaults: {
      title: '', columns: '3',
      items: [
        { value: '10', unit: '倍', label: '交付效率提升' },
        { value: '0', unit: '行', label: '需要写的代码' },
        { value: '100', unit: '%', label: '数据留在本地' },
      ],
    },
  },

  // ---- 9. 行动号召 ----
  cta: {
    type: 'cta', label: 'site_blk_cta', icon: 'Campaign',
    fields: [
      { key: 'title', type: 'text', label: 'site_f_title', max: 80 },
      { key: 'subtitle', type: 'textarea', label: 'site_f_subtitle', max: 200 },
      { key: 'bgColor', type: 'color', label: 'site_f_bg_color', default: '#1F2937' },
      { key: 'textColor', type: 'color', label: 'site_f_text_color', default: '#FFFFFF' },
      BUTTONS_FIELD('site_f_button', 1),
    ],
    defaults: {
      title: '准备好开始了吗？', subtitle: '现在就登录，用一句话开启你的第一个项目。',
      bgColor: '#1F2937', textColor: '#FFFFFF',
      buttons: [{ label: '登录', link: { type: 'preset', value: 'login', target: '_self' }, variant: 'contained' }],
    },
  },

  // ---- 10. 富文本 ----
  richText: {
    type: 'richText', label: 'site_blk_rich_text', icon: 'Article',
    fields: [
      { key: 'body', type: 'richtext', label: 'site_f_body' },
      { key: 'align', type: 'select', label: 'site_f_align', default: 'left', options: ALIGN_OPTS },
      { key: 'maxWidth', type: 'number', label: 'site_f_max_width', min: 480, max: 1440, step: 20, default: 900 },
    ],
    defaults: { body: '<p></p>', align: 'left', maxWidth: 900 },
  },

  // ---- 11. 页脚 ----
  footer: {
    type: 'footer', label: 'site_blk_footer', icon: 'VerticalAlignBottom',
    fields: [
      { key: 'text', type: 'text', label: 'site_f_footer_text', max: 200 },
      { key: 'autoBrand', type: 'switch', label: 'site_f_auto_brand', default: true,
        hint: 'site_hint_auto_brand' },
      { key: 'links', type: 'list', label: 'site_f_footer_links', itemLabel: 'site_f_link_item', max: 8, fields: [
        { key: 'label', type: 'text', label: 'site_f_label', max: 40 },
        { key: 'link', type: 'link', label: 'site_f_link' },
      ] },
    ],
    defaults: {
      text: '', autoBrand: true,
      links: [
        { label: '登录', link: { type: 'preset', value: 'login', target: '_self' } },
      ],
    },
  },
};

/** 新增区块时的候选顺序（编辑器左栏「添加区块」按此列出） */
export const BLOCK_ORDER = [
  'hero', 'textImage', 'features', 'list', 'steps', 'gallery',
  'faq', 'stats', 'cta', 'richText', 'footer',
];

// ============================================================================
// 五、默认值 / 归一化
// ============================================================================

/** 页面级默认（= normalizeConfig({}) 的页面部分） */
export function defaultPage() {
  return {
    version: 1,
    theme: { radius: 16, fontScale: 1, maxWidth: 1200, bg: '#FFFFFF' },
    nav: {
      logoSource: 'brand', logoUrl: '', title: 'pickai.work',
      menu: [],
      // ★ 右上角登录入口（需求明确项）—— 默认**只放一个「登录」**：
      //   点它弹「输入实例」弹窗，**用户端 / 中台在弹窗里选**（2026-10-16 用户定）。
      loginLinks: [
        { label: '登录', link: { type: 'preset', value: 'login', target: '_self' } },
      ],
      sticky: true,
    },
    seo: { title: '', description: '', favicon: '' },
    blocks: [],
  };
}

/** 完整默认 config（含一套可直接用的示例区块） */
export function defaultConfig() {
  const page = defaultPage();
  page.blocks = [
    blockOf('hero'),
    blockOf('features'),
    blockOf('cta'),
    blockOf('footer'),
  ];
  return page;
}

let seq = 0;
/** 生成区块 id（编辑器与服务端共用；带随机后缀避免并发撞号） */
export function newBlockId() {
  seq = (seq + 1) % 1000;
  return `blk_${Date.now().toString(36)}${seq.toString(36)}${Math.random().toString(36).slice(2, 5)}`;
}

/** 按类型造一个带默认值的区块 */
export function blockOf(type) {
  const def = BLOCKS[type];
  if (!def) return null;
  return { id: newBlockId(), type, enabled: true, props: normalizeProps(type, def.defaults) };
}

/** 归一化某区块的 props（未定义字段丢弃，缺失字段补默认） */
export function normalizeProps(type, raw) {
  const def = BLOCKS[type];
  if (!def) return {};
  const src = raw && typeof raw === 'object' ? raw : {};
  const out = {};
  for (const f of def.fields) out[f.key] = normalizeField(f, src[f.key]);
  return out;
}

/** 归一化单个字段值 */
export function normalizeField(f, v) {
  switch (f.type) {
    case 'text':
      return str(v, f.max || 200);
    case 'textarea':
      return str(v, f.max || 1000);
    case 'richtext':
      return sanitizeHtml(v);
    case 'image':
      return str(v, MAX_URL);
    case 'link':
      return normalizeLink(v);
    case 'color':
      return /^#[0-9a-fA-F]{3,8}$/.test(String(v || '')) ? String(v) : (f.default || '#000000');
    case 'number':
      return clamp(v, f.min ?? -Infinity, f.max ?? Infinity, f.default ?? 0);
    case 'switch':
      return v === undefined ? !!f.default : !!v;
    case 'select': {
      const opts = (f.options || []).map((o) => String(o.value));
      const s = v === undefined || v === null ? String(f.default ?? '') : String(v);
      return opts.includes(s) ? s : String(f.default ?? opts[0] ?? '');
    }
    case 'list': {
      const arr = Array.isArray(v) ? v : [];
      const max = f.max || 30;
      return arr.slice(0, max).map((item) => {
        const o = {};
        for (const sf of (f.fields || [])) o[sf.key] = normalizeField(sf, item && item[sf.key]);
        return o;
      });
    }
    default:
      return v;
  }
}

const BLK_ID_RE = /^blk_[a-z0-9]{4,20}$/;

/**
 * 归一化整份 config（入口处唯一防线）。
 * 保证：① 幂等（normalize∘normalize = normalize）；② 未知字段被丢弃；③ 危险内容被剥离。
 */
export function normalizeConfig(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const page = defaultPage();

  // ---- theme ----
  for (const f of PAGE_SECTIONS[0].fields) page.theme[f.key] = normalizeField(f, src.theme?.[f.key]);
  // ---- nav ----
  for (const f of PAGE_SECTIONS[1].fields) page.nav[f.key] = normalizeField(f, src.nav?.[f.key]);
  // ---- seo ----
  for (const f of PAGE_SECTIONS[2].fields) page.seo[f.key] = normalizeField(f, src.seo?.[f.key]);

  // ---- blocks ----
  const seen = new Set();
  const blocks = Array.isArray(src.blocks) ? src.blocks : [];
  page.blocks = blocks.slice(0, 60).reduce((acc, b) => {
    if (!b || typeof b !== 'object') return acc;
    const type = String(b.type || '');
    if (!BLOCKS[type]) return acc; // 未知类型丢弃
    let id = String(b.id || '');
    if (!BLK_ID_RE.test(id) || seen.has(id)) id = newBlockId();
    seen.add(id);
    acc.push({ id, type, enabled: b.enabled !== false, props: normalizeProps(type, b.props) });
    return acc;
  }, []);

  page.version = 1;
  return page;
}

/** config 深拷贝（编辑器改草稿时用，避免引用共享） */
export function cloneConfig(cfg) {
  return JSON.parse(JSON.stringify(cfg || {}));
}
