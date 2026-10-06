/**
 * T27.4/T27.6/T27.7 后端部分
 * 1) /api/session：把 flow + disabledNodes 快照进会话；flow=result 时**不做问答**、建会话即收敛
 * 2) 新增 POST /api/qa：问答型（flow=answer）直接提问 → 依据挂载知识库作答（不走构建链路）
 * 3) 转人工（T27.8）复用既有 POST /api/tickets，后端无需改动
 */
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..', '..', '..', 'jai-work-v1.0');
const R = (r) => path.join(root, r);
function must(c, m) { if (!c) { console.error('✗ ' + m); process.exit(1); } }

const p = R('server/index.cjs');
let s = fs.readFileSync(p, 'utf8');

/* A1) 引入 buildAnswerJson */
const a1 = "const { createSession, handleAnswer, nextStep, undo } = require('./c1-mock.cjs');";
must(s.includes(a1), 'c1-mock require 锚点缺失');
s = s.replace(a1, "const { createSession, handleAnswer, nextStep, undo, buildAnswerJson } = require('./c1-mock.cjs');");

/* A2) 形态快照进会话 */
const a2 = '        meta.chatKnowledge = Array.isArray(wfCfg?.nodeKnowledge?.chat) ? wfCfg.nodeKnowledge.chat : [];\n      }';
must(s.includes(a2), 'chatKnowledge 锚点缺失');
s = s.replace(a2, [
  '        meta.chatKnowledge = Array.isArray(wfCfg?.nodeKnowledge?.chat) ? wfCfg.nodeKnowledge.chat : [];',
  '        // v4 工作形态（T27）：形态与节点开关**快照进会话**——之后中台改配置不影响已建会话的走向',
  '        meta.flow = build.flowOf(wfKey);',
  '        meta.disabledNodes = Array.isArray(wfCfg?.disabledNodes) ? wfCfg.disabledNodes : [];',
  '      }',
].join('\n'));

/* A3) flow=result 直通收敛（不做需求问答） */
const a3 = [
  '      const session = createSession(meta);',
  '      sessions.set(session.id, session);',
  '      db.saveSession(session);',
  "      const first = await nextStep(session, [], callerFor(session.meta, 'chat'));",
  '      return sendJson(res, { sessionId: session.id, ...first });',
].join('\n');
must(s.includes(a3), 'session 创建锚点缺失');

const A3_NEW = [
  '      const session = createSession(meta);',
  '      sessions.set(session.id, session);',
  '      db.saveSession(session);',
  '      // 单次任务型（flow=result，T27.4）：**不做需求问答** —— 把用户提供的说明 / 上传素材直接当作需求，',
  '      // 建会话即收敛（done=true、answerJson 就绪），用户端随后依次走「生成需求书 → 确认 → 开工」。',
  '      // 注：F2 是 C2 白名单里的「核心功能」槽位，把用户输入并入它可确保内容真的进 PRD（不进则需求为空）。',
  "      if (meta.flow === 'result') {",
  '        const parts = [];',
  '        if (meta.description) parts.push(String(meta.description).trim());',
  '        if (meta.doc_text) parts.push(`【素材内容】\\n${String(meta.doc_text).slice(0, 4000)}`);',
  '        session.answers.func.F2 = {',
  "          label: 'custom',",
  "          raw: parts.join('\\n\\n').slice(0, 5000)",
  '            || `按「${meta.type_name || meta.type}」工作流的既定规范，处理用户提交的内容。`,',
  '        };',
  '        session.done = true;',
  '        session.answerJson = buildAnswerJson(session);',
  '        db.saveSession(session);',
  "        return sendJson(res, { sessionId: session.id, kind: 'done', direct: true, answerJson: session.answerJson, progress: { total: 0, done: 0 } });",
  '      }',
  "      const first = await nextStep(session, [], callerFor(session.meta, 'chat'));",
  '      return sendJson(res, { sessionId: session.id, ...first });',
].join('\n');
s = s.replace(a3, A3_NEW);

/* A4) 新增 POST /api/qa（问答型） */
const a4 = '    // POST /api/chat\n';
must(s.includes(a4), '/api/chat 锚点缺失');
const QA_ROUTE = [
  '    // POST /api/qa 问答型（flow=answer，T27.6/T27.7）：用户提问 → 依据该工作流挂载的知识库作答',
  '    // 与「需求对话」的区别：那是立项阶段的澄清（AI 问 / 用户答，一次性）；这里是使用阶段的问答（用户问 / AI 答，持续）。',
  '    // 不走构建链路、不建项目：每次提问就是一次 LLM 调用（generate 节点的提示词 + 知识库作为系统提示）。',
  "    if (p === '/qa' && req.method === 'POST') {",
  "      const a = guard(req, res, 'auth');",
  '      if (!a.ok) return;',
  '      const mode = String(body.mode || \'\').trim();',
  "      if (!mode || !build.allModes().some((x) => x.mode === mode)) return sendJson(res, { error: '未知工作流' }, 400);",
  "      if (build.flowOf(mode) !== 'answer') return sendJson(res, { error: '该工作流不是问答型' }, 400);",
  '      const q = String(body.question || \'\').trim().slice(0, 2000);',
  "      if (!q) return sendJson(res, { error: '请输入问题' }, 400);",
  "      const caller = callerFor({ type: mode }, 'generate');",
  "      if (!caller) return sendJson(res, { error: '还没有可用的模型 Key —— 请先在「我的账号」里配置你自己的 API Key' }, 503);",
  '      const hist = (Array.isArray(body.history) ? body.history : []).slice(-8)',
  '        .map((m) => `${m && m.role === \'user\' ? \'用户\' : \'助手\'}：${String((m && m.content) || \'\').slice(0, 600)}`)',
  "        .filter(Boolean).join('\\n');",
  '      const prompt = [',
  '        hist ? `以下是本次对话的上下文（仅供你参考，不必复述）：\\n${hist}\\n` : \'\',',
  '        `用户提问：${q}`,',
  '        \'\',',
  '        \'要求：只依据上面的参考资料回答，不要编造；资料里没有的内容，直接说明暂时无法确认，并提示用户可以点「转人工」联系客服。\'',
  '          + \'回答用中文、口语、简洁，像客服说话。\',',
  "      ].filter(Boolean).join('\\n');",
  '      try {',
  '        const ans = await caller(prompt, { maxTokens: 1024, temperature: 0.3, timeout: 90000 });',
  '        return sendJson(res, { ok: true, answer: String(ans || \'\').trim() });',
  '      } catch (e) {',
  '        return sendJson(res, { ok: false, error: `回答失败：${e.message}` }, 502);',
  '      }',
  '    }',
  '',
  '    // POST /api/chat',
  '',
].join('\n');
s = s.replace("    // POST /api/chat\n", QA_ROUTE);

fs.writeFileSync(p, s);
console.log('✓ index.cjs：形态快照 + flow=result 直通收敛 + POST /api/qa');
