/**
 * JAI-work V2.0 · 实例运行时路径解析
 *
 * 实例的"代码从哪来"：
 *   · 业务后端：`jai-work-v1.0/server/index.cjs`（**不复制、不搬移**——决策见设计说明 §2.3）
 *   · 前端产物：`jai-work-v1.0/app/dist`、`jai-work-v1.0/console/dist`（品牌是运行时取的，一份产物可供所有实例复用）
 *   · Web 层：本目录的 `instance-runtime/web.cjs`（随终端平台走）
 *
 * 可用环境变量覆盖（2.5 远程部署 / 自定义布局时用）：
 *   JAI_INSTANCE_SOURCE     业务代码根（含 server/ app/ console/），默认工作区内的 jai-work-v1.0
 *   JAI_INSTANCES_ROOT      实例数据根目录，默认 <term-server>/instances
 */

const fs = require('node:fs');
const path = require('node:path');

const TERM_SERVER_DIR = path.join(__dirname, '..');

/** 业务代码根目录（含 server / app / console） */
const SOURCE_DIR = process.env.JAI_INSTANCE_SOURCE
  ? path.resolve(process.env.JAI_INSTANCE_SOURCE)
  : path.resolve(TERM_SERVER_DIR, '..', '..', 'jai-work-v1.0');

/** 实例数据根目录（每套实例一个子目录） */
const INSTANCES_ROOT = process.env.JAI_INSTANCES_ROOT
  ? path.resolve(process.env.JAI_INSTANCES_ROOT)
  : path.join(TERM_SERVER_DIR, 'instances');

const SERVER_ENTRY = path.join(SOURCE_DIR, 'server', 'index.cjs');
const WEB_ENTRY = path.join(TERM_SERVER_DIR, 'instance-runtime', 'web.cjs');
const APP_DIST = path.join(SOURCE_DIR, 'app', 'dist');
const CONSOLE_DIST = path.join(SOURCE_DIR, 'console', 'dist');
const NODE_BIN = process.execPath; // 复用当前 node（禁裸 spawn('node')）

/** 实例目录布局 */
function pathsOf(instanceId) {
  const dir = path.join(INSTANCES_ROOT, instanceId);
  return {
    dir,
    dataDir: path.join(dir, 'data'),
    logsDir: path.join(dir, 'logs'),
    configFile: path.join(dir, 'instance.json'),
    pidsFile: path.join(dir, 'pids.json'),
    composeFile: path.join(dir, 'docker-compose.yml'),
  };
}

/** 自检：业务代码与前端产物是否就位（创建实例前调用，缺什么报什么） */
function selfCheck() {
  const items = [
    { key: 'server', label: '业务后端入口', file: SERVER_ENTRY, hint: '期望 jai-work-v1.0/server/index.cjs' },
    { key: 'web', label: '实例 Web 运行时', file: WEB_ENTRY, hint: '终端平台自带，缺失说明安装不完整' },
    { key: 'appDist', label: '用户端构建产物', file: path.join(APP_DIST, 'index.html'), hint: '在 jai-work-v1.0/app 下执行 npm run build' },
    { key: 'consoleDist', label: '中台构建产物', file: path.join(CONSOLE_DIST, 'index.html'), hint: '在 jai-work-v1.0/console 下执行 npm run build' },
  ];
  const missing = items.filter((it) => !fs.existsSync(it.file));
  return { ok: missing.length === 0, missing, items };
}

module.exports = {
  SOURCE_DIR, INSTANCES_ROOT, SERVER_ENTRY, WEB_ENTRY, APP_DIST, CONSOLE_DIST, NODE_BIN, TERM_SERVER_DIR,
  pathsOf, selfCheck,
};
