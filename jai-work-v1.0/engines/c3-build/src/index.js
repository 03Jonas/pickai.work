/**
 * JAI-work · C3 开发编排引擎 v0.1
 * 职责：schema（PRD JSON）→ 选脚手架 → 注入数据 → 启动 C4 沙箱 → 返回预览 URL
 *
 * MVP 简化边界：
 * 1. 脚手架按"类型 + 复杂度"选：type=site（5 页 site 脚手架） / type=content（3 页 content 脚手架）
 * 2. LLM 填充暂用模板预置 + 字段映射，预留 llmCaller 接口
 * 3. 沙箱用 child_process 启内嵌静态 server（不用 Docker，本机可跑）
 * 4. 端口分配 3001-3999 范围（避开前端 5175 / API 默认 3000）
 * 5. 任务状态由调用方管（本文件只管 build + 返 URL）
 */

const path = require('node:path');
const fs = require('node:fs');
const { injectAll } = require('./inject');
const { startServer, stopServer, defaultPorts } = require('./sandbox');

// ---- 默认主题映射（按 U5 风格）----
const STYLE_PRESETS = {
  business: {
    primaryColor: '#1E40AF',
    primaryColorSoft: '#3B82F6',
    bgColor: '#FFFFFF',
    surfaceColor: '#F8FAFC',
    textColor: '#0F172A',
    textMutedColor: '#64748B',
    borderColor: '#E2E8F0',
    fontHeading: '"Source Han Sans SC", "PingFang SC", system-ui, -apple-system, sans-serif',
    fontBody: '"Source Han Sans SC", "PingFang SC", system-ui, -apple-system, sans-serif',
    radius: '8px',
    spacing: '8px',
  },
  vivid: {
    primaryColor: '#7C3AED',
    primaryColorSoft: '#A78BFA',
    bgColor: '#FAF7FF',
    surfaceColor: '#FFFFFF',
    textColor: '#1F1633',
    textMutedColor: '#6B5B86',
    borderColor: '#E8E0F5',
    fontHeading: '"Source Han Sans SC", "PingFang SC", system-ui, -apple-system, sans-serif',
    fontBody: '"Source Han Sans SC", "PingFang SC", system-ui, -apple-system, sans-serif',
    radius: '14px',
    spacing: '10px',
  },
  professional: {
    primaryColor: '#0F766E',
    primaryColorSoft: '#0D9488',
    bgColor: '#FFFFFF',
    surfaceColor: '#F0FDFA',
    textColor: '#0F172A',
    textMutedColor: '#475569',
    borderColor: '#CBD5E1',
    fontHeading: '"Source Han Sans SC", "PingFang SC", system-ui, -apple-system, sans-serif',
    fontBody: '"Source Han Sans SC", "PingFang SC", system-ui, -apple-system, sans-serif',
    radius: '6px',
    spacing: '8px',
  },
  fresh: {
    primaryColor: '#059669',
    primaryColorSoft: '#34D399',
    bgColor: '#F7FDF9',
    surfaceColor: '#FFFFFF',
    textColor: '#1F2937',
    textMutedColor: '#6B7280',
    borderColor: '#D1FAE5',
    fontHeading: '"Source Han Sans SC", "PingFang SC", system-ui, -apple-system, sans-serif',
    fontBody: '"Source Han Sans SC", "PingFang SC", system-ui, -apple-system, sans-serif',
    radius: '10px',
    spacing: '8px',
  },
};

const DEFAULT_STYLE = STYLE_PRESETS.business;

