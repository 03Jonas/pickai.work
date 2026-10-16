/**
 * pickai.work · C2 PRD 引擎 · M4 PRD 组装器
 * 输入：M1 归一化中间态（normalized）+ M2 裁剪结果（crop）+ M3 计算结果（calc）
 * 输出：① 技术 PRD JSON（schema v0.1，C2 方案 §7）② 用户侧大白话 PRD（A4 展示文本，流程内核 §2.1）
 * 铁律：结构 100% 规则生成，LLM 零参与；只裁剪、不添加；不编造
 *      （feature 全部来自 FEATURE_DEFS 预置表，无 module 归属的 label 一律忽略）
 * 来源：C2 实现方案 v0.1 §3 M4（features 组装规则 / 用户侧 PRD 模板）+ C1 模板库 §5（F2/F10 label）
 */

// ---- 功能预置表：key → { label 中文名, module 骨架ID, desc 大白话 } ----
// desc 为骨架预置文案（M8 LLM 润色器接入后仅替换 desc，不碰结构与 schema）
const FEATURE_DEFS = {
  // ---- tool 核心动作（F10，priority 1）----
  reserve:  { label: '在线预约', module: 'tool.reserve', desc: '选择服务项和时间段，提交预约' },
  form:     { label: '表单提交', module: 'tool.form', desc: '填写并提交表单信息' },
  checkin:  { label: '打卡记录', module: 'tool.checkin', desc: '打卡并记录每日内容' },
  message:  { label: '留言互动', module: 'tool.message', desc: '发布留言，浏览他人留言' },
  // ---- tool F2 勾选（priority 2）----
  stats:    { label: '数据统计', module: 'tool.stats', desc: '查看业务记录与统计数字' },
  cancel:   { label: '取消预约', module: 'tool.cancel', desc: '可自助取消已提交的预约' },
  publish:  { label: '内容发布', module: 'tool.publish', desc: '发布自己的内容（图文）' },
  browse:   { label: '内容浏览', module: 'tool.browse', desc: '浏览列表与他人内容' },
  favorite: { label: '收藏', module: 'tool.favorite', desc: '收藏感兴趣的内容，随时回看' },
  contact:  { label: '联系对方', module: 'tool.contact', desc: '查看对方联系方式并联系' },
  search:   { label: '搜索筛选', module: 'tool.search', desc: '按分类或条件搜索筛选' },
  // ---- tool 用户明确确认的系统功能（priority 2）----
  register: { label: '注册登录', module: 'tool.register', desc: '用户注册账号后登录使用' },
  content:  { label: '内容编辑', module: 'tool.content', desc: '在后台修改内容，前台即时更新' },
  admin:    { label: '管理后台', module: 'tool.admin', desc: '查看全部记录、名单与统计' },
  // ---- site（F2 勾选 priority 2 / 页面隐含 priority 3）----
  showcase:     { label: '品牌展示', module: 'site.hero', desc: '展示品牌、核心卖点与行动引导' },
  lead:         { label: '收集联系方式', module: 'site.form', desc: '访客可留下电话/微信，方便联系' },
  seo:          { label: '基础 SEO', module: 'site.seo', desc: '页面可被搜索引擎收录' },
  about_page:   { label: '关于介绍', module: 'site.about', desc: '介绍团队与背景' },
  service_page: { label: '服务产品展示', module: 'site.service', desc: '展示服务与产品卡片' },
  contact_page: { label: '联系信息展示', module: 'site.contact', desc: '展示联系方式与位置' },
  // ---- portal（F2 priority 2 / F8/F9 追加 priority 2 / 页面隐含 priority 3）----
  portal_browse:   { label: '内容浏览', module: 'portal.list', desc: '浏览内容列表，支持分类筛选' },
  portal_search:   { label: '搜索', module: 'portal.search', desc: '搜索站内内容' },
  portal_gallery:  { label: '图文展示', module: 'portal.detail', desc: '查看内容详情（图文/视频）' },
  portal_admin:    { label: '内容后台', module: 'portal.admin', desc: '后台发布与管理内容' },
  portal_category: { label: '内容分类', module: 'portal.category', desc: '按分类浏览内容' },
  portal_detail:   { label: '详情阅读', module: 'portal.detail', desc: '内容详情阅读体验' },
};

// F2 勾选 label → feature key（按类型分表；无映射的 label 忽略——不编造）
const F2_MAP = {
  tool: { reserve: 'reserve', stats: 'stats', cancel: 'cancel', form: 'form', checkin: 'checkin', message: 'message', search: 'search', favorite: 'favorite', publish: 'publish', browse: 'browse', contact: 'contact' },
  site: { showcase: 'showcase', lead: 'lead' },
  portal: { browse: 'portal_browse', search: 'portal_search', gallery: 'portal_gallery', admin: 'portal_admin' },
};

