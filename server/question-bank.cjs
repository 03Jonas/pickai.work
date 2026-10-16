/**
 * pickai.work · S1.1 前端 · 问题模板库（C1 规则版共用）
 * 来源：docs/02-技术方案/pickai.work-对话流程脚本-A1A4.md v1.2（F/U/T 三节问题 + R2/R3/R4 规则 + A23 词库）
 * 说明：key 与 C2 引擎 m2/m3/m4 的合法 label 严格对齐（rules.js / PAGE_DEFS / LABEL_TEXT）
 *       选项 label 为展示文案，desc 为大白话解释（前端按钮副行）
 */

// ---- 应用类型（A1 向导第 1 步） ----
// site/portal/tool：C2 白名单内可生成完整 PRD；doc/chat：入口扩展，
// 送 C2 前由 server 边界映射（doc→portal、chat→site，见 index.cjs /api/prd）
// 字段只有 name / type_name / desc：examples、emoji 已废弃（用户端卡片不读取，中台也不展示）
const APP_TYPES = [
  { key: 'site', name: '官网 / 落地页', type_name: '官网/落地页', desc: '给人看的门面：介绍你的产品、服务、联系方式' },
  { key: 'portal', name: '信息展示站', type_name: '信息展示站', desc: '内容多的站点：分类、列表、详情、搜索' },
  { key: 'tool', name: '简单业务工具', type_name: '简单业务工具', desc: '要操作的工具：预约、填表、打卡、留言' },
  { key: 'doc', name: '上传文档建站', type_name: '上传文档', desc: '把已有的 md / Word / PDF / Excel 丢给 AI，帮你长成网站' },
  { key: 'chat', name: '随便聊聊', type_name: '头脑风暴', desc: '没想好也没关系，AI 陪你聊着聊着就有思路了' },
];

// ---- 行业模板（A1 向导第 2 步，可跳过；template_id 透传给 C2 存证） ----
const TEMPLATES = {
  site: [
    { id: 'company_site', name: '公司官网', desc: '企业介绍 + 产品服务 + 联系方式' },
    { id: 'personal_page', name: '个人主页', desc: '个人介绍 + 作品 + 联系入口' },
    { id: 'event_landing', name: '活动落地页', desc: '活动介绍 + 报名/联系引导' },
  ],
  portal: [
    { id: 'news_portal', name: '资讯站', desc: '文章分类 + 列表 + 详情' },
    { id: 'gallery_site', name: '作品集', desc: '图文展示 + 分类浏览' },
    { id: 'resource_lib', name: '资料库', desc: '资料分类 + 检索' },
  ],
  tool: [
    { id: 'store_reserve', name: '门店预约', desc: '预约订位 + 记录 + 管理' },
    { id: 'form_collect', name: '表单收集', desc: '填表提交 + 后台查看' },
    { id: 'checkin_tool', name: '打卡工具', desc: '每日打卡 + 记录' },
    { id: 'community_swap', name: '社区互助', desc: '发布 + 留言 + 收藏' },
  ],
  // doc：文档内容即素材，无需行业模板；chat：头脑风暴无模板
  doc: [],
  chat: [],
};

// ---- A23 基础敏感词库（MVP 内置版，来源：对话脚本 2.7） ----
const BLOCK_WORDS = [
  '赌博', '博彩', '赌场', '彩票代购', '押注', '下注', '庄家', '开奖', '代开发票', '办证',
  '假证', '假货', '仿冒', '违禁品', '毒品', '枪支', '色情', '约炮', '刷单', '刷粉',
  '外挂', '脚本抢购', '非法集资', '传销', '诈骗', '洗钱', '套现', '抽奖收费', '收费开奖', '竞猜下注',
];

// ---- 医疗健康特殊规则：不拦截但提示范围限制 ----
const MEDICAL_WORDS = ['诊断', '开药', '治疗建议', '看病', '问诊开方'];

