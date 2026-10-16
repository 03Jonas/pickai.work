/**
 * pickai.work · C2 PRD 引擎 · M2 骨架裁剪器（★核心）
 * 输入：M1 归一化中间态（normalized）
 * 输出：裁剪结果（pages / dataModel / deploy / style）
 * 铁律：① 只裁剪、不添加（F3 勾选即裁，绝不凭空加页面或表）
 *       ② 不编造（每个结构元素都来自骨架 PAGE_DEFS / TABLE_DEFS + 对话答案）
 *       ③ 页面裁剪为空时回退类型默认清单（不返回空 PRD）
 * 来源：应用模板骨架 v1.0 + C2 实现方案 v0.1 §3 M2
 */

const { TABLE_IDS } = require('./rules');

// ---- F3 label → 页面定义（与 C1 模板库同源，骨架 ID 全集见 rules.js PAGE_IDS） ----
const PAGE_DEFS = {
  tool: {
    main:   { id: 'P01', name: '操作首页',  route: '/index',      blocks: ['导航栏', '核心动作入口', '操作表单'] },
    record: { id: 'P02', name: '记录页',    route: '/records',    blocks: ['操作结果', '历史记录列表'] },
    my:     { id: 'P03', name: '我的页面',  route: '/my',         blocks: ['我的记录', '个人设置'] },
    admin:  { id: 'P04', name: '管理后台',  route: '/admin',      blocks: [] }, // blocks 动态组装
    detail: { id: 'P05', name: '详情页',    route: '/detail/:id', blocks: ['单条详情', '操作入口'] },
    course: { id: 'P05', name: '课程介绍',  route: '/courses',    blocks: ['课程卡片', '老师介绍', '价格表'] },
  },
  site: {
    main:    { id: 'P10', name: '首页',       route: '/',        blocks: ['导航栏', '首屏大标题+CTA', '核心卖点', '行动引导', '页脚'] },
    about:   { id: 'P11', name: '关于页',     route: '/about',   blocks: ['团队介绍', '发展历程', '资质荣誉'] },
    service: { id: 'P12', name: '服务/产品页', route: '/services', blocks: ['服务卡片列表'] },
    contact: { id: 'P13', name: '联系页',     route: '/contact', blocks: ['联系方式', '地图占位', '留言表单'] },
  },
  portal: {
    main: { id: 'P20', name: '首页',     route: '/',        blocks: ['分类入口', '最新内容列表', '置顶推荐'] },
    list: { id: 'P21', name: '列表页',   route: '/list',    blocks: ['分类筛选', '内容卡片列表', '分页'] },
    post: { id: 'P22', name: '详情页',   route: '/post/:id', blocks: ['标题', '正文', '配图', '上一篇下一篇'] },
  },
};

// 类型页面回退默认清单（F3 全未勾选或裁剪后为空时使用）
const DEFAULT_LABELS = {
  tool: ['main', 'record', 'admin'],
  site: ['main', 'about', 'service', 'contact'],
  portal: ['main', 'list', 'post'],
};

// ---- 表定义（骨架文档 §2.2 / §3.2 / §4.2 / §5，MVP 精简字段集） ----
const TABLE_DEFS = {
  sys_config: { note: '通用配置', fields: [
    { name: 'site_name', label: '站名', type: 'string' },
    { name: 'site_slogan', label: '标语', type: 'string' },
    { name: 'contact_info', label: '联系方式', type: 'string' },
  ] },
  site_config: { note: '站点配置（单行）', fields: [
    { name: 'site_name', label: '站名', type: 'string' },
    { name: 'logo', label: 'Logo', type: 'string' },
    { name: 'theme_color', label: '主题色', type: 'string' },
    { name: 'seo_title', label: 'SEO标题', type: 'string' },
    { name: 'contact_info', label: '联系方式', type: 'string' },
  ] },
  form_submit: { note: '表单提交记录', fields: [
    { name: 'form_type', label: '表单类型', type: 'string' },
    { name: 'name', label: '姓名', type: 'string' },
    { name: 'phone', label: '电话', type: 'string' },
    { name: 'wechat', label: '微信', type: 'string' },
    { name: 'message', label: '留言', type: 'text' },
    { name: 'created_at', label: '提交时间', type: 'datetime' },
  ] },
  page_content: { note: '页面内容（简易后台可改）', fields: [
    { name: 'page_key', label: '页面标识', type: 'string' },
    { name: 'block_key', label: '区块标识', type: 'string' },
    { name: 'title', label: '标题', type: 'string' },
    { name: 'content', label: '正文', type: 'text' },
    { name: 'image', label: '图片', type: 'string' },
  ] },
  content_item: { note: '内容条目', fields: [
    { name: 'title', label: '标题', type: 'string' },
    { name: 'content', label: '正文', type: 'text' },
    { name: 'cover', label: '封面图', type: 'string' },
    { name: 'category', label: '分类', type: 'string' },
    { name: 'publish_at', label: '发布时间', type: 'datetime' },
    { name: 'pinned', label: '置顶标记', type: 'boolean' },
    { name: 'status', label: '状态', type: 'string' },
  ] },
  content_category: { note: '内容分类', fields: [
    { name: 'name', label: '名称', type: 'string' },
    { name: 'sort', label: '排序', type: 'int' },
    { name: 'parent_id', label: '父分类', type: 'int' },
  ] },
  user: { note: '用户账号', fields: [
    { name: 'nickname', label: '昵称', type: 'string' },
    { name: 'phone', label: '手机号', type: 'string' },
    { name: 'password_hash', label: '密码哈希', type: 'string' },
    { name: 'role', label: '角色', type: 'string' },
    { name: 'status', label: '状态', type: 'string' },
  ] },
  biz_record: { note: '业务记录', fields: [] }, // 字段按 F10 映射动态填入
  stat_config: { note: '统计配置', fields: [
    { name: 'config_json', label: '统计口径配置', type: 'text' },
  ] },
  admin_account: { note: '管理后台账号', fields: [
    { name: 'username', label: '用户名', type: 'string' },
    { name: 'password_hash', label: '密码哈希', type: 'string' },
    { name: 'role', label: '角色', type: 'string' },
  ] },
  audit_log: { note: '审计日志（关键操作留痕）', fields: [
    { name: 'user_id', label: '操作人', type: 'int' },
    { name: 'action', label: '动作', type: 'string' },
    { name: 'target', label: '目标', type: 'string' },
    { name: 'created_at', label: '时间', type: 'datetime' },
  ] },
};