// ---- 通用占位（所有风格共享，不随风格变）----
const COPY_COMMON = {
  heroCta: '立即咨询',
  heroTitle: '{{siteName}}',
  featureSectionSub: '我们的核心优势',
  team1Name: '张明', team2Name: '李华', team3Name: '王芳',
  // 活动 6 张卡（动态列表脚手架用，业务无关、纯装饰）
  act1Title: '盛大开业', act1Tag: '活动', act1Location: '门店主会场', act1Desc: '欢迎来参加我们的开业活动，多重惊喜等着你。', act1Date: '2026-10-01',
  act2Title: '新品发布', act2Tag: '新品', act2Location: '门店主会场', act2Desc: '全新产品线正式发布，现场体验与试用。', act2Date: '2026-10-15',
  act3Title: '会员沙龙', act3Tag: '会员', act3Location: '会员专区', act3Desc: '会员专属交流活动，深度了解你的需求。', act3Date: '2026-11-01',
  act4Title: '客户答谢', act4Tag: '答谢', act4Location: '门店主会场', act4Desc: '感谢每一位老朋友的长期支持。', act4Date: '2026-11-15',
  act5Title: '主题讲座', act5Tag: '讲座', act5Location: '讲座厅', act5Desc: '干货满满的主题讲座，与你分享实战经验。', act5Date: '2026-12-01',
  act6Title: '线下聚会', act6Tag: '聚会', act6Location: '门店主会场', act6Desc: '和朋友们一起坐坐聊聊，度过愉快的一天。', act6Date: '2026-12-15',
};

