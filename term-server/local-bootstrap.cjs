/**
 * 本地联调引导（仅开发用，不进生产路径）
 *
 * 工作流市场的「货架」在终端，而实例（server）要能拉货架，必须先**接入终端**：
 *   · 终端 instances 表中存在一条本实例记录（含 channel_key_enc）
 *   · server 持有对应三变量 JAI_TERMINAL_URL / JAI_INSTANCE_ID / JAI_CHANNEL_KEY
 *
 * 生产环境这三个变量由终端在**部署容器时注入**（secret-box.cjs），本地直接 `node server/index.cjs`
 * 起的服务拿不到 → 市场入口被 `termReady` 隐藏。本脚本在本地 term.db 里注入一个固定的
 * `local-dev` 实例 + 一把通道密钥，并把凭证写到 `term-server/data/.local-agent.env`
 * （该目录已被 .gitignore 忽略，明文 key 不会入库）。`start-all.cjs` 在 term 组启动时自动调用，
 * 把凭证注入本地 server，使全家桶起完后「工作流市场」直接可见可用。
 *
 * 幂等：local-dev 实例已存在则复用其既有 channel_key（不会另生成一把导致 server 持旧 key 失配）；
 * demo 工作流已上架则跳过。
 */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const db = require('./db.cjs');
const box = require('./secret-box.cjs');

const INSTANCE_ID = 'local-dev';
const DATA_DIR = process.env.JAI_DATA_DIR
  ? path.resolve(process.env.JAI_DATA_DIR)
  : path.join(__dirname, 'data');
const ENV_PATH = path.join(DATA_DIR, '.local-agent.env');
const TERMINAL_URL = String(process.env.JAI_TERMINAL_URL || 'http://localhost:3200').trim().replace(/\/+$/, '');

function ensureInstance() {
  const existing = db.findInstance(INSTANCE_ID);
  if (existing && existing.channel_key_enc) return existing; // 复用既有密钥，保证与已写 env 一致
  const key = crypto.randomBytes(32).toString('hex');
  db.saveInstance({
    id: INSTANCE_ID,
    name: '本地开发实例',
    status: 'running',
    grace_days: 7,
    created_at: new Date().toISOString(),
    slug: INSTANCE_ID,
    channel_key_enc: box.encrypt(key), // M3：Agent 通道密钥（HMAC 心跳认证）
  });
  return db.findInstance(INSTANCE_ID);
}

function ensureDemoWorkflow() {
  const id = 'wf-demo-market';
  const cur = db.findContentWorkflow(id);
  if (cur) {
    if (!cur.marketVisible) db.setContentWorkflowMarketVisible(id, true); // 确保已上架
    return;
  }
  // data 只需能被 JSON.parse（市场列表只取 id/name/desc/flow，不渲染内容）
  db.saveContentWorkflow({
    id,
    name: '示例：客户 Onboarding 自动提醒',
    mode: 'demo',
    data: {
      meta: { desc: '从市场下载即可运行的示例工作流，演示「浏览 → 下载 → 本地可改」全链路。' },
      nodes: [{ id: 'n1', type: 'start', label: '开始' }],
    },
    marketVisible: true,
  });
}

function writeEnv(plainKey) {
  const content = [
    '# 本地联调自动生成（term-server/local-bootstrap.cjs）—— 已被 .gitignore 忽略，请勿入库',
    `JAI_TERMINAL_URL=${TERMINAL_URL}`,
    `JAI_INSTANCE_ID=${INSTANCE_ID}`,
    `JAI_CHANNEL_KEY=${plainKey}`,
    '',
  ].join('\n');
  fs.mkdirSync(path.dirname(ENV_PATH), { recursive: true });
  fs.writeFileSync(ENV_PATH, content, { mode: 0o600 });
}

function main() {
  const inst = ensureInstance();
  ensureDemoWorkflow();
  const plainKey = box.decrypt(inst.channel_key_enc);
  if (!plainKey) throw new Error('无法解密本地实例通道密钥（.secret 不一致？）');
  writeEnv(plainKey);
  const rel = path.relative(__dirname, ENV_PATH);
  console.log(`[local-bootstrap] 本地实例 ${INSTANCE_ID} 就绪，凭证已写入 ${rel}`);
  console.log('[local-bootstrap] 市场 demo 工作流已上架（market_visible=1）');
}

main();