// ---- F10 核心动作 → biz_record 字段集（骨架 §4.2 映射表落地） ----
const BIZ_FIELDS = {
  reserve: [
    { name: 'service', label: '服务项', type: 'string' },
    { name: 'slot', label: '时间段', type: 'string' },
    { name: 'date', label: '日期', type: 'date' },
    { name: 'contact_name', label: '联系人', type: 'string' },
    { name: 'phone', label: '手机号', type: 'string' },
    { name: 'status', label: '状态', type: 'string' },
  ],
  form: [
    { name: 'form_type', label: '表单类型', type: 'string' },
    { name: 'name', label: '姓名', type: 'string' },
    { name: 'phone', label: '手机号', type: 'string' },
    { name: 'wechat', label: '微信', type: 'string' },
    { name: 'message', label: '留言', type: 'text' },
    { name: 'source_page', label: '来源页面', type: 'string' },
  ],
  checkin: [
    { name: 'item', label: '打卡项', type: 'string' },
    { name: 'date', label: '日期', type: 'date' },
    { name: 'content', label: '内容', type: 'text' },
    { name: 'image', label: '图片', type: 'string' },
    { name: 'streak_days', label: '连续天数', type: 'int' },
  ],
  message: [
    { name: 'topic', label: '主题', type: 'string' },
    { name: 'content', label: '内容', type: 'text' },
    { name: 'nickname', label: '昵称', type: 'string' },
    { name: 'created_at', label: '时间', type: 'datetime' },
    { name: 'seq', label: '序号', type: 'int' },
  ],
};

// U5 风格 → 主题色 token（骨架附录待补完整包，MVP 内置常用色）
const COLOR_MAP = {
  粉紫: '#B388FF',
  米白浅木: '#D7CCC8',
  绿色: '#81C784',
  蓝色: '#64B5F6',
  橙色: '#FFB74D',
  红色: '#EF5350',
  紫色: '#9575CD',
  黑色: '#37474F',
  白色: '#ECEFF1',
};

// ---- Step 1 页面裁剪 ----
function cropPages(type, func) {
  const defs = PAGE_DEFS[type];
  const labels = Array.isArray(func.F3?.labels) && func.F3.labels.length > 0
    ? func.F3.labels
    : DEFAULT_LABELS[type];

  const f11 = func.F11?.label;
  const f12 = func.F12?.label;
  const f2 = func.F2?.labels || [];
  const f4 = func.F4?.label;

  const picked = [];
  const seen = new Set();

  for (const label of labels) {
    const def = defs[label];
    if (!def) continue; // 与骨架不同源则忽略（不编造）
    if (seen.has(def.id)) continue; // 同 ID 去重（detail/course 共用 P05）

    // 依赖检查（tool 类）
    if (type === 'tool') {
      if (def.id === 'P03' && f11 !== 'yes') continue;      // 我的页：需注册体系
      if (def.id === 'P04' && f11 !== 'yes' && f12 !== 'owner' && f12 !== 'both') continue; // 管理页：需管理场景
    }

    const page = { ...def, blocks: [...def.blocks] };
    // P04 管理后台 blocks 动态组装
    if (def.id === 'P04') {
      page.blocks = [
        '全部记录',
        ...(f2.includes('stats') ? ['统计'] : []),
        ...(f4 !== undefined && f4 !== 'provide_once' ? ['内容编辑'] : []),
      ];
    }
    seen.add(def.id);
    picked.push(page);
  }

  // 裁剪后为空 → 回退类型默认清单（带依赖检查，仍为空则保底 main）
  if (picked.length === 0) {
    for (const label of DEFAULT_LABELS[type]) {
      const def = defs[label];
      if (type === 'tool' && def.id === 'P04' && f11 !== 'yes' && f12 !== 'owner' && f12 !== 'both') continue;
      if (!seen.has(def.id)) { seen.add(def.id); picked.push({ ...def, blocks: [...def.blocks] }); }
    }
    if (picked.length === 0 && defs.main) {
      picked.push({ ...defs.main, blocks: [...defs.main.blocks] });
    }
  }

  return picked;
}