// ---- 中文文案模板（按 type + 风格预置）----
const COPY_TEMPLATES = {
  site: {
    business: {
      heroEyebrow: '专业 · 可信赖',
      heroSubtitle: '我们专注于为客户提供高品质的产品与服务，让每一次合作都成为长期信任的开始。',
      feature1Title: '专业团队', feature1Desc: '核心成员拥有 10 年以上行业经验，深度理解客户需求。',
      feature2Title: '品质保障', feature2Desc: '严格的质量管理体系，每一个细节都经过反复打磨。',
      feature3Title: '高效交付', feature3Desc: '成熟的流程与团队协作，确保项目按时按质落地。',
      feature4Title: '持续服务', feature4Desc: '不只是交付，更是从上线到长期运营的全周期陪伴。',
      stat1Value: '500', stat1Suffix: '+', stat1Label: '服务客户',
      stat2Value: '98', stat2Suffix: '%', stat2Label: '客户满意度',
      stat3Value: '10', stat3Suffix: '年', stat3Label: '行业经验',
      stat4Value: '24', stat4Suffix: 'h', stat4Label: '响应时间',
      ctaTitle: '准备好开始了吗？',
      ctaSub: '告诉我们你的需求，我们会安排专业顾问与你对接',
      ctaButton: '立即咨询',
      aboutIntro: '一群把事情做成、也把人做好的人',
      aboutTitle: '我们是谁',
      aboutP1: '我们成立于行业飞速发展的年代，深知客户在快速变化的市场中需要的不仅是一份方案，更是一个能并肩前行的伙伴。',
      aboutP2: '从第一个项目开始，我们就坚持"先把客户的业务搞懂"——这让我们交付的每一份方案都扎实可用。',
      aboutP3: '今天，我们的客户从初创公司到行业领军企业都有。我们用同样的认真对待每一份合作。',
      aboutQuote: '我们相信，专业的事值得用专业的人去做。',
      tl1Year: '创立', tl1Text: '团队成立，专注核心业务方向',
      tl2Year: '突破', tl2Text: '服务客户突破 100 家',
      tl3Year: '成长', tl3Text: '团队扩张，建立完整服务体系',
      tl4Year: '今天', tl4Text: '服务客户超过 500 家',
      team1Role: '创始人 / CEO', team1Desc: '行业资深，专注于把客户的真实需求转化为可落地的方案。',
      team2Role: '技术负责人', team2Desc: '带领技术团队，确保每一个项目都有可靠的实现路径。',
      team3Role: '客户成功', team3Desc: '把"交付完成"变成"长期合作"的关键角色。',
      serviceIntro: '围绕客户的核心场景，提供从策略到执行的一体化服务',
      svc1Tag: '热门', svc1Name: '咨询服务', svc1Desc: '深度了解你的业务，输出可落地的诊断与策略建议。', svc1Price: '按需报价',
      svc2Tag: '核心', svc2Name: '方案设计', svc2Desc: '从 0 到 1 搭建完整方案，覆盖策略、流程、工具与团队。', svc2Price: '按需报价',
      svc3Tag: '标准', svc3Name: '项目实施', svc3Desc: '专业团队驻场或远程协作，按里程碑推进并交付。', svc3Price: '按需报价',
      svc4Tag: '可选', svc4Name: '定制开发', svc4Desc: '针对你的具体场景，定制专属系统或工具。', svc4Price: '按需报价',
      svc5Tag: '持续', svc5Name: '运营陪跑', svc5Desc: '上线不是结束，而是长期合作的开端。', svc5Price: '按需报价',
      svc6Tag: '增值', svc6Name: '培训服务', svc6Desc: '把方法论沉淀到你的团队里，能力真正属于你。', svc6Price: '按需报价',
    },
    vivid: {
      heroEyebrow: '年轻 · 有活力',
      heroSubtitle: '把每个想法变成真实的产品，让世界因为我们的创造而更丰富一点。',
      feature1Title: '创意驱动', feature1Desc: '每一个想法都被认真对待，让它从纸面走向现实。',
      feature2Title: '快速迭代', feature2Desc: '小步快跑，持续优化，让产品在你眼前一天天变好。',
      feature3Title: '用户视角', feature3Desc: '我们不只是做产品，更是和用户一起找到更好的答案。',
      feature4Title: '社区共建', feature4Desc: '和用户一起共建，让产品成为大家共同的作品。',
      stat1Value: '1.2', stat1Suffix: '万', stat1Label: '活跃用户',
      stat2Value: '50', stat2Suffix: '+', stat2Label: '合作创作者',
      stat3Value: '4.9', stat3Suffix: '★', stat3Label: '用户评分',
      stat4Value: '99', stat4Suffix: '%', stat4Label: '续费意愿',
      ctaTitle: '想一起搞点事情？',
      ctaSub: '无论是好点子还是新挑战，我们都很乐意一起聊聊',
      ctaButton: '联系我们',
      aboutIntro: '我们相信，创造是世界上最酷的事',
      aboutTitle: '我们的故事',
      aboutP1: '我们从几个朋友的小想法开始，坚信"好的产品应该让人会心一笑"。',
      aboutP2: '几年下来，我们和用户一起做出了被很多人真心喜欢的产品。',
      aboutP3: '现在我们仍然保持初心：认真地做，认真地玩，认真地对待每一个信任我们的用户。',
      aboutQuote: '把每个小细节做好，产品自己会说话。',
      tl1Year: '想法', tl1Text: '一个关于"让创造更有趣"的小想法',
      tl2Year: '上线', tl2Text: '第一个产品上线，收获第一批用户',
      tl3Year: '增长', tl3Text: '用户数突破 1 万，开始组建团队',
      tl4Year: '今天', tl4Text: '1.2 万活跃用户，与 50+ 创作者合作',
      team1Role: '产品负责人', team1Desc: '把用户的需求变成让人想用的产品。',
      team2Role: '设计负责人', team2Desc: '让每一个界面都既好看又好用。',
      team3Role: '社区负责人', team3Desc: '和用户打成一片，让产品成为大家的事。',
      serviceIntro: '我们提供从创意到落地的完整服务',
      svc1Tag: '新意', svc1Name: '创意策划', svc1Desc: '从你的想法出发，策划出让人眼前一亮的方案。', svc1Price: '按需报价',
      svc2Tag: '好看', svc2Name: '视觉设计', svc2Desc: '不只是好看，更是好用，让品牌有自己的温度。', svc2Price: '按需报价',
      svc3Tag: '好用', svc3Name: '产品设计', svc3Desc: '把复杂的需求变成简单流畅的体验。', svc3Price: '按需报价',
      svc4Tag: '技术', svc4Name: '应用开发', svc4Desc: '稳定可靠的技术实现，让产品能稳稳地跑起来。', svc4Price: '按需报价',
      svc5Tag: '增长', svc5Name: '上线陪跑', svc5Desc: '上线后陪你一起看数据、迭代、让产品变好。', svc5Price: '按需报价',
      svc6Tag: '长期', svc6Name: '运营顾问', svc6Desc: '把运营做成长期可持续的事。', svc6Price: '按需报价',
    },
    professional: {
      heroEyebrow: '专业 · 稳重',
      heroSubtitle: '用专业的力量，为客户创造可衡量的长期价值。',
      feature1Title: '行业深耕', feature1Desc: '深度理解行业逻辑，提供真正专业的解决方案。',
      feature2Title: '数据驱动', feature2Desc: '用数据说话，让每一个决策都有据可依。',
      feature3Title: '合规可靠', feature3Desc: '严格遵守行业规范，让合作无后顾之忧。',
      feature4Title: '长期主义', feature4Desc: '不止于一次合作，更在于长期的价值共建。',
      stat1Value: '300', stat1Suffix: '+', stat1Label: '合作机构',
      stat2Value: '15', stat2Suffix: '年', stat2Label: '行业沉淀',
      stat3Value: '99', stat3Suffix: '%', stat3Label: '合规率',
      stat4Value: '24', stat4Suffix: 'h', stat4Label: '专家响应',
      ctaTitle: '寻求专业合作？',
      ctaSub: '我们已为众多机构提供专业服务，期待与你深入交流',
      ctaButton: '联系专家',
      aboutIntro: '15 年行业沉淀，专注于为客户提供专业服务',
      aboutTitle: '我们的积淀',
      aboutP1: '15 年来，我们见证了行业的起起落落，也积累了大量的实战经验。',
      aboutP2: '我们深知专业不是说说而已——是靠一个个项目磨出来的真功夫。',
      aboutP3: '今天，我们依然是那个用最笨的方法把事情做扎实的团队。',
      aboutQuote: '专业不是口号，是日复一日的严谨。',
      tl1Year: '起步', tl1Text: '在行业中起步，专注核心能力建设',
      tl2Year: '认证', tl2Text: '获得行业关键资质认证',
      tl3Year: '深耕', tl3Text: '服务客户超过 100 家',
      tl4Year: '今天', tl4Text: '成为 300+ 机构的长期合作伙伴',
      team1Role: '首席顾问', team1Desc: '行业资深，输出经得起时间检验的方案。',
      team2Role: '合规负责人', team2Desc: '为每一份合作守住合规底线。',
      team3Role: '风控专家', team3Desc: '在变化中帮客户把控关键风险。',
      serviceIntro: '围绕客户的核心场景，提供专业可靠的服务',
      svc1Tag: '核心', svc1Name: '专业咨询', svc1Desc: '针对你的行业场景，输出经得起考验的方案。', svc1Price: '按需报价',
      svc2Tag: '核心', svc2Name: '合规审查', svc2Desc: '为业务的关键决策做合规把关。', svc2Price: '按需报价',
      svc3Tag: '标准', svc3Name: '风险评估', svc3Desc: '为业务的稳健运行提供风险评估。', svc3Price: '按需报价',
      svc4Tag: '可选', svc4Name: '体系建设', svc4Desc: '为你的团队搭建可复用的方法论体系。', svc4Price: '按需报价',
      svc5Tag: '持续', svc5Name: '长期顾问', svc5Desc: '成为你长期可信赖的外部顾问。', svc5Price: '按需报价',
      svc6Tag: '增值', svc6Name: '行业研究', svc6Desc: '用我们的行业研究帮你的决策站得更高。', svc6Price: '按需报价',
    },
    fresh: {
      heroEyebrow: '清新 · 自然',
      heroSubtitle: '在喧嚣的世界里，做一些让人安静下来的好东西。',
      feature1Title: '自然美学', feature1Desc: '从自然中找灵感，让设计既有温度又有呼吸感。',
      feature2Title: '慢工细活', feature2Desc: '不追求快，只追求每个细节都经得起时间。',
      feature3Title: '真实朴素', feature3Desc: '不浮夸、不堆砌，让真实的好自己说话。',
      feature4Title: '用心服务', feature4Desc: '和每一位用户都做朋友，认真对待每一次交流。',
      stat1Value: '3000', stat1Suffix: '+', stat1Label: '老朋友',
      stat2Value: '4.95', stat2Suffix: '★', stat2Label: '用户评价',
      stat3Value: '5', stat3Suffix: '年', stat3Label: '陪伴时间',
      stat4Value: '90', stat4Suffix: '%', stat4Label: '复购率',
      ctaTitle: '来坐坐聊聊？',
      ctaSub: '无论是买我们的东西，还是单纯想找个人聊聊，都欢迎',
      ctaButton: '联系我们',
      aboutIntro: '我们用五年的时间，慢慢长成了现在的样子',
      aboutTitle: '我们的小故事',
      aboutP1: '从一个人在家做手工开始，到现在的小团队，我们一直没变的是"慢慢来"的态度。',
      aboutP2: '我们相信好东西不需要被吆喝，用过的人会自己说好。',
      aboutP3: '感谢每一位陪伴我们走到这里的朋友。',
      aboutQuote: '慢慢来，比较快。',
      tl1Year: '初心', tl1Text: '一个人开始在家做手工',
      tl2Year: '起步', tl2Text: '上线第一个产品，慢慢积累老朋友',
      tl3Year: '团队', tl3Text: '从一个人变成一个小团队',
      tl4Year: '今天', tl4Text: '3000+ 老朋友，5 年陪伴',
      team1Role: '主理人', team1Desc: '从设计到客服，全都在认真对待。',
      team2Role: '产品伙伴', team2Desc: '把每一份产品都当成送给朋友的心意。',
      team3Role: '用户朋友', team3Desc: '专门陪大家聊聊天，听听大家的故事。',
      serviceIntro: '我们提供的每一份服务，都带着认真和温度',
      svc1Tag: '招牌', svc1Name: '招牌服务', svc1Desc: '我们最受欢迎的服务，老朋友们都在反复推荐。', svc1Price: '按需报价',
      svc2Tag: '推荐', svc2Name: '定制服务', svc2Desc: '根据你的具体需求，做一份专属的方案。', svc2Price: '按需报价',
      svc3Tag: '标准', svc3Name: '日常服务', svc3Desc: '日常随时可用的服务，简单直接。', svc3Price: '按需报价',
      svc4Tag: '可选', svc4Name: '上门服务', svc4Desc: '在合适的时候，我们可以亲自上门。', svc4Price: '按需报价',
      svc5Tag: '持续', svc5Name: '会员服务', svc5Desc: '成为我们的会员，享受长期的陪伴与优惠。', svc5Price: '按需报价',
      svc6Tag: '增值', svc6Name: '咨询服务', svc6Desc: '拿不准的时候，可以来听听我们的建议。', svc6Price: '按需报价',
    },
  },
  // B 类：信息展示站（公告/动态/新手必读等几乎不更新的内容）—— 三页固定（home/list/detail）
  // 不接 LLM 内容生成，内容由 data.js 静态示例填充（未来 C 类再升级为内容后台）
  content: {
    business: {
      heroEyebrow: '动态 · 公告',
      heroSubtitle: '了解我们的最新动态、官方公告与实用信息，所有重要消息都在这里。',
      ctaTitle: '想了解更多信息？',
      ctaSub: '订阅我们的内容，第一时间获取最新消息与官方公告',
      ctaButton: '联系我们',
    },
    vivid: {
      heroEyebrow: '新鲜事 · 好物',
      heroSubtitle: '发现我们最近在玩的新东西、遇到的有趣故事，欢迎一起围观。',
      ctaTitle: '一起玩点什么？',
      ctaSub: '加入我们，一起分享和发现更多有趣的内容与好物',
      ctaButton: '一起加入',
    },
    professional: {
      heroEyebrow: '资讯 · 政策',
      heroSubtitle: '汇集行业最新政策、权威动态与深度分析，为你提供专业的行业洞察。',
      ctaTitle: '获取更多行业资讯？',
      ctaSub: '订阅我们的专业内容，获取深度行业洞察与权威分析',
      ctaButton: '联系专家',
    },
    fresh: {
      heroEyebrow: '日常 · 故事',
      heroSubtitle: '记录我们每天的小日子，和你分享那些温柔的小事。',
      ctaTitle: '来坐坐聊聊？',
      ctaSub: '关注我们，每天都有一点新东西和你分享',
      ctaButton: '联系博主',
    },
  },
};

