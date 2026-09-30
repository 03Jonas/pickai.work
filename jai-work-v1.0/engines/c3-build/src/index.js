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
const { startSandbox, stopSandbox } = require('../../sandbox');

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
  // B 类：预约站（在线预约/订位/到店预约等）—— 三页固定（home/form/thanks），form 页含服务/日期/时段选择
  // 命中：C2 输出 type=tool 且 F10=reserve（C3 引擎在 build 内做 type→scaffoldType 映射）
  // 表单提交暂不接后端，JS 拦截后跳 thanks.html（README 给出三扩展路径：后端预约表/日历同步/短信通知）
  booking: {
    business: {
      heroEyebrow: '在线预约 · 高效对接',
      heroSubtitle: '选好服务项目和时间段，30 秒完成预约，我们按约准时服务。',
      ctaTitle: '准备好预约了吗？',
      ctaSub: '选择合适的时间段，顾问将按约为你提供服务',
      ctaButton: '立即预约',
      benefit1Title: '时段自选', benefit1Desc: '多个时间段灵活可选，把服务安排在你方便的时间。',
      benefit2Title: '准时履约', benefit2Desc: '预约成功后我们准时到场，绝不让你白等。',
      benefit3Title: '随时可改', benefit3Desc: '行程有变？提前联系我们即可免费改期或取消。',
      faq1Q: '预约后可以改时间吗？',
      faq1A: '可以。预约开始前联系我们即可免费改期或取消，不收取任何费用。',
      faq2Q: '预约需要付费吗？',
      faq3Q: '临时来不了怎么办？',
      faq2A: '预约本身免费，服务费用按所选项目在服务时结算，先说明白再消费。',
      faq3A: '提前告知我们即可帮你保留名额或改期，尽量不影响你的后续安排。',
      formServiceLabel: '服务项目', formDateLabel: '预约日期', formTimeLabel: '时间段',
      bkSvc1Name: '标准咨询服务', bkSvc2Name: '方案评估', bkSvc3Name: '上门勘查', bkSvc4Name: '专属定制洽谈',
      bkSlot1: '09:00-11:00', bkSlot2: '11:00-13:00', bkSlot3: '14:00-16:00', bkSlot4: '16:00-18:00',
      formNameLabel: '你的称呼', formPhoneLabel: '联系电话',
      formMessageLabel: '补充说明', formSubmitButton: '提交预约', formAgreeText: '我已阅读并同意《隐私政策》，授权处理我的预约信息。',
      formPrivacyText: '我们仅将你填写的信息用于本次预约安排，不会用于其他用途或分享给第三方。',
      thanksTitle: '预约成功',
      thanksSub: '你的预约已提交，我们将按所选时段为你安排服务。',
      thanksNextTitle: '接下来会这样推进',
      thanksStep1: '我们会通过你留下的电话确认预约信息与服务细节。',
      thanksStep2: '预约当日请准时到场，如需改期请提前联系我们。',
      thanksStep3: '服务完成后我们会回访，收集你的反馈。',
    },
    vivid: {
      heroEyebrow: '占个位 · 一起来玩',
      heroSubtitle: '挑一个你方便的时段约起来，好玩的体验都在等你。',
      ctaTitle: '想锁定下一个名额？',
      ctaSub: '热门时段手慢无，早点预约早点安排',
      ctaButton: '立即占位',
      benefit1Title: '名额好抢', benefit1Desc: '四个时段随你挑，手机上 30 秒就能锁定名额。',
      benefit2Title: '到点就开', benefit2Desc: '约了几点就几点开场，绝不拖泥带水。',
      benefit3Title: '拉群剧透', benefit3Desc: '预约成功拉你进场群，活动彩蛋第一时间剧透。',
      faq1Q: '能改期或者退吗？',
      faq1A: '开场前 24 小时都可以免费改期，名额也可以转让给朋友。',
      faq2Q: '一个人也能来吗？',
      faq3Q: '带朋友要另外预约吗？',
      faq2A: '当然可以，很多朋友就是一个人来、一群人走的，放心冲。',
      faq3A: '帮朋友多占一个名额就行，备注里写上 TA 的称呼，到场一起签到。',
      formServiceLabel: '想体验什么', formDateLabel: '哪天来', formTimeLabel: '什么场次',
      bkSvc1Name: '周末体验场', bkSvc2Name: '主题工作坊', bkSvc3Name: '小组对局', bkSvc4Name: '定制专场',
      bkSlot1: '10:00-12:00', bkSlot2: '13:00-15:00', bkSlot3: '15:30-17:30', bkSlot4: '19:00-21:00',
      formNameLabel: '你的昵称', formPhoneLabel: '手机号',
      formMessageLabel: '想说的话', formSubmitButton: '锁定名额', formAgreeText: '我同意主办方通过我的联系方式发送活动通知。',
      formPrivacyText: '你填写的所有信息仅用于本次活动安排，不会做其他用途。',
      thanksTitle: '占位成功！',
      thanksSub: '名额已经锁定，就等你来现场了！',
      thanksNextTitle: '接下来的事',
      thanksStep1: '我们会通过短信/微信发送场次确认与到场提醒。',
      thanksStep2: '活动当天凭手机号签到入场，别迟到哦。',
      thanksStep3: '活动后邀请你加入社群，认识更多同好。',
    },
    professional: {
      heroEyebrow: '预约制 · 一对一',
      heroSubtitle: '所有服务均采用预约制，选择合适时段，确保每位客户获得完整的一对一时间。',
      ctaTitle: '需要安排专属时间？',
      ctaSub: '提交预约，我们按约定时段为你保留完整的一对一服务时间',
      ctaButton: '预约专家',
      benefit1Title: '专属时段', benefit1Desc: '预约时段全程只服务你一位，沟通不被打扰。',
      benefit2Title: '提前准备', benefit2Desc: '确认预约后提前了解你的情况，到场直接进入正题。',
      benefit3Title: '行程可控', benefit3Desc: '所有预约全程可追溯，改期取消均有清晰流程。',
      faq1Q: '改期或取消的规则是？',
      faq1A: '预约时段开始前联系我们即可免费改期或取消，全程无隐性费用。',
      faq2Q: '预约时需要提供哪些信息？',
      faq3Q: '可以指定服务人员吗？',
      faq2A: '服务项目、日期与联系方式即可；如有具体诉求可在补充说明中提前告知。',
      faq3A: '可以。在补充说明中注明期望，确认预约时我们会尽量满足安排。',
      formServiceLabel: '预约事项', formDateLabel: '预约日期', formTimeLabel: '预约时段',
      bkSvc1Name: '专业咨询（60 分钟）', bkSvc2Name: '方案评审', bkSvc3Name: '合规诊断', bkSvc4Name: '定制服务洽谈',
      bkSlot1: '09:30-11:00', bkSlot2: '11:00-12:30', bkSlot3: '14:00-15:30', bkSlot4: '15:30-17:00',
      formNameLabel: '姓名', formPhoneLabel: '联系电话',
      formMessageLabel: '需求说明', formSubmitButton: '提交预约申请', formAgreeText: '我同意《隐私政策》与《服务协议》，并确认所填信息真实有效。',
      formPrivacyText: '本表信息按合规要求加密保存，授权专人查阅，不会泄露给第三方。',
      thanksTitle: '预约申请已提交',
      thanksSub: '我们已收到你的预约申请，将按所选时段为你安排。',
      thanksNextTitle: '我们的处理流程',
      thanksStep1: '工作人员会在 2 小时内电话确认预约信息与准备事项。',
      thanksStep2: '确认后为你锁定时段，提前做好服务准备。',
      thanksStep3: '请按约到场；如需改期，提前联系我们即可免费调整。',
    },
    fresh: {
      heroEyebrow: '约个时间 · 来坐坐',
      heroSubtitle: '挑个舒服的时段，把一部分时间留给自己，我们备好茶等你。',
      ctaTitle: '想好哪天过来了吗？',
      ctaSub: '选个合适的时段约上，来不了随时改，不勉强',
      ctaButton: '约个时间',
      benefit1Title: '慢慢挑', benefit1Desc: '一天四个时段，总有一个适合你的节奏。',
      benefit2Title: '不催不赶', benefit2Desc: '预约制保证每个人都被从容对待，不用排队等位。',
      benefit3Title: '随时改', benefit3Desc: '临时有事说一声就行，我们理解生活总有意外。',
      faq1Q: '临时来不了怎么办？',
      faq1A: '提前说一声就好，帮你改期或保留名额，不会为难你。',
      faq2Q: '可以约两个人吗？',
      faq3Q: '带小孩方便吗？',
      faq2A: '可以呀，备注里说一声，我们会按人数准备好位置和材料。',
      faq3A: '很欢迎，环境对小朋友友好，备注里写上孩子年龄我们提前安排。',
      formServiceLabel: '想约什么', formDateLabel: '哪天方便', formTimeLabel: '喜欢的时段',
      bkSvc1Name: '手作体验', bkSvc2Name: '下午茶位', bkSvc3Name: '小班课程', bkSvc4Name: '包场小聚',
      bkSlot1: '10:00-12:00', bkSlot2: '13:30-15:30', bkSlot3: '16:00-18:00', bkSlot4: '19:00-21:00',
      formNameLabel: '怎么称呼你', formPhoneLabel: '联系方式',
      formMessageLabel: '想说的', formSubmitButton: '就这样约上', formAgreeText: '我同意把这则预约信息送到你们这里。',
      formPrivacyText: '你填写的信息只用于这次预约安排，不会给任何别人。',
      thanksTitle: '约好啦',
      thanksSub: '时段已经为你留好，到时候见。',
      thanksNextTitle: '接下来',
      thanksStep1: '我们会通过你留的联系方式发一条确认提醒。',
      thanksStep2: '到店报手机号就行，其他都交给我们。',
      thanksStep3: '期待和你见面。',
    },
  },
  // C 类：表单收集站（联系咨询/活动报名/意见反馈/订阅等）—— 三页固定（home/form/thanks）
  // 命中：C2 输出 type=tool 且 F10=form（C3 引擎在 build 内做 type→scaffoldType 映射）
  // 表单提交暂不接后端，JS 拦截后跳 thanks.html（README 给出三扩展路径：第三方表单/webhook CRM/自建 submit）
  form: {
    business: {
      heroEyebrow: '专业咨询 · 快速响应',
      heroSubtitle: '留下你的需求与联系方式，1 个工作日内安排专属顾问对接。',
      ctaTitle: '准备开始合作？',
      ctaSub: '填写需求表单，顾问会在 1 个工作日内主动联系你',
      ctaButton: '立即咨询',
      benefit1Title: '专业团队', benefit1Desc: '核心成员拥有 10 年以上行业经验，懂你的业务场景。',
      benefit2Title: '高效响应', benefit2Desc: '提交后 1 个工作日内必有回复，绝不让你等。',
      benefit3Title: '信息安全', benefit3Desc: '严格的数据保护体系，你的信息只用于本次咨询。',
      faq1Q: '提交后多久能收到回复？',
      faq1A: '1 个工作日内会有专属顾问通过你留下的电话或邮箱主动联系。',
      faq2Q: '咨询是否收费？',
      faq2A: '首次咨询完全免费，达成合作意向后再确认具体的服务方案与报价。',
      faq3Q: '能当面沟通吗？',
      faq3A: '可以。联系确认后可以预约线下到访或视频会议，时间灵活安排。',
      formNameLabel: '你的称呼', formPhoneLabel: '联系电话', formEmailLabel: '电子邮箱（选填）',
      formMessageLabel: '想了解什么', formSubmitButton: '提交咨询', formAgreeText: '我已阅读并同意《隐私政策》，授权处理我的提交信息。',
      formPrivacyText: '我们仅将你填写的信息用于本次咨询，不会用于其他用途或分享给第三方。',
      thanksTitle: '已收到你的咨询',
      thanksSub: '感谢你的信任，我们已收到提交的信息。',
      thanksNextTitle: '接下来会这样推进',
      thanksStep1: '我们会在 1 个工作日内通过你留下的电话或邮箱主动联系。',
      thanksStep2: '专属顾问与你确认具体需求，给出初步方案。',
      thanksStep3: '达成合作意向后启动正式服务。',
    },
    vivid: {
      heroEyebrow: '一起来玩 · 报名',
      heroSubtitle: '想加入我们的活动或体验？填好下面几项就能完成报名。',
      ctaTitle: '想参加下一场？',
      ctaSub: '留下信息，我们会第一时间通知你后续活动',
      ctaButton: '立即报名',
      benefit1Title: '报名超快', benefit1Desc: '3 个字段，30 秒搞定，不繁琐。',
      benefit2Title: '优先通知', benefit2Desc: '提交后第一时间收到新活动消息，不错过。',
      benefit3Title: '专属福利', benefit3Desc: '报名成功即可获得活动专属福利与小礼物。',
      faq1Q: '报名后能改时间吗？',
      faq1A: '可以，活动开始前 24 小时都可以联系客服改时间或取消。',
      faq2Q: '活动是免费的吗？',
      faq2A: '基础场免费，部分深度场会有小额成本费，报名后会详细说明。',
      faq3Q: '可以带朋友一起来吗？',
      faq3A: '非常欢迎，替朋友一起报名即可，备注里写上他的姓名。',
      formNameLabel: '你的昵称', formPhoneLabel: '手机号', formEmailLabel: '邮箱（选填）',
      formMessageLabel: '想说的话', formSubmitButton: '提交报名', formAgreeText: '我同意主办方通过我的联系方式发送活动通知。',
      formPrivacyText: '你填写的所有信息仅用于本次活动通知，不会做其他用途。',
      thanksTitle: '报名成功！',
      thanksSub: '期待和你在现场见面！',
      thanksNextTitle: '接下来的事',
      thanksStep1: '我们会通过短信/微信发送活动确认与提醒。',
      thanksStep2: '活动当天凭手机号签到入场。',
      thanksStep3: '活动后邀请你加入我们的社群，认识更多同好。',
    },
    professional: {
      heroEyebrow: '专业咨询 · 权威',
      heroSubtitle: '面向专业人士的深度咨询服务，留下信息将由资深顾问对接。',
      ctaTitle: '需要专业支持？',
      ctaSub: '提交需求，资深专家会在 24 小时内对接',
      ctaButton: '联系专家',
      benefit1Title: '资深专家', benefit1Desc: '对接的顾问均拥有 10 年以上行业经验。',
      benefit2Title: '合规可靠', benefit2Desc: '严格遵守行业规范，所有合作流程合规可追溯。',
      benefit3Title: '深度方案', benefit3Desc: '不止是回答问题，更给出可落地的完整方案。',
      faq1Q: '咨询的流程是怎样的？',
      faq1A: '提交需求 → 24 小时内对接 → 初步评估 → 确认合作 → 深度方案输出。',
      faq2Q: '咨询成果会保密吗？',
      faq2A: '全程签署保密协议（NDA），所有沟通与产出物受法律保护。',
      faq3Q: '如何收费？',
      faq3A: '按项目复杂度与周期报价，达成合作前会出具明确的方案与报价单。',
      formNameLabel: '姓名', formPhoneLabel: '联系电话', formEmailLabel: '工作邮箱',
      formMessageLabel: '需求描述', formSubmitButton: '提交咨询申请', formAgreeText: '我同意《隐私政策》与《咨询服务协议》，并确认所填信息真实有效。',
      formPrivacyText: '本表信息按行业合规要求加密保存，授权专人查阅，不会泄露给第三方。',
      thanksTitle: '申请已提交',
      thanksSub: '我们已收到你的专业咨询申请。',
      thanksNextTitle: '我们的处理流程',
      thanksStep1: '24 小时内，资深专家会主动联系你确认需求细节。',
      thanksStep2: '基于需求输出初步评估与方案框架。',
      thanksStep3: '确认合作意向后启动正式项目，签署协议与保密条款。',
    },
    fresh: {
      heroEyebrow: '聊聊 · 分享',
      heroSubtitle: '想和我们说点什么？填好下面几项就能把你的想法送到我们耳边。',
      ctaTitle: '想说点啥？',
      ctaSub: '不管是建议、想法还是单纯想聊天，都欢迎你填一下',
      ctaButton: '写点什么',
      benefit1Title: '我们认真看', benefit1Desc: '每一条留言我们都会认真读，必要时直接回复。',
      benefit2Title: '会认真回', benefit2Desc: '不是机器人自动回复，是真的人在认真对待。',
      benefit3Title: '纯交流', benefit3Desc: '不打扰、不推销，单纯想听听你的声音。',
      faq1Q: '多久会回复？',
      faq1A: '工作日 1-2 天内会回复，节假日可能稍晚一些。',
      faq2Q: '留言会被公开吗？',
      faq2A: '不会，留言只用于我们的内部阅读，征得同意才会公开。',
      faq3Q: '能匿名吗？',
      faq3A: '可以，姓名随便起一个，电话邮箱填你的就行，我们不核对身份。',
      formNameLabel: '怎么称呼你', formPhoneLabel: '联系方式', formEmailLabel: '邮箱（选填）',
      formMessageLabel: '想说啥', formSubmitButton: '送出去', formAgreeText: '我同意把这则留言送到你们这里。',
      formPrivacyText: '你写的内容只有我们看，会认真对待，不会转发给任何人。',
      thanksTitle: '已收到，谢谢你',
      thanksSub: '你的留言已送到，我们会认真读。',
      thanksNextTitle: '接下来',
      thanksStep1: '我们会认真读你的每一句话。',
      thanksStep2: '如果想回复，会通过你留的联系方式找你。',
      thanksStep3: '期待下一次相遇。',
    },
  },
  // B 类：信息展示站（公告/动态/新手必读等几乎不更新的内容）—— 三页固定（home/list/detail）
  // 不接 LLM 内容生成，内容由 data.js 静态示例填充（未来扩展再升级为内容后台）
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

  // 2. 选脚手架（type='tool' + F10='form'/'reserve' 兼容映射到 scaffolds/form|booking/）
  const type = prd.project.type || 'site';
  let scaffoldType = type;
  if (type === 'tool') {
    const f10 = answerJson?.func?.F10?.label;
    if (f10 === 'form') scaffoldType = 'form';
    if (f10 === 'reserve') scaffoldType = 'booking';
  }
  const sRoot = scaffoldRoot || path.join(__dirname, '../../../scaffolds');
  const scaffoldDir = path.join(sRoot, scaffoldType);
  if (!fs.existsSync(scaffoldDir)) {
    return { ok: false, error: `脚手架不存在: ${scaffoldDir}`, logs };
  }
  log(`脚手架: ${scaffoldDir}（scaffoldType=${scaffoldType}）`);

  // 3. 选风格（U5 → preset）
  const styleKey = (answerJson?.user?.U5?.label || 'business').toLowerCase();
  const preset = STYLE_PRESETS[styleKey] || DEFAULT_STYLE;
  log(`风格: ${styleKey}（${preset.primaryColor}）`);

  // 4. 选文案模板（scaffoldType + style；type='tool'→form 走 form 模板，不落空到 site）
  const copy = COPY_TEMPLATES[scaffoldType]?.[styleKey] || COPY_TEMPLATES.site.business;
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

  // 6. 选页面（按 scaffoldType 走脚手架适配的裁剪——type='tool'+F10='form' 经映射后走 form 分支）
  const wantedPages = pickPages(prd, scaffoldType);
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

  // 9. 启沙箱（B-109：端口交给沙箱自动探测）
  //    走统一沙箱接口：Docker 可用 → nginx 容器隔离；否则 → 简式沙箱
  //    （实现与降级策略见 engines/sandbox/index.js；可用 JAI_SANDBOX=simple|docker|auto 覆盖）
  const sb = await startSandbox({ workdir: path.join(workdir, 'src/pages'), projectId: pid, port });
  if (!sb.ok) throw new Error(`沙箱启动失败：${sb.error}`);
  const usePort = sb.port;
  log(`沙箱已起（${sb.provider}）: http://localhost:${usePort}`);

  return {
    ok: true,
    projectId: pid,
    workdir,
    previewUrl: `http://localhost:${usePort}`,
    port: usePort,
    pages: pageFiles,
    files: filesWritten,
    pidHandle: sb.pidHandle,
    startedAt: new Date().toISOString(),
    buildMs: Date.now() - t0,
    logs,
  };
}