// ---- 单问题定义 ----
// value 可选：single（默认，单选）/ multi（多选）/ free（自由输入，无选项）
// askIf(ctx)：返回 false 时该题跳过（R4 前置覆盖规则）
// effect(ctx, answer)：回答后的副作用（记 defaults / 追加提问等），返回追加问题对象或 null

const F1 = {
  id: 'F1', section: 'func', label: '主要用途', value: 'single',
  text: '先帮我确认一下：这个东西做出来，主要帮谁、解决什么问题？',
  options: [
    { key: 'display', label: '给顾客/客户看的', desc: '以展示介绍为主' },
    { key: 'member', label: '给会员/固定用户用的', desc: '为他们提供服务' },
    { key: 'internal', label: '给内部用的', desc: '办公协作' },
    { key: 'both', label: '顾客和店里两边都用', desc: '外面的人用，你自己也要看' },
  ],
};

const F2 = {
  id: 'F2', section: 'func', label: '核心功能', value: 'multi',
  text: '你希望它具备哪些核心功能？（可以多选，也可以自己补充）',
  optionsByType: {
    site: [
      { key: 'showcase', label: '展示介绍', desc: '品牌、卖点、产品展示' },
      { key: 'lead', label: '收集联系方式', desc: '访客留下电话/微信' },
    ],
    portal: [
      { key: 'browse', label: '内容分类浏览', desc: '按分类看内容' },
      { key: 'search', label: '搜索', desc: '搜站内内容' },
      { key: 'gallery', label: '图片视频展示', desc: '图文并茂的内容详情' },
      { key: 'admin', label: '后台自己改内容', desc: '不用找开发，自己更新' },
    ],
    tool: [
      { key: 'reserve', label: '预约 / 订位', desc: '选时间提交预约' },
      { key: 'form', label: '表单提交', desc: '填表提交信息' },
      { key: 'checkin', label: '打卡记录', desc: '每日打卡留痕' },
      { key: 'message', label: '留言评论', desc: '发布留言、互相交流' },
      { key: 'stats', label: '简单数据统计', desc: '看记录和统计数字' },
      { key: 'cancel', label: '取消 / 退订', desc: '可自助取消' },
      { key: 'favorite', label: '收藏', desc: '收藏内容随时回看' },
      { key: 'search', label: '搜索筛选', desc: '按条件查找' },
    ],
    // 上传文档建站：文档即素材，功能围绕「怎么读这份文档」
    doc: [
      { key: 'browse', label: '按章节浏览', desc: '拆成条目逐章看' },
      { key: 'search', label: '站内搜索', desc: '直接搜文档里的内容' },
      { key: 'gallery', label: '图文一起展示', desc: '文档里的图表要能看' },
      { key: 'download', label: '提供原文下载', desc: '保留原始文件入口' },
    ],
  },
};

const F3 = {
  id: 'F3', section: 'func', label: '页面清单', value: 'multi',
  text: '大概需要哪些页面？（可以多选）',
  optionsByType: {
    site: [
      { key: 'main', label: '首页', desc: '首屏 + 核心卖点' },
      { key: 'about', label: '关于我们', desc: '团队与背景介绍' },
      { key: 'service', label: '服务 / 产品页', desc: '服务产品卡片' },
      { key: 'contact', label: '联系方式', desc: '联系信息 + 地图' },
    ],
    portal: [
      { key: 'main', label: '首页', desc: '分类入口 + 最新内容' },
      { key: 'list', label: '内容列表页', desc: '分类筛选 + 卡片列表' },
      { key: 'post', label: '内容详情页', desc: '正文 + 配图' },
    ],
    tool: [
      { key: 'main', label: '主功能页', desc: '核心操作入口' },
      { key: 'record', label: '结果 / 记录页', desc: '看自己的记录' },
      { key: 'my', label: '我的页面', desc: '个人信息 + 我的记录' },
      { key: 'admin', label: '管理后台', desc: '你看全部数据的页面' },
      { key: 'detail', label: '详情页', desc: '单条内容详情' },
      { key: 'course', label: '课程 / 项目介绍页', desc: '课程卡片 + 价格' },
    ],
    // 上传文档建站：首页概览 → 目录 → 章节正文
    doc: [
      { key: 'main', label: '首页', desc: '文档概览 + 目录入口' },
      { key: 'list', label: '目录页', desc: '章节条目一览' },
      { key: 'post', label: '正文页', desc: '单章内容展开' },
    ],
  },
};