/**
 * 选风格 → 选模板 → 注入数据 → 启沙箱
 * @param {Object} args
 * @param {Object} args.prd - C2 输出的 PRD（已 confirm 锁定）
 * @param {Object} args.answerJson - 对话答案字典
 * @param {string} [args.scaffoldRoot] - 脚手架根目录（默认 jai-work/scaffolds）
 * @param {string} [args.workdirRoot] - 临时工作目录根（默认 os.tmpdir() + jai-gen）
 * @param {string} [args.projectId] - 项目 ID（默认 prd.meta.from.projectId 或自生成）
 * @param {number} [args.port] - 预览端口（默认自动分配）
 * @param {Object} [args.llmCaller] - 可选 LLM 调用器（v0.1 未使用，预留）
 * @returns {Promise<{ok, projectId, workdir, previewUrl, port, pages, files, logs}>}
 */
async function build({ prd, answerJson, scaffoldRoot, workdirRoot, projectId, port, llmCaller }) {
  const t0 = Date.now();
  const logs = [];
  const log = (msg) => { logs.push(`[${new Date().toISOString().slice(11, 19)}] ${msg}`); };

  if (!prd || !prd.project) {
    return { ok: false, error: 'prd/project 缺失', logs };
  }

  // 1. 项目 ID
  const pid = projectId || prd.meta?.from?.projectId || `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  log(`项目 ID: ${pid}`);

  // 2. 选脚手架
  const type = prd.project.type || 'site';
  const sRoot = scaffoldRoot || path.join(__dirname, '../../../scaffolds');
  const scaffoldDir = path.join(sRoot, type);
  if (!fs.existsSync(scaffoldDir)) {
    return { ok: false, error: `脚手架不存在: ${scaffoldDir}`, logs };
  }
  log(`脚手架: ${scaffoldDir}`);

  // 3. 选风格（U5 → preset）
  const styleKey = (answerJson?.user?.U5?.label || 'business').toLowerCase();
  const preset = STYLE_PRESETS[styleKey] || DEFAULT_STYLE;
  log(`风格: ${styleKey}（${preset.primaryColor}）`);

  // 4. 选文案模板（type + style）
  const copy = COPY_TEMPLATES[type]?.[styleKey] || COPY_TEMPLATES.site.business;
  const siteName = prd.project.name;
  const tagline = (prd.project.desc || '').slice(0, 60) || `${siteName} · 为你而来`;

  // 5. 计算 fieldMap
  const fieldMap = {
    // 站点
    siteName,
    siteNameSlug: toSlug(siteName),
    tagline,
    currentYear: String(new Date().getFullYear()),
    // 联系（占位，待 A 类支持时接 prd.config）
    contactPhone: answerJson?.user?.U1?.raw?.match(/\d{3,}/)?.[0] || '400-888-8888',
    contactEmail: `hello@${toSlug(siteName)}.com`,
    contactAddress: '北京市朝阳区某某大厦 8 层',
    contactHours: '09:00 - 18:00',
    contactWechat: `扫码关注「${siteName}」公众号`,
    contactIntro: `无论是一杯咖啡还是一场合作，我们都非常欢迎`,
    // CTA / Hero
    ...COPY_COMMON,           // 通用占位（heroCta / heroTitle / team1-3Name / act1-6 全套等）
    ...copy,                  // 风格化文案（覆盖 _common 的同 key，如 heroEyebrow/ctaButton/serviceIntro 等）
    heroTitle: siteName,      // 强制把 heroTitle 设为站点名（_common 里的占位被这里覆盖）
    ctaButton: copy.ctaButton || COPY_COMMON.heroCta,
  };

  // 6. 选页面（按 prd.pages 裁剪）
  const wantedPages = pickPages(prd, type);
  log(`保留页面: ${wantedPages.join(', ')}`);

  // 7. 拷贝脚手架到 workdir
  const wdRoot = workdirRoot || path.join(require('node:os').tmpdir(), 'jai-gen');
  if (!fs.existsSync(wdRoot)) fs.mkdirSync(wdRoot, { recursive: true });
  const workdir = path.join(wdRoot, pid);
  if (fs.existsSync(workdir)) fs.rmSync(workdir, { recursive: true, force: true });
  fs.mkdirSync(workdir, { recursive: true });
  copyDir(scaffoldDir, workdir);
  log(`拷贝脚手架 → ${workdir}`);

  // 8. 注入占位符
  const { filesWritten, pageFiles } = injectAll({
    workdir,
    fieldMap,
    style: preset,
    wantedPages,
    pagesDir: 'src/pages',
  });
  log(`注入完成: ${filesWritten} 个文件`);
  log(`生成的页面: ${pageFiles.map((p) => path.basename(p)).join(', ')}`);

  // 9. 启沙箱
  const usePort = port || defaultPorts.next();
  const server = await startServer({ workdir: path.join(workdir, 'src/pages'), port: usePort });
  log(`沙箱已起: http://localhost:${usePort}`);

  return {
    ok: true,
    projectId: pid,
    workdir,
    previewUrl: `http://localhost:${usePort}`,
    port: usePort,
    pages: pageFiles,
    files: filesWritten,
    pidHandle: server.pid,
    startedAt: new Date().toISOString(),
    buildMs: Date.now() - t0,
    logs,
  };
}