/** 选保留页面：按脚手架类型返回固定页清单（结构与导航自洽，不做按页裁剪） */
function pickPages(prd, type) {
  // site 固定 5 页：脚手架 home/about/service/contact/activity 与导航 5 链接自洽。
  // 不按 prd.pages 裁剪——C2 site 骨架仅 4 页（P10-P13），且若裁剪掉 activity 会导致
  // 各页导航「动态」死链（S1.3-E dogfooding 暴露）；C2 骨架 ID 与脚手架页名本就两套体系。
  if (type === 'site') return ['home.html', 'about.html', 'service.html', 'contact.html', 'activity.html'];
  // content 类型三页固定（home/list/detail）——内容站结构是确定的
  if (type === 'content') return ['home.html', 'list.html', 'detail.html'];
  // form 类型三页固定（home/form/thanks）—— 表单收集站结构是确定的
  if (type === 'form') return ['home.html', 'form.html', 'thanks.html'];
  // booking 类型三页固定（home/form/thanks）—— 预约站结构是确定的（form 页含服务/日期/时段选择）
  if (type === 'booking') return ['home.html', 'form.html', 'thanks.html'];
  // 其余类型（portal/tool 未接脚手架时）保底只出首页
  return ['home.html'];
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

// stopServer 仍按原名导出（build-orchestrator 依赖），内部走统一沙箱的 stopSandbox：
// 按句柄自动识别简式（pid）/ 容器（{type:'docker'}）实现
module.exports = { build, STYLE_PRESETS, COPY_TEMPLATES, stopServer: stopSandbox };