const F4 = {
  id: 'F4', section: 'func', label: '内容谁来填', value: 'single',
  text: '页面上的内容（文字、图片、产品信息）你打算怎么弄？',
  options: [
    { key: 'provide_once', label: '我提供材料，放上去就行', desc: '一次性，之后基本不动' },
    { key: 'self_update', label: '我会定期更新，最好能自己在后台改', desc: '生成简单后台' },
    { key: 'copy', label: '内容从现成文档/表格复制', desc: '我来整理给你' },
    { key: 'suggest', label: '还没想好，你建议', desc: 'AI 帮你定' },
  ],
};

// F5 仅官网/展示站分支问（R3：业务工具类必然要操作，跳过）
const F5 = {
  id: 'F5', section: 'func', label: '交互程度', value: 'single',
  text: '这个东西是"给人看"为主，还是"要操作"为主？',
  askIf: (ctx) => ctx.type !== 'tool',
  options: [
    { key: 'display', label: '主要给人看', desc: '展示型' },
    { key: 'operate', label: '要有操作', desc: '预约/提交/记录这类动作' },
    { key: 'both', label: '两者都有', desc: '既有展示也要操作' },
  ],
};

const F6 = {
  id: 'F6', section: 'func', label: '收集访客信息', value: 'single',
  text: '要不要收集访客的信息？比如留个电话、微信，方便联系。',
  askIf: (ctx) => ctx.type === 'site',
  options: [
    { key: 'yes', label: '要', desc: '生成联系方式表单' },
    { key: 'no', label: '不要', desc: '纯展示' },
  ],
};

const F7 = {
  id: 'F7', section: 'func', label: '被搜索到', value: 'single',
  text: '希望别人在百度 / 微信里能搜到你的页面吗？',
  askIf: (ctx) => ctx.type === 'site',
  options: [
    { key: 'yes', label: '要', desc: '生成时加基础 SEO' },
    { key: 'no', label: '不用', desc: '够用就行' },
  ],
};

const F8 = {
  id: 'F8', section: 'func', label: '内容更新频率', value: 'single',
  text: '内容大概多久更新一次？',
  askIf: (ctx) => ctx.type === 'portal',
  options: [
    { key: 'frequent', label: '经常更新', desc: '一周几次（生成后台自己发）' },
    { key: 'rare', label: '很少更新', desc: '一个月都不动一次' },
  ],
};

const F9 = {
  id: 'F9', section: 'func', label: '内容量', value: 'single',
  text: '内容大概有多少？心里有个数就行。',
  askIf: (ctx) => ctx.type === 'portal',
  options: [
    { key: 'large', label: '很多（上百条以上）', desc: '需要分类 + 搜索' },
    { key: 'small', label: '几十条以内', desc: '一个列表就够' },
  ],
};

const F10 = {
  id: 'F10', section: 'func', label: '核心动作', value: 'single',
  text: '你做的这个工具，用户进来要做的"核心动作"是哪个？',
  askIf: (ctx) => ctx.type === 'tool',
  options: [
    { key: 'reserve', label: '预约 / 订位', desc: '选服务项和时间段提交预约' },
    { key: 'form', label: '表单提交', desc: '填写并提交表单信息' },
    { key: 'checkin', label: '打卡记录', desc: '打卡并记录每日内容' },
    { key: 'message', label: '留言互动', desc: '发布留言，浏览他人留言' },
  ],
};

