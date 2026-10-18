/**
 * pickai.work V2.0 · 终端管理平台 · 实例 Agent 接入层（M3 · 配置下发）
 *
 * 实例侧 `server/agent.cjs` **出站**访问本模块（设计说明 §6.2：无需实例开入站端口、不穿 NAT）。
 * 三个接口（**免登录**，用通道密钥自认证）：
 *   POST /api/agent/register      首次注册：instanceId + 通道密钥明文 → 身份确认
 *   POST /api/agent/heartbeat     心跳：上报实际态 → 响应携带 pendingConfig（期望态有差异时）
 *   POST /api/agent/apply-result  回执：期望态应用结果（成功 → 标记已应用版本 / 清掉待下发）
 *
 * 认证口径（M3-02）：
 *   · 通道密钥：每实例一把（32 字节 hex），终端只存 **AES-256-GCM 密文**（secret-box.cjs）；
 *   · 请求签名：HMAC-SHA256(key=通道密钥, msg = `instanceId\ntimestamp\nnonce\nsha256(rawBody)`)，base64url；
 *   · 防重放：时间戳偏差 ≤ 5 分钟 + nonce 单次有效（内存 TTL 10 分钟）。
 *   · 密钥泄露只影响单实例（每实例独立密钥）。
 *
 * ⚠️ 签名对象是**原始请求体**——两端必须逐字节一致（先用 readRaw，再 parseJson）。
 */

const crypto = require('node:crypto');
const db = require('./db.cjs');
const box = require('./secret-box.cjs');
const cfg = require('./config.cjs');
const logger = require('./logger.cjs');
// M4：授权文件随心跳下发（latestIssue）；通知在心跳后异步触发（不阻塞响应）
const licenseApi = require('./license-api.cjs');
const licenseKeys = require('./license-keys.cjs');
const notify = require('./notify.cjs');
const mail = require('./mail.cjs');
const bootstrapMod = require('./bootstrap.cjs');   // V2.1 · 引导令牌（远程部署换身份）
const content = require('./content.cjs');          // V2.2 · 内容库（工作流 / Skill / 知识库）
// V2.2 · 品牌图随配置下发：邮件 Banner/Logo 与品牌图同源（都存在终端 uploads），
// 需在每次心跳/注册时确保实例本地有文件（幂等）。term-api 不反向依赖本模块，无循环。
const brandAssets = require('./brand-assets.cjs');
const termApi = require('./term-api.cjs');

const TS_SKEW_MS = 5 * 60 * 1000;
const NONCE_TTL_MS = 10 * 60 * 1000;
const seenNonces = new Map(); // `${instanceId}|${nonce}` → 首次见到的时间戳

/** 实例通道密钥明文（解密失败 = 密钥文件变了 / 密文损坏 → 返回 null） */
function channelKeyOf(inst) {
  if (!inst || !inst.channel_key_enc) return null;
  return box.decrypt(inst.channel_key_enc);
}

/** 恒定时间字符串比较（长度不同直接 false，避免 timingSafeEqual 抛错） */
function safeEqual(a, b) {
  const x = Buffer.from(String(a == null ? '' : a));
  const y = Buffer.from(String(b == null ? '' : b));
  if (x.length !== y.length || x.length === 0) return false;
  try { return crypto.timingSafeEqual(x, y); } catch { return false; }
}

function bodyHash(raw) {
  return crypto.createHash('sha256').update(String(raw || ''), 'utf8').digest('hex');
}
/** 待签名串（两端唯一约定；改动即双方必须同步升级） */
function signBase(instanceId, ts, nonce, raw) {
  return [String(instanceId), String(ts), String(nonce), bodyHash(raw)].join('\n');
}
function sign(key, base) {
  return crypto.createHmac('sha256', String(key)).update(base).digest('base64url');
}

/** nonce 表惰性清理（超过 500 条才扫一遍，避免每次请求都遍历） */
function sweepNonces(now) {
  if (seenNonces.size < 500) return;
  for (const [k, t] of seenNonces) if (now - t > NONCE_TTL_MS) seenNonces.delete(k);
}