/** 选保留页面（按 prd.pages 列表映射到脚手架文件名） */
function pickPages(prd, type) {
  // content 类型三页固定（home/list/detail），不接 prd.pages 裁剪——内容站结构是确定的
  if (type === 'content') return ['home.html', 'list.html', 'detail.html'];
  if (type !== 'site') return ['home.html'];
  const pageMap = {
    home: 'home.html',
    about: 'about.html',
    service: 'service.html',
    contact: 'contact.html',
    activity: 'activity.html',
  };
  const pages = prd.pages || [];
  const wanted = new Set();
  // home 必保留
  wanted.add('home.html');
  for (const p of pages) {
    const id = (p.id || p.key || '').toLowerCase();
    const file = pageMap[id];
    if (file) wanted.add(file);
  }
  // 关于/联系至少保留一个（基础可访问性）
  if (wanted.size < 3) { wanted.add('about.html'); wanted.add('contact.html'); }
  return [...wanted];
}

/** slug 化（用于路径/email/包名） */
function toSlug(s) {
  return String(s || 'site').toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fa5]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'site';
}

/** 递归拷贝目录 */
function copyDir(src, dst) {
  for (const name of fs.readdirSync(src)) {
    const sp = path.join(src, name);
    const dp = path.join(dst, name);
    const stat = fs.statSync(sp);
    if (stat.isDirectory()) {
      fs.mkdirSync(dp, { recursive: true });
      copyDir(sp, dp);
    } else {
      fs.copyFileSync(sp, dp);
    }
  }
}

module.exports = { build, STYLE_PRESETS, COPY_TEMPLATES, stopServer };