const F11 = {
  id: 'F11', section: 'func', label: '注册账号', value: 'single',
  text: '使用者需要注册账号才能用吗？',
  askIf: (ctx) => ctx.type === 'tool',
  options: [
    { key: 'yes', label: '要，每人有自己的账号', desc: '能区分是谁的' },
    { key: 'no', label: '不用，直接填就行', desc: '简单优先' },
    { key: 'no', label: '没想过（推荐：不用注册）', desc: '上线快、门槛低' },
  ],
};

// F12 前置覆盖则跳过（R4：F1=both 或 F3 已选记录页 → 直接引用）
const F12 = {
  id: 'F12', section: 'func', label: '记录给谁看', value: 'single',
  text: '记录 / 数据给谁看？',
  askIf: (ctx) => {
    const f1 = ctx.func.F1?.label;
    const f3 = ctx.func.F3?.labels || [];
    return !(f1 === 'both' || f3.includes('record'));
  },
  options: [
    { key: 'owner', label: '只有你能看', desc: '管理页查看' },
    { key: 'user', label: '使用者自己也能看', desc: '各自看自己的' },
    { key: 'both', label: '两边都能看', desc: '你有全部，使用者看自己的' },
  ],
};

// ---- 上传文档建站专属（doc 模式：文档即素材，问清怎么呈现） ----
const D1 = {
  id: 'D1', section: 'func', label: '文档呈现方式', value: 'single',
  text: '你上传的这份文档，希望它在网站上主要以什么方式呈现？',
  askIf: (ctx) => ctx.type === 'doc',
  options: [
    { key: 'card', label: '拆成条目浏览', desc: '按章节/条款拆开，点进去看' },
    { key: 'article', label: '顺着原文读', desc: '像看文档一样从上往下' },
    { key: 'table', label: '重点在表格数据', desc: '价目表 / 参数表这类' },
    { key: 'mixed', label: '图文混排', desc: '文档里的图要一起展示' },
  ],
};

const D2 = {
  id: 'D2', section: 'func', label: '文档更新频率', value: 'single',
  text: '这份文档之后还会再更新吗？',
  askIf: (ctx) => ctx.type === 'doc',
  options: [
    { key: 'once', label: '基本不更新', desc: '一次性的手册 / 讲义' },
    { key: 'often', label: '会经常更新', desc: '内容是活的，需要常改' },
  ],
};

// ---- 用户画像 ----
const U1 = {
  id: 'U1', section: 'user', label: '目标使用者', value: 'multi',
  text: '做出来之后，主要是什么样的人在用？',
  options: [
    { key: 'customer', label: '顾客 / 客户', desc: '外面的人' },
    { key: 'member', label: '会员 / 固定用户', desc: '常客' },
    { key: 'staff', label: '内部员工', desc: '你自己 / 同事' },
    { key: 'public', label: '公众（谁都能看）', desc: '不限制' },
  ],
};

// R2 追加问题：U1 含员工角色时追加（答案并入 U1.raw，C2 不消费）
const Q_R2 = {
  id: 'R2', section: 'user', label: '员工权限', value: 'single',
  text: '员工能看到什么？',
  options: [
    { key: 'all', label: '全部记录 / 名单', desc: '管理权限' },
    { key: 'limited', label: '只能代客操作，看不到名单', desc: '权限最小化' },
  ],
};

const U2 = {
  id: 'U2', section: 'user', label: '使用规模', value: 'single',
  text: '大概会有多少人用？心里有个数就行。',
  options: [
    { key: 'tiny', label: '个人 / 很小', desc: '10 人以内' },
    { key: 'small', label: '小规模', desc: '几十人' },
    { key: 'medium', label: '中等', desc: '几百人' },
    { key: 'unknown', label: '没概念', desc: '先做着看' },
  ],
};