/**
 * 校验 Agent 请求（HMAC + 时间戳 + nonce）。
 * @returns {{ok:true, instance:object} | {ok:false, status:number, error:string}}
 */
function authAgent(req, raw) {
  const id = String(req.headers['x-instance-id'] || '').trim();
  const ts = String(req.headers['x-timestamp'] || '').trim();
  const nonce = String(req.headers['x-nonce'] || '').trim();
  const sig = String(req.headers['x-signature'] || '').trim();
  if (!id || !ts || !nonce || !sig) {
    return { ok: false, status: 401, error: '缺少签名头（X-Instance-Id / X-Timestamp / X-Nonce / X-Signature）' };
  }

  const inst = db.findInstance(id);
  if (!inst || inst.status === 'deleted') return { ok: false, status: 404, error: '实例不存在或已删除' };

  const key = channelKeyOf(inst);
  if (!key) return { ok: false, status: 403, error: '该实例未分配通道密钥（请在终端重建通道后重新部署）' };

  const t = Number(ts);
  if (!Number.isFinite(t)) return { ok: false, status: 401, error: '时间戳非法' };
  if (Math.abs(Date.now() - t) > TS_SKEW_MS) {
    return { ok: false, status: 401, error: '请求时间与终端偏差过大（请校准实例服务器时钟）' };
  }

  const now = Date.now();
  sweepNonces(now);
  const nk = `${id}|${nonce}`;
  if (seenNonces.has(nk)) return { ok: false, status: 409, error: '重复请求（nonce 已使用）' };

  if (!safeEqual(sign(key, signBase(id, ts, nonce, raw)), sig)) {
    return { ok: false, status: 401, error: '签名校验失败' };
  }

  seenNonces.set(nk, now);
  return { ok: true, instance: inst };
}

function safeParse(s) {
  try { return JSON.parse(s || '{}'); } catch { return {}; }
}

/** 期望态快照（instance_configs）：{ configVersion, payload } */
function pendingOf(inst) {
  const row = db.getInstanceConfig(inst.id);
  if (!row) return { configVersion: 0, payload: null };
  return { configVersion: Number(row.config_version) || 0, payload: safeParse(row.payload_json) };
}

/**
 * 邮件服务配置下发（2026-10-14）：随**每次心跳 / 注册响应**实时携带，而不是塞进期望配置快照。
 *
 * 为什么不走 instance_configs：那条通道由「版本号」驱动 —— 实例若在新版 agent 生效前就回执了
 * 新版本号，此后不会再收到该配置，存量实例会永远补不上。改为每次响应实时携带，实例侧用
 * `terminal:mail_seeded` 标记「**只做默认**」：首次写一次，之后由实例在中台自行管理。
 *
 * ⚠️ 只有此处带 mail_pass 明文（getConfig 已解密），它**刻意不落 instance_configs**。
 *    通道是实例的出站请求 —— 生产 HTTPS / 本机 127.0.0.1。
 */
function mailConfigOf(inst) {
  const c = mail.getConfig();
  // ✅ 2026-10-17 起：邮件 Banner / Logo 下发**相对路径**，并确保文件已同步到实例本地 ——
  //    实例侧 `mail-template.cjs` 的 inlineLocalImage() 正是匹配 `/api/uploads/<file>`
  //    并读出本地文件**内嵌成 data URI**（任何邮箱都能显示，不依赖公网地址）。
  //    ⚠️ 旧写法用 cfg.publicUrl() 转绝对地址：终端漏配 JAI_TERM_PUBLIC_URL 时是回环地址，
  //       配了也是实例取不到的跨域地址 → 邮件预览图裂（同品牌图那条链路的根因）。
  for (const k of ['mail_banner_url', 'mail_logo_url']) c[k] = brandAssets.normalizeUploadRef(c[k]);
  // 心跳是最高频的接触点 → 顺带做一次品牌 + 邮件图同步（幂等：同名同大小直接跳过），
  // 从而覆盖「实例先部署、图后到」以及错过的创建/刷新路径。失败不影响心跳。
  if (inst && inst.id) {
    try {
      termApi.syncInstanceBrandAssets(inst.id, [c.mail_banner_url, c.mail_logo_url]);
    } catch (e) {
      logger.warn('品牌/邮件图同步失败（不影响心跳响应）', { instance: inst.id, err: String((e && e.message) || e) });
    }
  }
  return c;
}

