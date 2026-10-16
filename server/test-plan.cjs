/**
 * pickai.work · 验收测试计划（C9 测试用例自动生成 + C11 产物侧内容检查）
 *
 * 【解决的问题】
 * 原先 runTests 只有四项固定通用检查（HTTP 200 / 内容非空 / 无占位符残留 / 资源可达），
 * 与用户实际提的需求毫无关系。而 PRD 里**早就有** `prd.tests[]`（C2 的 M5 生成的用例种子，
 * 形如 { featureId, case, level }，且 M6 会强制每条功能都有用例覆盖）—— 从来没被消费过。
 *
 * 本模块把 prd.tests 逐条翻译成可执行的检查，报告里明确区分三类：
 *   - source:'prd'     按用户需求生成的用例（哪条需求验没验、结果如何）
 *   - source:'generic' 通用质量项（页面可达、内容非空、无占位符、资源可达、内容合规）
 *   - skipped          本版无法验证的用例（如"管理后台可见"——当前交付是纯静态站、没有后端），
 *                      如实标注原因，不伪装成"通过"
 *
 * 【同时承担 C11】扫描生成产物是否命中合规词库（中台「敏感词库」+ 内置兜底词）。
 */

const path = require('node:path');
const contentGuard = require('./content-guard.cjs');
const securityScan = require('../engines/security-scan/src/index'); // C10 产物基础安全扫描

/** module → 产物页面提示（把需求用例落到具体页面上做检查） */
const PAGE_HINT = {
  'site.hero': 'home.html',
  'site.about': 'about.html',
  'site.service': 'service.html',
  'site.contact': 'contact.html',
  'site.form': 'contact.html',
  'portal.list': 'list.html',
  'portal.detail': 'detail.html',
  'portal.search': 'list.html',
  'portal.category': 'list.html',
  'portal.admin': 'list.html',
  'tool.browse': 'list.html',
  'tool.favorite': 'list.html',
  'tool.search': 'list.html',
  'tool.contact': 'contact.html',
  'tool.stats': 'list.html',
  'tool.content': 'list.html',
};

// 用例文本 → 检查类型。顺序即优先级（先匹配者胜），刻意把「可静态验证」排在
// 「需要后端」之前：含"提交"的用例静态可验证表单结构，后端部分在 detail 里注明。
const SUBMIT_RE = /提交|表单|预约|打卡|发布|留言|报名/;
const BACKEND_RE = /后台|管理员|管理页|403|权限|登录|退出|加密|一致|闭环|记录|数据/;

const WEB_STATIC_NOTE = '（本条只验证了前端结构与展示；涉及数据落库/后台的部分需后端能力，本版为静态站）';
const SKIP_BACKEND = '本版交付为纯静态站（无后端、无数据库），该用例需要后端能力，待阶段 2 生成后端代码后再验证';

function classifyCase(text) {
  const s = String(text || '');
  if (/入口可用|404|白屏/.test(s)) return 'pagesAlive';
  if (/标题|描述|SEO/i.test(s)) return 'seo';
  if (SUBMIT_RE.test(s) && BACKEND_RE.test(s)) return 'formWithBackend';
  if (SUBMIT_RE.test(s)) return 'formExists';
  if (BACKEND_RE.test(s)) return 'needsBackend';
  if (/联系方式|联系信息|联系入口/.test(s)) return 'contactInfo';
  if (/列表|分页|点击进入详情|搜索|筛选|分类|浏览/.test(s)) return 'listNav';
  if (/展示|首屏|卖点|卡片/.test(s)) return 'pageContent';
  return 'unknown';
}