const U3 = {
  id: 'U3', section: 'user', label: '使用者水平', value: 'single',
  text: '用这个工具的人，平时用手机电脑熟不熟练？',
  options: [
    { key: 'expert', label: '很熟练', desc: '上手快' },
    { key: 'normal', label: '一般', desc: '会用微信、会点网页' },
    { key: 'beginner', label: '不太会用', desc: '界面要非常简单，加大按钮和指引' },
  ],
};

const U4 = {
  id: 'U4', section: 'user', label: '主要设备', value: 'single',
  text: '大家主要用手机看，还是电脑看？',
  options: [
    { key: 'mobile', label: '手机为主', desc: '优先手机体验' },
    { key: 'desktop', label: '电脑为主', desc: '优先电脑体验' },
    { key: 'both', label: '都要（手机优先）', desc: '响应式适配' },
  ],
};

const U5 = {
  id: 'U5', section: 'user', label: '风格偏好', value: 'single',
  text: '视觉风格上，你偏好哪种感觉？',
  options: [
    { key: 'simple', label: '简洁商务', desc: '干净、正式' },
    { key: 'vivid', label: '活泼明亮', desc: '年轻、有活力' },
    { key: 'professional', label: '沉稳专业', desc: '深色、稳重' },
    { key: 'artistic', label: '文艺清新', desc: '柔和、留白' },
    { key: 'clean', label: '你决定', desc: 'AI 推荐简洁干净' },
  ],
};

// 主色调自由输入（U5 之后追加，可跳过）
const Q_COLOR = {
  id: 'COLOR', section: 'user', label: '主色调', value: 'free',
  text: '有没有偏好的主色调？比如"粉紫""米白""绿色"。没有的话直接点"跳过"就行。',
  optional: true,
};

// ---- C8 冲突追问：F11=no 但 F12=user/both（记录脚本 2.6 矛盾对 #3） ----
const Q_CONFLICT1 = {
  id: 'CONFLICT1', section: 'func', label: '记录归属确认', value: 'single',
  text: '不登录就没法区分是谁的记录。你要哪种？',
  options: [
    { key: 'fill_info', label: '每人填名字电话就行', desc: '不用注册，最简单' },
    { key: 'register', label: '改成注册账号', desc: '每人一个账号，更规范' },
  ],
};

// ---- 技术架构 ----
const T1 = {
  id: 'T1', section: 'tech', label: '部署位置', value: 'single',
  text: '做好的东西，你希望放在哪？',
  options: [
    { key: 'self_hosted', label: '放在我自己的服务器 / 电脑上', desc: '数据在你手里（推荐给在意数据的人）' },
    { key: 'hosted', label: '由 pickai.work 托管', desc: '给我一个链接就行' },
    { key: 'self_hosted', label: '还没想好，你建议', desc: '推荐放自己服务器：数据在你手里，随时能搬走' },
  ],
};

const T2 = {
  id: 'T2', section: 'tech', label: '数据敏感度', value: 'multi',
  text: '里面会有比较敏感的信息吗？（如实说就行，决定安全配置）',
  exclusive: 'none', // 选"都没有"时清掉其他
  options: [
    { key: 'contact', label: '有客户联系方式', desc: '电话、微信等' },
    { key: 'pay', label: '有支付 / 交易信息', desc: '涉及资金' },
    { key: 'health', label: '有健康 / 医疗信息', desc: '涉及个人健康' },
    { key: 'none', label: '都没有什么敏感信息', desc: '随便哪都行' },
  ],
};

const T3 = {
  id: 'T3', section: 'tech', label: '登录需求', value: 'single',
  text: '使用者需要注册登录才能用吗？',
  askIf: (ctx) => !ctx.func.F11, // R4：F11 已答则直接引用，不重复问
  options: [
    { key: 'yes', label: '需要', desc: '每人一个账号' },
    { key: 'no', label: '不需要', desc: '直接用' },
  ],
};