// features 为空时的类型保底（每种类型至少 1 个功能项，M6 E2 要求）
const FALLBACK_KEY = { site: 'showcase', portal: 'portal_browse', tool: 'reserve' };

/**
 * features 组装（C2 方案 §3 M4）：
 * 1. F10 核心动作 → priority 1（tool 类）
 * 2. F2 勾选展开 → priority 2（去重：与 F10 相同的 label 不重复生成）
 * 3. 类型追加与明确确认功能 → priority 2
 * 4. 页面隐含功能 → priority 3
 * 5. 空结果保底类型默认功能
 * @param {object} n M1 归一化中间态
 * @param {object} crop M2 裁剪结果
 * @returns {Array<{id,label,desc,module,priority}>}
 */
function buildFeatures(n, crop) {
  const type = n.meta.type;
  const func = n.func;
  const pageIds = new Set(crop.pages.map((p) => p.id));
  const features = [];
  const seen = new Set();

  const add = (key, priority) => {
    if (seen.has(key)) return;
    const def = FEATURE_DEFS[key];
    if (!def) return; // 无预置定义 → 忽略（不编造）
    seen.add(key);
    features.push({
      id: `F${String(features.length + 1).padStart(2, '0')}`,
      label: def.label,
      desc: def.desc,
      module: def.module,
      priority,
    });
  };

  // 1. 核心动作（tool）
  if (type === 'tool' && func.F10?.label) add(func.F10.label, 1);

  // 2. F2 勾选展开
  const f2map = F2_MAP[type] || {};
  for (const label of func.F2?.labels || []) {
    if (f2map[label]) add(f2map[label], 2);
  }

  // 3. 类型追加与明确确认功能（priority 2）
  if (type === 'site') {
    if (func.F6?.label === 'yes') add('lead', 2);
    if (func.F7?.label === 'yes') add('seo', 2);
  } else if (type === 'portal') {
    if (func.F8?.label === 'frequent') add('portal_admin', 2);
    if (func.F9?.label === 'large') {
      add('portal_category', 2);
      add('portal_search', 2);
    }
  } else {
    if (func.F11?.label === 'yes') add('register', 2);
    if (func.F4?.label && func.F4.label !== 'provide_once') add('content', 2);
    if (pageIds.has('P04')) add('admin', 2);
  }

  // 4. 页面隐含功能（priority 3）
  if (type === 'site') {
    if (pageIds.has('P10')) add('showcase', 3);
    if (pageIds.has('P11')) add('about_page', 3);
    if (pageIds.has('P12')) add('service_page', 3);
    if (pageIds.has('P13')) add('contact_page', 3);
  } else if (type === 'portal') {
    if (pageIds.has('P20') || pageIds.has('P21')) add('portal_browse', 3);
    if (pageIds.has('P22')) add('portal_detail', 3);
  }
  // tool 类 P01 主功能页即核心动作（F10 已覆盖）、P02/P05 无独立模块归属 → 不生成隐含

  // 5. 保底
  if (features.length === 0) add(FALLBACK_KEY[type], 1);

  return features;
}

// ---- label → 大白话中文（用户侧 PRD 展示用） ----
const LABEL_TEXT = {
  F1: { customer: '给顾客/客户用', member: '给会员/固定用户用', internal: '内部使用', both: '顾客和内部都用', display: '以展示为主', operate: '以操作为主' },
  F4: { provide_once: '一次性提供材料', self_update: '自己能后台更新', copy: '从现成材料复制', suggest: '由 AI 建议' },
  F11: { yes: '需要注册账号', no: '无需注册' },
  F12: { owner: '只有你能看', user: '使用者自己也能看', both: '两边都能看' },
  U1: { customer: '顾客/客户', member: '会员/固定用户', staff: '员工', internal: '内部团队', public: '公众' },
  U2: { tiny: '很小（10 人内）', small: '小规模（几十人）', medium: '中等（几百人）', unknown: '暂不确定' },
  U3: { expert: '很熟练', normal: '一般', beginner: '不太会用（界面要极简）' },
  U4: { mobile: '手机为主', desktop: '电脑为主', both: '都要（手机优先）' },
  U5: { simple: '简洁商务', vivid: '活泼明亮', professional: '沉稳专业', artistic: '文艺清新', clean: '简洁干净' },
  T1: { self_hosted: '放在你自己的服务器/电脑（数据在你手里）', hosted: '由 pickai.work 托管（给你一个链接）' },
  T2: { contact: '联系方式', pay: '支付/交易信息', health: '健康/医疗信息', none: '无敏感信息' },
  T4: { asap: '越快越好（核心优先）', urgent: '越快越好（核心优先）', month: '一个月内', quality: '不着急，做好为止' },
  T5: { both: '都有', server: '只有服务器', domain: '只有域名', none: '都没有（交付时给准备清单）' },
};