/**
 * 实例「**用户端**」的对外地址 —— 随心跳下发给实例，供中台侧栏「打开用户端」按钮跳转。
 *
 * 为什么必须由终端算准：中台前端只知道自己跑在 `<slug>.<域名>/admin/`（本机则是 4200+N），
 * **推不出用户端端口**（4101）。旧实现写死「5180→5175」端口替换，在多实例下必然失效。
 *   · 正式域名 → `https://<slug>.<域名>/`（与中台同源，nginx 按 Host 路由到 app 端口）
 *   · 本机 localhost（无 nginx）→ `http://<slug>.localhost:<app_port>/`
 *   · 未配域名 / 无 slug → null（实例侧回落到本地推导）
 */
function appUrlOf(inst) {
  // ⚠️ 统一走 `cfg.instanceUrlsOf(inst)`（按部署方式分流）。
  //    这里原来自己拼 `<slug>.<域名>` —— 对**远程部署**的实例会指向终端这台机器（域名 DNS 在终端），
  //    于是实例中台右上角「打开用户端」跳到一个打不开的地址（2026-10-17 实测踩到）。
  //    远程实例应指向目标机：`http://<目标机IP>:<app_port>/`。
  if (!inst) return null;
  const urls = cfg.instanceUrlsOf(inst);
  return urls.app_url || null;
}

/**
 * 实例当前套餐名 —— 随**每次**心跳/注册实时下发（中台右上角账号标签展示）。
 *
 * 为什么不放在期望态 payload 里：那份是**版本号驱动**的快照，老实例早已回执过当前版本，
 * 换套餐前不会重发 → 标签会一直停留在旧名。与 mailConfig / appUrl 同口径：实时携带。
 * 未挂套餐 / 套餐已删 → null（实例侧据此清空 → 标签回落到角色名）。
 */
function packageNameOf(inst) {
  const pkg = inst && inst.package_id ? db.findPackage(inst.package_id) : null;
  return pkg ? String(pkg.name || '') : null;
}

/** 待下发的管理员重置口令（有则解密返回；**清空要等 apply-result 回执**） */
function takeAdminReset(inst) {
  if (!inst || !inst.pending_admin_reset) return null;
  const pw = box.decrypt(inst.pending_admin_reset);
  return pw ? { password: pw } : null;
}

/** 授权下发包：最新未吊销的授权文件 + 当前公钥（密钥轮换时实例会据此更新） */
function licenseBundle(inst) {
  let file = null;
  let pub = null;
  try { file = licenseApi.currentFile(inst); } catch { file = null; }
  try { pub = licenseKeys.publicKeyPem(); } catch { pub = null; }
  return { license: file, licensePubKey: pub };
}

/**
 * V2.1 · 可交付发布包（code + 与之匹配的 deps）—— 安装与升级共用。
 * · code：代码包（server/engines/dist/instance-runtime）。
 * · deps：依赖包（node_modules），按 `lock_hash` 与 code 包匹配；不匹配则退化为「最新一个 deps 包」。
 *
 * @param {string} [version] 指定版本时**按版本精确取 code 包**（用于升级）；
 *                            省略时取「日期最新」的 code 包（用于全新安装 / bootstrap）。
 *
 * ⚠️ 为什么升级必须按版本取、不能取「日期最新」：
 *    今天（10-17）若重建了 2.1.0 包，它的 `created_at` 比 10-15 的 2.1.1 更新 →
 *    `latestCodeRelease()`（ORDER BY created_at DESC）会返回 2.1.0，
 *    导致 `upgradeDirective` 里 `rel.version("2.1.0") !== target("2.1.1")` → 直接 return null、
 *    升级指令永不下发（2026-10-17 实测：实例持续心跳却永远停在 2.1.0）。
 */