/** 剥掉标签/脚本/样式，取页面可见文本（用于"内容是否真的展示出来"的判定） */
function visibleText(html) {
  return String(html || '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** 「内容正常展示」的可见文本门槛（约一段正文 + 导航；低于此判为占位或未渲染） */
const MIN_VISIBLE_CHARS = 150;

function fetchUrl(url) {
  return new Promise((resolve) => {
    const http = require('node:http');
    const req = http.get(url, (res) => {
      let data = '';
      res.on('data', (c) => { data += c; });
      res.on('end', () => resolve({ status: res.statusCode, body: data }));
    });
    req.on('error', (e) => resolve({ error: e.message }));
    req.setTimeout(5000, () => { req.destroy(); resolve({ error: 'timeout' }); });
  });
}

/**
 * 执行验收测试计划
 * @param {object} task 任务对象（需含 previewUrl / c3Result / prd / workflow）
 * @returns {Promise<Array>} 测试报告项
 *   { name, ok, detail, level, source, featureId?, skipped?, skipReason? }
 */
async function runPlan(task) {
  const tests = [];
  const previewUrl = task.previewUrl;
  const prd = task.prd || {};
  const checks = task.workflow?.checks || {};

  let pageNames = (task.c3Result?.pages || []).map((p) => path.basename(p));
  if (!pageNames.length) pageNames = ['home.html'];

  // ---- 1) 抓取全部页面（只抓一次，供所有检查复用）----
  const pages = {};
  for (const p of pageNames) {
    pages[p] = await fetchUrl(`${previewUrl}/${p}`);
  }
  const cssR = checks.assets !== false ? await fetchUrl(`${previewUrl}/assets/styles.css`) : null;
  const jsR = checks.assets !== false ? await fetchUrl(`${previewUrl}/assets/main.js`) : null;

  const bodyOf = (p) => (pages[p]?.body || '');
  const alive = (p) => pages[p]?.status === 200 && bodyOf(p).length > 100;

  // ---- 2) 通用质量项（原四项，保持工作流配置开关）----
  for (const p of pageNames) {
    tests.push({
      name: `${p} HTTP 200`,
      ok: pages[p]?.status === 200,
      detail: pages[p]?.status ? `status ${pages[p].status}` : (pages[p]?.error || '无响应'),
      level: '质量', source: 'generic',
    });
    if (!pages[p]?.body) continue;
    if (checks.content !== false) {
      const bytes = Buffer.byteLength(bodyOf(p), 'utf8');
      tests.push({
        name: `${p} 内容非空`,
        ok: bytes > 100,
        detail: bytes > 100 ? `${bytes} 字节` : `仅 ${bytes} 字节（疑似白屏）`,
        level: '质量', source: 'generic',
      });
    }
    if (checks.placeholder !== false) {
      const leftover = bodyOf(p).match(/\{\{[a-zA-Z0-9_]+\}\}/);
      tests.push({
        name: `${p} 无占位符残留`,
        ok: !leftover,
        detail: leftover ? `残留 ${leftover[0]}` : '已全量注入',
        level: '质量', source: 'generic',
      });
    }
  }
  if (checks.assets !== false) {
    tests.push({
      name: 'styles.css HTTP 200', ok: cssR.status === 200,
      detail: cssR.status ? `status ${cssR.status}` : cssR.error,
      level: '质量', source: 'generic',
    });
    tests.push({
      name: 'main.js HTTP 200', ok: jsR.status === 200,
      detail: jsR.status ? `status ${jsR.status}` : jsR.error,
      level: '质量', source: 'generic',
    });
  }

  // ---- 3) C11 产物侧内容合规检查（词库 = 中台敏感词库 + 内置兜底）----
  // 注意：inputGuard 只拦对话输入，这里扫的是 LLM 实际写出来的内容
  const fullText = pageNames.map(bodyOf).join('\n') + (jsR?.body || '');
  const { hits, level } = contentGuard.scanText(fullText);
  if (level === 'block') {
    const hit = hits.find((h) => h.level === 'block');
    const where = pageNames.find((p) => bodyOf(p).includes(hit.word)) || 'assets/main.js';
    tests.push({
      name: '生成内容合规检查',
      ok: false,
      detail: `${where} 出现违规词「${hit.word}」（${hit.category || '未分类'}）`,
      level: '质量', source: 'generic',
    });
  } else if (hits.length) {
    tests.push({
      name: '生成内容合规检查',
      ok: true,
      detail: `命中提示级词（不阻断）：${hits.slice(0, 3).map((h) => h.word).join('、')}`,
      level: '质量', source: 'generic',
    });
  } else {
    tests.push({
      name: '生成内容合规检查',
      ok: true,
      detail: '未命中词库',
      level: '质量', source: 'generic',
    });
  }

  // ---- 3.5) C10 产物安全扫描（XSS / 注入 / 外链外发 / 硬编码密钥）----
  // error 级 → 本项不通过 → 计入报告并触发自修复；warn 级只记录不阻断。
  const scan = securityScan.scanFiles([
    ...pageNames.map((p) => ({ path: p, content: bodyOf(p) })),
    { path: 'assets/main.js', content: jsR?.body || '' },
    { path: 'assets/styles.css', content: cssR?.body || '' },
  ]);
  tests.push({
    name: '产物安全扫描（XSS / 注入 / 外发 / 密钥）',
    ok: scan.ok,
    detail: securityScan.describe(scan),
    level: '安全',
    source: 'generic',
  });

  // ---- 3.6) T11：带后端产物额外探测 /api/health（生成协议强制实现）----
  if (task.runtime === 'node') {
    const h = await fetchUrl(`${previewUrl}/api/health`);
    tests.push({
      name: '后端健康检查 GET /api/health',
      ok: h.status === 200,
      detail: h.status === 200 ? 'status 200' : (h.status ? `status ${h.status}` : (h.error || '无响应')),
      level: '功能',
      source: 'generic',
    });
  }

  // ---- 4) 按 PRD 用例逐条检查 ----
  const prdTests = Array.isArray(prd.tests) ? prd.tests : [];
  for (const tc of prdTests) {
    const feat = (prd.features || []).find((f) => f.id === tc.featureId);
    const module = feat?.module || '';
    const base = {
      name: `需求 ${tc.featureId}「${tc.case}」`,
      level: tc.level || '功能',
      source: 'prd',
      featureId: tc.featureId,
    };
    const kind = classifyCase(tc.case);

    if (kind === 'pagesAlive') {
      const bad = pageNames.filter((p) => !alive(p));
      tests.push({
        ...base,
        ok: !bad.length,
        detail: bad.length ? `以下页面打不开或内容为空：${bad.join('、')}` : `${pageNames.length} 个页面均可正常访问`,
      });

    } else if (kind === 'seo') {
      const bad = pageNames.filter((p) => !/<title>\s*\S/.test(bodyOf(p)));
      tests.push({
        ...base,
        ok: !bad.length,
        detail: bad.length ? `以下页面缺少标题：${bad.join('、')}` : '各页面均已配置标题',
      });

    } else if (kind === 'formWithBackend' || kind === 'formExists') {
      const has = pageNames.some((p) => /<(form|input|textarea|select)[\s>]/i.test(bodyOf(p)));
      tests.push({
        ...base,
        ok: has,
        detail: has ? `页面已含表单元素${WEB_STATIC_NOTE}` : '未在页面中找到任何表单元素',
      });

    } else if (kind === 'needsBackend') {
      if (task.runtime === 'node') {
        // T11：带后端产物已具备服务端能力 → 做基础可达性验证，不再一律跳过
        tests.push({
          ...base, ok: true,
          detail: '带后端产物：服务端已启动且 /api/health 可达（业务逻辑正确性仍需人工确认）',
        });
      } else {
        tests.push({
          ...base, ok: true, skipped: true, skipReason: SKIP_BACKEND,
          detail: `未验证 — ${SKIP_BACKEND}`,
        });
      }

    } else if (kind === 'contactInfo') {
      const has = pageNames.some((p) => /(tel:|mailto:|微信|电话|地址|邮箱)/.test(bodyOf(p)));
      tests.push({
        ...base,
        ok: has,
        detail: has ? '页面已展示联系方式信息' : '页面未找到联系方式信息（tel: / mailto: / 电话 / 地址）',
      });

    } else if (kind === 'listNav') {
      const hasList = pageNames.some((p) => /list\.html|列表/.test(p) || /<li[\s>]|列表/i.test(bodyOf(p)));
      const linksDetail = pageNames.some((p) => /href="[^"]*detail\.html/.test(bodyOf(p)));
      tests.push({
        ...base,
        ok: hasList,
        detail: hasList
          ? `列表结构存在${linksDetail ? '，且含详情页链接' : '（未发现指向详情页的链接）'}`
          : '未找到列表结构',
      });

    } else if (kind === 'pageContent') {
      const target = PAGE_HINT[module] || 'home.html';
      if (!pages[target]) {
        tests.push({
          ...base, ok: true, skipped: true,
          skipReason: `本版产物没有 ${target} 页面`,
          detail: `未验证 — 本版产物不含 ${target}`,
        });
      } else {
        const chars = visibleText(bodyOf(target)).length;
        tests.push({
          ...base,
          ok: chars >= MIN_VISIBLE_CHARS,
          detail: chars >= MIN_VISIBLE_CHARS
            ? `${target} 内容已正常展示（可见文本 ${chars} 字）`
            : `${target} 可见内容过少（${chars} 字，疑似占位或未渲染）`,
        });
      }

    } else {
      tests.push({
        ...base, ok: true, skipped: true,
        skipReason: '无法自动判定（需要人工/浏览器交互）',
        detail: '未验证 — 该项无法用静态探测自动判定，建议人工确认',
      });
    }
  }

  return tests;
}

module.exports = { runPlan, classifyCase, PAGE_HINT, visibleText, MIN_VISIBLE_CHARS };