const textOf = (map, val) => (val ? map[val] || val : '');

// ---- 用户侧大白话 PRD（A4 展示模板，流程内核 §2.1） ----
function buildUserFacingText(n, crop, calc, features) {
  const L = LABEL_TEXT;
  const lines = [];

  lines.push(`## 📄 需求书：${n.meta.name}`);
  lines.push('');

  // 一、功能需求（按 priority 排序）
  lines.push('**一、功能需求**');
  const sorted = [...features].sort((a, b) => a.priority - b.priority || a.id.localeCompare(b.id));
  for (const f of sorted) lines.push(`${f.id} ${f.label}——${f.desc}`);
  lines.push('');

  // 二、给谁用
  lines.push('**二、给谁用**');
  const u1 = (n.user.U1?.labels || []).map((l) => textOf(L.U1, l)).join('、') || '（未明确）';
  const u5 = textOf(L.U5, n.user.U5?.label) || '（未明确）';
  const u5color = n.user.U5?.color ? `，主色 ${n.user.U5.color}` : '';
  lines.push(`- 目标使用者：${u1}`);
  lines.push(`- 使用规模：${textOf(L.U2, n.user.U2?.label)}`);
  lines.push(`- 使用者水平：${textOf(L.U3, n.user.U3?.label)}`);
  lines.push(`- 主要设备：${textOf(L.U4, n.user.U4?.label)}`);
  lines.push(`- 风格：${u5}${u5color}`);
  lines.push('');

  // 三、技术说明
  lines.push('**三、技术说明（大白话）**');
  const t2 = (n.tech.T2?.labels || []).filter((l) => l !== 'none').map((l) => textOf(L.T2, l)).join('、');
  lines.push(`- 放哪：${textOf(L.T1, n.tech.T1?.label)}`);
  lines.push(`- 登录：${textOf(L.F11, n.func.F11?.label)}`);
  lines.push(`- 敏感数据：${t2 || '无敏感信息'}（${calc.security.level === 'encrypt_audit' ? '加强保护：加密 + 操作留痕' : calc.security.level === 'encrypt' ? '加密存储保护' : '基础防护'}）`);
  lines.push(`- 时间预期：${textOf(L.T4, n.tech.T4?.label)}`);
  lines.push(`- 域名/服务器：${textOf(L.T5, n.tech.T5?.label)}`);
  lines.push('');

  // 四、验收要点
  lines.push('**四、验收要点**');
  lines.push('1. 功能做完后你会看到在线预览，逐项核对 → 2. 确认后打包 → 3. 部署到你的服务器 → 4. 健康检查 + 交付报告（账号密码/部署文档/使用说明）');
  lines.push('');

  // 默认方案（defaults 原样可见，不吞降级项）
  if (n.defaults && n.defaults.length > 0) {
    lines.push('**【默认方案】（你没明确指定、AI 按推荐做的）**');
    for (const d of n.defaults) {
      lines.push(`- ${d.item}：${d.value}（${d.reason || 'AI 推荐' }）`);
    }
    lines.push('');
  }

  lines.push('> ⚠️ 确认后需求将锁定，开发全程自动进行；想改需求可在交付后提增量升级。');

  return lines.join('\n');
}

/**
 * M4 主入口：组装 PRD
 * @param {object} n M1 归一化中间态
 * @param {object} crop M2 裁剪结果
 * @param {object} calc M3 计算结果
 * @returns {{ prd: object, userFacingText: string }}（prd 的 tests 由 M5 填充）
 */
function assemble(n, crop, calc) {
  const features = buildFeatures(n, crop);
  const prd = {
    schemaVersion: '0.1',
    project: {
      name: n.meta.name,
      type: n.meta.type,
      templateId: n.meta.templateId,
      complexity: calc.complexity,
      estMinutes: calc.estMinutes,
    },
    features,
    pages: crop.pages,
    dataModel: crop.dataModel,
    auth: calc.auth,
    style: crop.style,
    deploy: crop.deploy,
    security: calc.security,
    tests: [], // M5 填充
    defaults: n.defaults,
    meta: { from: { answerJsonVersion: '0.1', generatedAt: new Date().toISOString() } },
  };
  return { prd, userFacingText: buildUserFacingText(n, crop, calc, features) };
}

module.exports = { assemble, buildFeatures, buildUserFacingText, FEATURE_DEFS };