function releaseInfo(baseUrl, version) {
  const code = version ? db.findRelease('code', version) : db.latestCodeRelease();
  const deps = code && code.lock_hash
    ? db.findDepsReleaseByLock(code.lock_hash)
    : (db.listReleases().find((r) => r.kind === 'deps') || null);
  // ⚠️ 必须优先用调用方传入的 `baseUrl`（= `cfg.publicBaseFrom(req)`，含**请求头兜底**）。
  //    裸 `publicBaseUrl()` 在未配 `JAI_TERM_PUBLIC_URL` 时返回**回环地址** → 下发给目标机的
  //    下载地址变成 `http://127.0.0.1:3200/...`，在目标机上指向**它自己** → `curl: (7) 连接被拒`
  //    （2026-10-17 实测踩到；同类坑此前在「安装命令」上出现过一次）。
  const base = String(baseUrl || cfg.publicBaseUrl()).replace(/\/+$/, '');
  const urlOf = (row) => (row ? `${base}/api/agent/release/${encodeURIComponent(row.file_name)}` : null);
  return {
    version: code ? code.version : null,
    code: code ? { url: urlOf(code), sha256: code.sha256, size: code.size } : null,
    deps: deps ? { url: urlOf(deps), sha256: deps.sha256, size: deps.size, lockHash: deps.lock_hash } : null,
  };
}

/**
 * V2.1 · **引导令牌换身份**（远程部署第一步；`/api/agent/bootstrap`，**免登录**——令牌即凭证）。
 *
 * 返回目标机落地所需的一切：身份（instanceId + **通道密钥明文**）、授权文件 + 公钥、
 * 终端地址、发布包地址与校验值。此后目标机走 V2.0 既有的 HMAC 通道（register / heartbeat）。
 *
 * ⚠️ 通道密钥明文只在本次响应出现（通道是 HTTPS）；令牌一次性，本接口成功后即作废。
 */
function bootstrap(body = {}, meta = {}, opts = {}) {
  const token = String(body.token || '').trim();
  const r = bootstrapMod.consume(token, {
    hostname: body.hostname ? String(body.hostname) : null,
    ip: body.ip ? String(body.ip) : (meta.ip || null),
    os: body.os ? String(body.os) : null,
    arch: body.arch ? String(body.arch) : null,
    docker: body.docker ? String(body.docker) : null,
    at: new Date().toISOString(),
  });
  if (!r.ok) return { ok: false, status: r.status || 401, error: r.error };

  const inst = r.instance;
  const key = channelKeyOf(inst);
  if (!key) return { ok: false, status: 403, error: '实例缺少通道密钥（请在终端重建通道后重新生成引导令牌）' };

  const p = pendingOf(inst);
  return {
    ok: true,
    instanceId: inst.id,
    instanceName: inst.name,
    channelKey: key,                  // ⚠️ 明文（目标机据此做 HMAC）
    // 终端对外地址：目标机据此回连 → 必须目标机可达（漏配 JAI_TERM_PUBLIC_URL 时按请求头兜底）
    terminalUrl: opts.baseUrl || cfg.publicBaseUrl(),
    configVersion: p.configVersion,
    config: p.payload,
    mailConfig: mailConfigOf(inst),
    appUrl: appUrlOf(inst),
    packageName: packageNameOf(inst),
    ports: { server: inst.server_port, app: inst.app_port, console: inst.console_port },
    ...licenseBundle(inst),
    // 终端看到的**客户端公网出口 IP**：安装脚本用它拼「浏览器直接可用」的地址 ——
    // 目标机自己 `hostname -I` 拿到的一般是内网 IP（如腾讯云 10.x），外网打不开。
    hostIp: (meta && meta.ip) || null,
    release: releaseInfo(opts.baseUrl),
  };
}

/**
 * V2.1 · 升级指令（S3）：目标版本与当前版本不一致、且终端已有对应发布包 → 下发。
 *
 * 幂等口径：
 *   · 已 applied == target → 不下发（无需重复升级）；
 *   · 目标版本没有对应 code 包 → 不下发（避免把实例指向一个下不动的版本）；
 *   · **不因「有 pending 任务」而停止下发** —— 宿主 Agent 可能离线，指令必须能重发；
 *     重复执行由宿主 Agent 侧保证（已 applied 即跳过）。
 */