// ---- Step 2 数据模型裁剪 ----
function cropDataModel(type, func, tech) {
  const f2 = func.F2?.labels || [];
  const f4 = func.F4?.label;
  const f6 = func.F6?.label;
  const f8 = func.F8?.label;
  const f10 = func.F10?.label;
  const f11 = func.F11?.label;
  const t2 = (tech.T2?.labels || []).filter((l) => l !== 'none');
  const hasContact = t2.includes('contact');
  const hasBiz = t2.includes('pay') || t2.includes('health'); // 交易/健康 → 审计级

  const wanted = new Set();

  wanted.add('sys_config');                       // 全部必生成
  if (type === 'site') wanted.add('site_config');
  if (type === 'site' && f6 === 'yes') wanted.add('form_submit');
  if (type === 'portal') { wanted.add('content_item'); wanted.add('content_category'); }
  if (f4 !== undefined && f4 !== 'provide_once') wanted.add('page_content'); // 自己改内容 → 简易后台
  if (type === 'tool') {
    if (f11 === 'yes') wanted.add('user');
    wanted.add('biz_record');                     // 必生成，字段按 F10
  }
  if (f2.includes('stats')) wanted.add('stat_config');
  // admin_account：B/C 类默认（portal F8=rare 退化为纯静态站除外）；A 类选"自己改内容"时
  if (type === 'portal' ? f8 !== 'rare' : type === 'tool' || f4 !== 'provide_once') {
    wanted.add('admin_account');
  }
  // audit_log：T2 命中交易/健康 或（C 类 + 敏感数据）
  if (hasBiz || (type === 'tool' && t2.length > 0)) wanted.add('audit_log');

  // 按骨架表 ID 全集顺序输出（确定性，幂等）
  const tables = [];
  for (const id of TABLE_IDS) {
    if (!wanted.has(id)) continue;
    const def = TABLE_DEFS[id];
    let fields = def.fields;
    if (id === 'biz_record') {
      fields = BIZ_FIELDS[f10] || BIZ_FIELDS.form; // F10 无映射时默认表单收集
    }
    // 加密标记：T2 含联系方式 → user / 含 phone 字段的业务表加密
    const encrypt = (id === 'user' || (id === 'biz_record' && fields.some((f) => f.name === 'phone'))) && hasContact;
    tables.push({ table: id, note: def.note, fields: fields.map((f) => ({ ...f })), encrypt });
  }
  return tables;
}

// ---- Step 3 部署形态与风格裁剪 ----
function cropDeployStyle(type, func, tech, user) {
  const f2 = func.F2?.labels || [];
  const f6 = func.F6?.label;
  const f8 = func.F8?.label;
  const f11 = func.F11?.label;
  const hasAdminPage = func.F3?.labels?.includes('admin');

  // 部署形态
  let form;
  if (type === 'site') form = f6 === 'yes' ? 'static-lite' : 'static';
  else if (type === 'portal') form = f8 === 'rare' ? 'static' : 'static-lite';
  else form = 'node-sqlite';

  const deploy = { form, docker: form === 'node-sqlite', healthChecks: [] };
  if (form === 'static') deploy.healthChecks = ['页面可访问无404', '静态资源加载无404'];
  else if (form === 'static-lite') deploy.healthChecks = ['页面可访问无404', '表单提交闭环'];
  else {
    deploy.healthChecks = ['注册/登录闭环', '业务写读闭环'];
    if (f11 === 'yes' || hasAdminPage) deploy.healthChecks.push('管理页权限隔离');
  }

  // 风格
  const u5 = user.U5 || {};
  const u3 = user.U3?.label;
  const u4 = user.U4?.label;
  const style = {
    theme: u5.label || 'clean',
    primaryColor: COLOR_MAP[u5.color] || '#546E7A',
    font: '默认',
    mobileFirst: u4 === 'mobile',
    accessibility: u3 === 'beginner',
  };

  return { deploy, style };
}

/**
 * M2 主入口：裁剪器
 * @param {object} n M1 归一化中间态 { meta, func, user, tech }
 * @returns {{ pages, dataModel, deploy, style }}
 */
function crop(n) {
  const type = n.meta.type;
  const pages = cropPages(type, n.func);
  const dataModel = cropDataModel(type, n.func, n.tech);
  const { deploy, style } = cropDeployStyle(type, n.func, n.tech, n.user);
  return { pages, dataModel, deploy, style };
}

module.exports = { crop, PAGE_DEFS, TABLE_DEFS, BIZ_FIELDS };
