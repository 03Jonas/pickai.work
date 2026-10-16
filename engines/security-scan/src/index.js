/**
 * pickai.work · C10 产物基础安全扫描（零依赖，CommonJS）
 *
 * 定位：交付前的「最低安全线」静态检查。产物是 LLM 写出来的代码，可能夹带
 * 危险写法（动态执行、数据外发、硬编码密钥），这里在 TESTING 阶段扫一遍。
 *
 * 分级：
 *   error —— 高危，**阻断交付**（会触发自修复循环，让 LLM 改掉）
 *   warn  —— 提示，记录进报告但不阻断（避免误报卡住正常产物）
 *
 * 边界（刻意不做）：
 *   - 不做完整 SAST / 不做数据流污点分析（那是专业工具的事）；
 *   - 不判断业务正确性；
 *   - 只做「模式匹配 + 人工可读定位」，宁可少报也不误杀正常产物。
 */

/** 规则表：exts 限定适用文件类型；level 决定是否阻断 */
const RULES = [
  {
    id: 'inline-eval',
    level: 'error',
    exts: ['.html', '.js'],
    re: /\b(?:eval\s*\(|new\s+Function\s*\()/g,
    detail: '使用了 eval / new Function（动态执行代码，XSS 高危）',
  },
  {
    id: 'javascript-url',
    level: 'error',
    exts: ['.html'],
    re: /(?:href|src|action)\s*=\s*["']\s*javascript:/gi,
    detail: 'javascript: 伪协议（点击即执行脚本）',
  },
  {
    id: 'external-form',
    level: 'error',
    exts: ['.html'],
    re: /<form[^>]+action\s*=\s*["']https?:\/\//gi,
    detail: '表单提交到外部地址（用户数据外泄风险）',
  },
  {
    id: 'hardcoded-secret',
    level: 'error',
    exts: ['.html', '.js', '.json'],
    // 注意：\b 只作用于 sk-/AKIA 前缀；私钥块的 "-----" 前不存在词边界，不能加 \b
    re: /\b(?:sk-[A-Za-z0-9_-]{16,}|AKIA[0-9A-Z]{16})|-----BEGIN [A-Z ]*PRIVATE KEY-----/g,
    detail: '疑似硬编码密钥 / 私钥（不得写进交付产物）',
  },
  {
    id: 'node-child-process',
    level: 'error',
    exts: ['.js'],
    re: /require\s*\(\s*['"](?:node:)?child_process['"]\s*\)|from\s+['"](?:node:)?child_process['"]/g,
    detail: '引用了 child_process（可执行系统命令，产物中禁止）',
  },
  {
    id: 'document-write',
    level: 'warn',
    exts: ['.html', '.js'],
    re: /\bdocument\.write\s*\(/g,
    detail: 'document.write（易被拼接注入，建议改用 DOM API）',
  },
  {
    id: 'innerhtml-concat',
    level: 'warn',
    exts: ['.js'],
    re: /\.innerHTML\s*=\s*[^;\n]*\+/g,
    detail: 'innerHTML 拼接赋值（若拼接了用户输入则存在 XSS）',
  },
  {
    id: 'external-script',
    level: 'warn',
    exts: ['.html'],
    re: /<script[^>]+src\s*=\s*["']https?:\/\//gi,
    detail: '引用了外部脚本（供应链风险；私有化内网部署下会加载失败）',
  },
];

/** 每个文件每种规则最多记录几条（防止一个文件刷屏） */
const PER_RULE_LIMIT = 3;

function extOf(p) {
  const m = String(p || '').match(/\.[a-z0-9]+$/i);
  return m ? m[0].toLowerCase() : '';
}

/**
 * 扫描产物文件树。
 * @param {Array<{path:string, content:string}>} files
 * @param {{maxFindings?:number}} [opts]
 * @returns {{ok:boolean, errors:Array, warnings:Array, scanned:number}}
 */
function scanFiles(files, { maxFindings = 50 } = {}) {
  const errors = [];
  const warnings = [];
  let scanned = 0;

  for (const f of files || []) {
    const p = String((f && f.path) || '');
    const content = String((f && f.content) || '');
    if (!content) continue;
    scanned += 1;
    const ext = extOf(p);

    for (const rule of RULES) {
      if (!rule.exts.includes(ext)) continue;
      const re = new RegExp(rule.re.source, 'g');
      let m;
      let hits = 0;
      while ((m = re.exec(content)) !== null) {
        if (++hits > PER_RULE_LIMIT) break;
        if (m[0] === '') { re.lastIndex += 1; continue; } // 防零宽匹配死循环
        const line = content.slice(0, m.index).split('\n').length;
        const item = {
          rule: rule.id,
          level: rule.level,
          path: p,
          line,
          detail: rule.detail,
          sample: m[0].slice(0, 60),
        };
        if (rule.level === 'error') errors.push(item);
        else warnings.push(item);
        if (errors.length + warnings.length >= maxFindings) break;
      }
      if (errors.length + warnings.length >= maxFindings) break;
    }
    if (errors.length + warnings.length >= maxFindings) break;
  }

  return { ok: errors.length === 0, errors, warnings, scanned };
}

/** 把扫描结果压成一行可读文案（供测试报告 detail 用） */
function describe(result) {
  const { errors, warnings, scanned } = result || {};
  if (!scanned) return '未扫描到可检查的内容';
  if (errors && errors.length) {
    const top = errors.slice(0, 3).map((e) => `${e.path}:${e.line} ${e.detail}`).join('；');
    const more = errors.length > 3 ? `（共 ${errors.length} 处）` : '';
    return `发现 ${errors.length} 处高危：${top}${more}`;
  }
  if (warnings && warnings.length) {
    return `未发现高危问题（${warnings.length} 处提示级，不阻断）`;
  }
  return '未发现安全问题';
}

module.exports = { scanFiles, describe, RULES };