function upgradeDirective(inst, opts = {}) {
  const target = inst.target_version ? String(inst.target_version) : '';
  if (!target) return null;
  if (inst.applied_pkg_version && String(inst.applied_pkg_version) === target) return null;

  // ⚠️ 按目标版本精确取发布包（而非「日期最新」）—— 否则今天重建的低版本包会盖掉目标版本（见 releaseInfo 注释）。
  const rel = releaseInfo(opts.baseUrl, target);
  // ⚠️ 版本号在 releaseInfo() 的**顶层** `version`（`code` 对象里只有 url/sha256/size，
  //    这样 `"code":{"url":...}` 的前缀才能被目标机用 grep 稳定提取）。
  if (!rel.code || String(rel.version) !== target) return null;

  const jobs = db.listUpgradeJobs(inst.id, 10);
  const active = jobs.find(
    (j) => (j.status === 'pending' || j.status === 'running') && String(j.to_version) === target,
  );
  let jobId = active ? active.id : null;
  if (!active) {
    const j = db.saveUpgradeJob({
      instance_id: inst.id,
      from_version: inst.applied_pkg_version || null,
      to_version: target,
      status: 'pending',
    });
    jobId = j ? j.id : null;
  }
  return { version: target, from: inst.applied_pkg_version || null, jobId, code: rel.code, deps: rel.deps };
}

/**
 * V2.1 · **宿主 Agent 心跳**（`/api/agent/host`，HMAC 认证）—— S3 升级通道的执行侧。
 *
 * 为什么单独一条通道：容器内的实例**无法重启自己的容器 / 切宿主 symlink**，
 * 容器生命周期必须由**宿主侧**进程负责。宿主 Agent 与容器内实例**共用同一通道密钥**，
 * 靠**路径**区分角色（签名格式完全一致，两端不必各写一套）。
 *
 * 上报：当前版本 / 容器态 / 磁盘 / Docker 版本；回执：上一次升级的结果。
 * 返回：升级指令（无则 null）+ 最新授权包（宿主 Agent 不需要，但保持响应形状统一便于排障）。
 */
function hostHeartbeat(inst, body = {}, opts = {}) {
  const now = new Date().toISOString();
  const report = {
    version: body.version ? String(body.version) : null,
    containers: body.containers && typeof body.containers === 'object' ? body.containers : null,
    disk: body.disk || null,
    docker: body.docker ? String(body.docker) : null,
    hostname: body.hostname ? String(body.hostname) : null,
  };

  const patch = {
    ...inst,
    last_heartbeat_at: now,
    applied_version: report.version || inst.applied_pkg_version || null,
    host_info_json: JSON.stringify({ ...safeParse(inst.host_info_json), ...report, at: now }),
  };

  // 远程部署完成判定：**宿主 Agent 能发心跳**本身就说明 install.sh 已跑完最后一步
  // （`⑥ 宿主 Agent` 在「启动容器」之后；安装中途失败时脚本 exit，Agent 根本不会被装）。
  // ⚠️ 不做这一步，实例会**永远停在「部署中」**（2026-10-17 实测：容器与心跳都正常，界面却一直显示部署中）。
  if (String(inst.status) === 'deploying') {
    patch.status = 'running';
    patch.deployed_at = inst.deployed_at || now;
  }

  // 升级结果回执（宿主 Agent 执行完成后随心跳带回）
  const up = body.upgrade && typeof body.upgrade === 'object' ? body.upgrade : null;
  if (up && up.toVersion) {
    const jobs = db.listUpgradeJobs(inst.id, 5);
    const target = jobs.find((j) => String(j.to_version) === String(up.toVersion)
      && (j.status === 'pending' || j.status === 'running'));
    if (target) {
      db.saveUpgradeJob({
        id: target.id,
        status: String(up.status || 'done'),
        log: up.log === undefined ? undefined : String(up.log).slice(0, 4000),
      });
    }
    // 只有「成功」才推进 applied_version；失败/回滚保持原版本（回滚后 applied 仍是旧版本）
    if (String(up.status) === 'done') patch.applied_pkg_version = String(up.toVersion);
    logger.info('宿主 Agent 升级回执', { instanceId: inst.id, to: up.toVersion, status: up.status });
  }

  db.saveInstance(patch);

  return {
    ok: true,
    serverTime: now,
    upgrade: upgradeDirective(db.findInstance(inst.id) || inst, opts),
    ...licenseBundle(inst),
  };
}

