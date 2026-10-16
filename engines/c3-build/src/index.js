/**
 * pickai.work · C3 开发编排引擎 v0.1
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

// （原 build() 的 JSDoc 随函数一并移除）
/**
 * 2026-10-02：脚手架构建路径**已移除**。
 *
 * 原 build()：按模式选 scaffolds/<type>/ → 拷贝成站点 → 注入文案与配色。
 * 现状：产物只走 LLM 生成（engines/c5-generate）；代码规范与结构参考由
 *       Skill（领域知识包）+ 知识库（参考资料）提供，不再受预设模板约束。
 *       scaffolds/ 目录已同步删除，COPY_TEMPLATES 一并移除。
 */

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
module.exports = { STYLE_PRESETS, stopServer: stopSandbox };