const T4 = {
  id: 'T4', section: 'tech', label: '时间预期', value: 'single',
  text: '你希望大概多久能用上？',
  options: [
    { key: 'asap', label: '越快越好', desc: '功能会优先做核心的，其余后续加' },
    { key: 'month', label: '一个月内', desc: '正常节奏' },
    { key: 'quality', label: '不着急，做好为止', desc: '质量优先' },
  ],
};

const T5 = {
  id: 'T5', section: 'tech', label: '域名与服务器', value: 'single',
  text: '你已经有自己的域名（网址）或服务器了吗？',
  options: [
    { key: 'both', label: '都有', desc: '部署条件齐全' },
    { key: 'server', label: '只有服务器', desc: '域名到时再买' },
    { key: 'domain', label: '只有域名', desc: '服务器到时再买' },
    { key: 'none', label: '都没有', desc: '交付时会给你清单和指引' },
  ],
};

// ---- 头脑风暴题组（B：随便聊聊入口专用，free 自由输入；答案落 answers.brainstorm，不进 C2 标准字段） ----
const B1 = {
  id: 'B1', section: 'brainstorm', label: '起因', value: 'free',
  text: '咱先不急着定"要做什么"。最近是因为什么事，让你冒出「想做个东西」的念头？随便说说。',
};
const B2 = {
  id: 'B2', section: 'brainstorm', label: '理想首日', value: 'free',
  text: '想象它明天就能用：你第一件想拿它做的事是什么？',
};
const B3 = {
  id: 'B3', section: 'brainstorm', label: '参照物', value: 'free', optional: true,
  text: '见过别人做的类似的东西吗？哪里喜欢、哪里看不上？（没见过就直接说没有）',
};
const B4 = {
  id: 'B4', section: 'brainstorm', label: '给谁用', value: 'free',
  text: '这东西大概做给谁用？他们和你是什么关系？',
};
const B5 = {
  id: 'B5', section: 'brainstorm', label: '非有不可', value: 'free',
  text: '聊到现在，你觉得哪一块是「非有不可」的？说出来咱们就把它定下来。',
};

// ---- 继续迭代专属题组（中台「继续迭代」工作流） ----
// 语义：对**已交付**的项目做一轮修改，不从零立项。
// 所以只问「这一轮改什么」，不问「你要做什么产品 / 给谁用 / 要哪些功能」——
// 后者由原项目的答案字典作为基线带过来（见 c1-mock.createSession 的 iterateBase）。
// 用户可自行撰写，也可上传修改说明文档（走既有 doc_text 通道）。
const ITERATE_MODE = 'iterate';
const I1 = {
  id: 'I1', section: 'func', label: '改动范围', value: 'multi',
  text: '这一轮想动哪些地方？（可以多选，也可以直接跳过自己写）',
  options: [
    { key: 'text', label: '改文字内容', desc: '标题、介绍、措辞' },
    { key: 'layout', label: '改页面排布', desc: '板块顺序、布局结构' },
    { key: 'content', label: '加内容 / 换素材', desc: '新增板块、替换图文' },
    { key: 'style', label: '改配色样式', desc: '主色、整体风格' },
    { key: 'func', label: '改功能', desc: '表单、预约、列表这类能操作的' },
  ],
};
const I2 = {
  id: 'I2', section: 'func', label: '具体怎么改', value: 'free',
  text: '具体说说想改成什么样？（改哪里、改成什么样，想到哪写到哪；也可以上传一份修改说明）',
};
const I3 = {
  id: 'I3', section: 'func', label: '保持不动', value: 'free', optional: true,
  text: '有没有哪些地方这一轮一定要保持原样、不能动的？（没有就直接跳过）',
};
const I4 = {
  id: 'I4', section: 'func', label: '范围确认', value: 'single',
  text: '最后确认一下这一轮的范围：',
  options: [
    { key: 'only', label: '就改上面说的这些', desc: '其他一律保持原样' },
    { key: 'more', label: '还有想改的', desc: '我再补充几条' },
  ],
};
const ITERATE_QUEUE = ['I1', 'I2', 'I3', 'I4'];