// ---------------------------------------------------------------------------
// 接口实现
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// 注册接口限流（安全审计 2026-10-14 · M-3）
// 内存桶按 IP；`/api/agent/register` 免登录，若不限流可被高频打点 / 枚举实例 id。
// 阈值刻意宽松（120 次/分钟）：本机 process 驱动下多套实例**共用同一出口 IP**，收紧会误伤批量注册。
// ---------------------------------------------------------------------------
const REG_WINDOW_MS = 60 * 1000;
const REG_MAX_HITS = 120;
const regHits = new Map(); // ip -> { n, until }
let regLastSweep = 0;

function regThrottle(ip) {
  const now = Date.now();
  // 惰性清理（超过 1000 条才扫一遍），避免 Map 无限增长
  if (regHits.size > 1000 && now - regLastSweep > REG_WINDOW_MS) {
    regLastSweep = now;
    for (const [k, rec] of regHits) if (now > rec.until) regHits.delete(k);
  }
  const key = String(ip || 'unknown');
  const rec = regHits.get(key);
  if (!rec || now > rec.until) {
    regHits.set(key, { n: 1, until: now + REG_WINDOW_MS });
    return { ok: true };
  }
  rec.n += 1;
  if (rec.n > REG_MAX_HITS) return { ok: false, retryAfterMs: rec.until - now };
  return { ok: true };
}

/** 首次注册：instanceId + 通道密钥明文 → 身份确认，返回完整期望态 */
function register(body = {}, opts = {}) {
  const id = String(body.instanceId || '').trim();
  const key = String(body.channelKey || '');
  if (!id || !key) return { ok: false, status: 400, error: '缺少 instanceId 或 channelKey' };

  // 安全审计 2026-10-14 · M-3：以下三态（实例不存在 / 无通道密钥 / 密钥错）**统一返回同一条 401**
  // 且不回显区别 —— 否则未登录者可据 404/403/401 的差异**枚举终端上存在的实例 id**。
  const deny = { ok: false, status: 401, error: '实例身份校验失败' };
  const inst = db.findInstance(id);
  if (!inst || inst.status === 'deleted') {
    logger.warn('实例注册被拒', { instanceId: id, reason: 'unknown-instance' });
    return deny;
  }
  const expect = channelKeyOf(inst);
  if (!expect || !safeEqual(expect, key)) {
    logger.warn('实例注册被拒', { instanceId: id, reason: expect ? 'bad-key' : 'no-key' });
    return deny;
  }

  const now = new Date().toISOString();
  db.saveInstance({
    ...inst,
    registered_at: inst.registered_at || now,
    last_heartbeat_at: now,
    version: body.version || inst.version || null,
  });

  const p = pendingOf(inst);
  logger.info('实例首次注册成功', { instanceId: id, name: inst.name });
  return {
    ok: true,
    instanceId: id,
    instanceName: inst.name,
    // 同上：面向实例的终端地址必须可达（漏配时按请求头兜底）
    terminalUrl: opts.baseUrl || cfg.publicBaseUrl(),
    registeredAt: now,
    configVersion: p.configVersion,
    config: p.payload,
    // 邮件服务配置（SMTP + 品牌样式）：实时携带，实例侧「只做默认」写入一次
    mailConfig: mailConfigOf(inst),
    // 用户端对外地址：由终端算准（中台前端推不出实例的用户端端口）
    appUrl: appUrlOf(inst),
    // 套餐名（实时）：中台右上角账号标签展示；换套餐无需等版本号递增
    packageName: packageNameOf(inst),
    adminReset: takeAdminReset(inst),
    ...licenseBundle(inst),
  };
}

/** 心跳：上报实际态 → 落台账 / 流水 → 计算 pendingConfig */
function heartbeat(inst, body = {}) {
  const now = new Date().toISOString();
  const report = {
    version: body.version ? String(body.version) : null,
    adminEmail: body.adminEmail ? String(body.adminEmail) : null,
    menus: Array.isArray(body.menus) ? body.menus : [],
    health: body.health && typeof body.health === 'object' ? body.health : null,
    configVersion: Number(body.configVersion) || 0,
    applyResult: body.applyResult ? String(body.applyResult) : null,
  };
  const appliedVersion = report.configVersion || Number(inst.config_applied_ver) || 0;
  const p = pendingOf(inst);

  db.saveInstance({
    ...inst,
    last_heartbeat_at: now,
    registered_at: inst.registered_at || now,
    last_report_json: JSON.stringify(report),
    reported_admin_email: report.adminEmail || inst.reported_admin_email || null,
    version: report.version || inst.version || null,
  });

  db.saveHeartbeat({
    instanceId: inst.id,
    reportedAt: now,
    version: report.version,
    adminEmail: report.adminEmail,
    menusJson: JSON.stringify(report.menus),
    applyResult: report.applyResult,
    healthJson: report.health ? JSON.stringify(report.health) : null,
  });

  const pendingConfig = (p.configVersion > appliedVersion && p.payload)
    ? { configVersion: p.configVersion, payload: p.payload }
    : null;

  // M4-08：到期通知按状态迁移触发（旁路，不阻塞响应；出错只记日志）
  const fresh = db.findInstance(inst.id) || inst;
  notify.notifyInstance(fresh).catch((e) => {
    logger.warn('到期通知检查失败（不影响心跳）', { instanceId: inst.id, err: String((e && e.message) || e) });
  });

  return {
    ok: true,
    serverTime: now,
    instanceName: inst.name,
    configVersion: p.configVersion,
    appliedVersion,
    pendingConfig,
    // 邮件服务配置：实时携带（不依赖版本号），实例侧只做默认写入一次
    mailConfig: mailConfigOf(inst),
    // 用户端对外地址（随心跳刷新：slug / 端口都可能变）
    appUrl: appUrlOf(inst),
    // 套餐名（实时）：中台右上角账号标签展示；换套餐无需等版本号递增
    packageName: packageNameOf(inst),
    adminReset: takeAdminReset(inst),
    ...licenseBundle(inst),
  };
}

/** 回执：期望态应用结果（成功 → 标记已应用版本；若本次含管理员重置则清掉待下发） */
function applyResult(inst, body = {}) {
  // ⚠️ 重读最新行：saveInstance 是**整行 upsert**，用请求开始时的旧快照会把
  //    heartbeat 刚写入的 last_heartbeat_at / registered_at 覆盖回旧值
  const fresh = db.findInstance(inst.id) || inst;
  const version = Number(body.configVersion) || 0;
  const succeeded = body.ok !== false;
  const patch = { ...fresh };

  if (succeeded && version) {
    db.markConfigApplied(inst.id, version);
    patch.config_applied_ver = version;
  }
  if (succeeded && body.adminResetDone) patch.pending_admin_reset = null;

  db.saveInstance(patch);
  if (!succeeded) {
    logger.warn('实例应用期望态失败', { instanceId: inst.id, version, error: body.error ? String(body.error).slice(0, 300) : '' });
  }
  return {
    ok: true,
    appliedVersion: Number(patch.config_applied_ver) || Number(fresh.config_applied_ver) || 0,
  };
}

/** 终端侧：登记一次「重置管理员密码」待下发（加密存；实例回执成功后自动清空） */
function setPendingAdminReset(instanceId, password) {
  const inst = db.findInstance(instanceId);
  if (!inst) return { ok: false, status: 404, error: '实例不存在' };
  if (inst.status === 'deleted') return { ok: false, status: 400, error: '实例已删除' };
  const pw = String(password || '');
  if (pw.length < 8) return { ok: false, status: 400, error: '临时密码至少 8 位' };
  if (!channelKeyOf(inst)) {
    return { ok: false, status: 400, error: '该实例尚未建立 Agent 通道（请先部署一次，实例启动后会自动注册）' };
  }
  db.saveInstance({ ...inst, pending_admin_reset: box.encrypt(pw) });
  return { ok: true, queued: true, pending: true };
}