// ---- 问题注册表 ----
const QUESTION_MAP = {
  F1, F2, F3, F4, F5, F6, F7, F8, F9, F10, F11, F12,
  D1, D2,
  U1, U2, U3, U4, U5, R2: Q_R2, COLOR: Q_COLOR, CONFLICT1: Q_CONFLICT1,
  T1, T2, T3, T4, T5,
  B1, B2, B3, B4, B5,
  I1, I2, I3, I4,
};

// ---- 按模式生成问题序列（mode = 用户端向导第 1 步选的入口 key：site/portal/tool/doc/chat） ----
// 各模式差别：chat 先头脑风暴、site 问展示与获客、portal 问内容组织、tool 问核心动作与权限、
// doc 问文档呈现方式；后续 U/T 两节为通用题组（R3/R4 跳过规则在 askIf 里处理）
// 中台新建的「细分模式」没有自己的题组 → 继承其 baseMode 的题组（主流程不变，差异靠提示词 + Skill）
const QUEUE_MODES = ['site', 'portal', 'tool', 'doc', 'chat'];
function buildQuestionQueue(mode, baseMode) {
  const queue = [];
  const push = (id) => queue.push(id);
  const m = String(mode || '');
  const bm = String(baseMode || '');
  // 继续迭代：不从头立项，只问「这一轮改什么」（4 题）——原项目的需求由答案基线带过来
  if (m === ITERATE_MODE) return ITERATE_QUEUE.slice();
  const type = QUEUE_MODES.includes(m) ? m : (QUEUE_MODES.includes(bm) ? bm : 'site');
  // 随便聊聊：先头脑风暴（自由聊），再衔接正式问询（通用题组）
  if (type === 'chat') ['B1', 'B2', 'B3', 'B4', 'B5'].forEach(push);
  // 第一节 功能需求
  ['F1', 'F2', 'F3', 'F4'].forEach(push);
  if (type === 'site') ['F5', 'F6', 'F7'].forEach(push);
  if (type === 'portal') ['F5', 'F8', 'F9'].forEach(push);
  if (type === 'tool') ['F10', 'F11', 'F12'].forEach(push);
  if (type === 'doc') ['D1', 'D2'].forEach(push);
  // 第二节 用户画像
  ['U1', 'U2', 'U3', 'U4', 'U5'].forEach(push);
  // 第三节 技术架构
  ['T1', 'T2', 'T3', 'T4', 'T5'].forEach(push);
  return queue;
}

// ---- 小节小结话术（对齐脚本 2.5） ----
function sectionSummary(section, answers) {
  if (section === 'func') {
    const f2 = (answers.func.F2?.labels || []).join('、');
    return `功能这块我记下了：核心功能包含「${f2}」。接下来我问几个关于"给谁用"的问题。`;
  }
  if (section === 'user') return '使用者的情况我了解了。最后确认几个技术上的小问题。';
  return '';
}

// ---- T2 命中 pay 的降级说明（对齐：在线支付第二期） ----
const PAY_DEMOTE_NOTICE =
  '说明一下：在线支付涉及资金安全和合规要求，pickai.work 第一版暂不承接支付功能，会在交付后作为二期增量升级。你的需求我先记下。';

// ---- 敏感词检测已迁出本文件 ----
// 原 checkBlocked（只认硬编码词表）已由 server/content-guard.cjs 取代：
// 统一取「中台敏感词库（DB sensitive_words）+ 内置兜底词」，输入侧（A23）与
// 产物侧（C11）共用同一套词库。BLOCK_WORDS / MEDICAL_WORDS 仍在此定义，
// 作为 content-guard 的内置兜底词来源，不再直接参与检测。
module.exports = {
  APP_TYPES, TEMPLATES, BLOCK_WORDS, MEDICAL_WORDS,
  QUESTION_MAP, buildQuestionQueue, sectionSummary, PAY_DEMOTE_NOTICE,
  ITERATE_MODE, ITERATE_QUEUE,
};