/** 终端侧：单实例健康摘要（看板用） */
function instanceHealth(instanceId) {
  const inst = db.findInstance(instanceId);
  if (!inst) return { ok: false, status: 404, error: '实例不存在' };
  const hbs = db.listHeartbeats(instanceId, 20).map((h) => ({
    reportedAt: h.reported_at,
    version: h.version,
    adminEmail: h.admin_email,
    menus: safeParse(h.menus_json || '[]'),
    applyResult: h.apply_result,
    health: h.health_json ? safeParse(h.health_json) : null,
  }));
  const last = inst.last_heartbeat_at || null;
  const online = !!last && (Date.now() - new Date(last).getTime() < 3 * 60 * 1000);
  return {
    ok: true,
    lastHeartbeatAt: last,
    online,
    registeredAt: inst.registered_at || null,
    reportedAdminEmail: inst.reported_admin_email || null,
    appliedVersion: inst.config_applied_ver || 0,
    lastReport: inst.last_report_json ? safeParse(inst.last_report_json) : null,
    pendingAdminReset: !!inst.pending_admin_reset,
    heartbeats: hbs,
  };
}

// ---------------------------------------------------------------------------
// V2.2 · 内容上传（中台「上传到终端」的落点）
// ---------------------------------------------------------------------------

/**
 * 接收中台上传的一整套内容（工作流 + 其引用的 Skill 与知识库）。
 * 认证由路由层完成（HMAC 通道认证），本函数只做入库。
 * @param {object} inst 已认证的实例行
 * @param {object} body { workflow, skills?, knowledgeBases? }
 */
function uploadContent(inst, body = {}) {
  const instanceId = inst && inst.id ? String(inst.id) : '';
  if (!instanceId) return { ok: false, status: 401, error: '实例身份缺失' };
  const r = content.ingest(instanceId, body);
  if (!r.ok) return r;
  // summary 由 content.ingest 统一计算（终端前端与回归脚本共用同一口径）
  return { ok: true, ids: r.ids, results: r.results, summary: r.summary, bytes: r.bytes };
}

// ---------------------------------------------------------------------------
// 工作流市场（实例中台自助取用；认证由路由层完成）
// ---------------------------------------------------------------------------

/**
 * 市场货架列表（已上架工作流）+ 本实例「已下载」标记。
 * @param {object} inst 已认证的实例行
 */
function marketWorkflows(inst) {
  const instanceId = inst && inst.id ? String(inst.id) : '';
  if (!instanceId) return { ok: false, status: 401, error: '实例身份缺失' };
  return content.listMarketWorkflows(instanceId);
}

/**
 * 从市场下载一份工作流到本实例（写 assignment + 记 `download` 动作日志）。
 * @param {object} inst 已认证的实例行
 * @param {string} contentId 终端内容库中的工作流 id
 */
function downloadMarketWorkflow(inst, contentId) {
  const instanceId = inst && inst.id ? String(inst.id) : '';
  if (!instanceId) return { ok: false, status: 401, error: '实例身份缺失' };
  return content.downloadFromMarket(instanceId, contentId);
}

module.exports = {
  authAgent, register, heartbeat, applyResult,
  setPendingAdminReset, instanceHealth, channelKeyOf, signBase, sign,
  regThrottle,   // 注册接口按 IP 限流（安全审计 2026-10-14 · M-3）
  appUrlOf,   // 导出便于单测：决定中台「打开用户端」的跳转地址
  packageNameOf,
  // V2.1 · 远程部署与升级通道
  bootstrap, releaseInfo, hostHeartbeat, upgradeDirective,
  // V2.2 · 内容上传（中台「上传到终端」的落点）
  uploadContent,
  // 工作流市场（实例自助浏览 / 下载）
  marketWorkflows, downloadMarketWorkflow,
};
