/**
 * pickai.work V2.0 终端管理平台 · API 层（对齐 term-server/index.cjs 路由契约）
 * token 存 localStorage：jai_term_token / jai_term_user
 * token 管理、请求封装与统一错误在公共层 @shared/api；本文件只声明本端端点清单。
 */
import { createApiClient } from '@shared/api';
import { tRaw } from './i18n';

const client = createApiClient({
  tokenKey: 'jai_term_token',
  userKey: 'jai_term_user',
  requestErrorText: (status) => tRaw('err_request', { status }),
});

export const { getToken, getStoredUser, clearAuth } = client;
const { get, post, del, setAuth } = client;

export const api = {
  // 登录：POST /api/term/auth/login → { ok, token, user }
  async login(username, password, captchaId, captcha) {
    const data = await post('/term/auth/login', { username, password, captchaId, captcha });
    setAuth(data);
    return data;
  },
  // 登录图形验证码：GET /api/term/auth/captcha → { id, svg }（5 分钟有效、一次性）
  getCaptcha() { return get('/term/auth/captcha'); },
  // 会话校验：GET /api/term/me
  me() { return get('/term/me'); },

  // ---- 终端账号管理（2026-10-14）----
  accounts() { return get('/term/accounts'); },
  createAccount(payload) { return post('/term/accounts', payload); },
  updateAccount(id, patch) { return post(`/term/accounts/${encodeURIComponent(id)}`, patch); },
  setAccountStatus(id, status) { return post(`/term/accounts/${encodeURIComponent(id)}/status`, { status }); },
  resetAccountPassword(id, password) { return post(`/term/accounts/${encodeURIComponent(id)}/password`, { password }); },
  // 自助改密：POST /api/term/auth/change-password → { ok, user, token }（旧 token 失效，换新的）
  async changePassword(oldPassword, newPassword) {
    const data = await post('/term/auth/change-password', { oldPassword, newPassword });
    if (data && data.token) setAuth(data);
    return data;
  },

  // ---- 菜单能力目录（含每菜单的可用动作：标准 view/create/update/delete + 扩展）----
  menuCatalog() { return get('/term/menu-catalog'); },
  // 中台菜单顺序（全局一套；2026-10-17）
  consoleMenu() { return get('/term/console-menu'); },
  saveConsoleMenu(items) { return post('/term/console-menu', { items }); },
  // ---- 对外地址（子域名方案 · 设计说明 §4/§7）：域名配置 + nginx 映射状态 ----
  addressMap() { return get('/term/nginx-map'); },

  // ---- 套餐管理（2026-10-14）：菜单+操作按钮权限 + 三类配额 ----
  packages() { return get('/term/packages'); },
  packagesSelectable() { return get('/term/packages/selectable'); },
  package(id) { return get(`/term/packages/${encodeURIComponent(id)}`); },
  // 该套餐占用的实例清单（「占用实例」列点击 → 侧拉）
  packageInstances(id) { return get(`/term/packages/${encodeURIComponent(id)}/instances`); },
  createPackage(payload) { return post('/term/packages', payload); },
  updatePackage(id, payload) { return post(`/term/packages/${encodeURIComponent(id)}`, payload); },
  setPackageStatus(id, status) { return post(`/term/packages/${encodeURIComponent(id)}/status`, { status }); },
  deletePackage(id) { return del(`/term/packages/${encodeURIComponent(id)}`); },

  // ---- 分组（两级）----
  groups() { return get('/term/groups'); },
  saveGroup(payload) { return post('/term/groups', payload); },
  deleteGroup(id) { return del(`/term/groups/${encodeURIComponent(id)}`); },

  // ---- 实例台账 ----
  instances(groupId) {
    const qs = groupId && groupId !== 'all' ? `?groupId=${encodeURIComponent(groupId)}` : '';
    return get(`/term/instances${qs}`);
  },
  createInstance(payload) { return post('/term/instances', payload); },
  updateInstance(id, patch) { return post(`/term/instances/${encodeURIComponent(id)}`, patch); },
  deleteInstance(id) { return del(`/term/instances/${encodeURIComponent(id)}`); },
  // 回收站（2026-10-15）：软删除实例的列表与恢复（数据保留）
  trashInstances() { return get('/term/instances/trash'); },
  restoreInstance(id) { return post(`/term/instances/${encodeURIComponent(id)}/restore`, {}); },
  // 批量调整分组（多选）：{ ids, groupId }；groupId 传空串 = 移出分组（未分组）
  batchSetInstanceGroup(ids, groupId) { return post('/term/instances/batch-group', { ids, groupId }); },

  // ---- 实例生命周期（M2）----
  // 当前部署方式（容器 / 本机多进程）+ 运行环境自检
  driver() { return get('/term/driver'); },
  // 部署 / 重建（recreate=true 保留数据重新拉起）
  deployInstance(id, payload = {}) { return post(`/term/instances/${encodeURIComponent(id)}/deploy`, payload); },
  // 启停 / 重启：action = start | stop | restart
  lifecycleInstance(id, action) { return post(`/term/instances/${encodeURIComponent(id)}/lifecycle`, { action }); },
  // 实时运行状态（顺带纠正台账状态）
  instanceStatus(id) { return get(`/term/instances/${encodeURIComponent(id)}/status`); },
  // 日志尾部：which = server | web
  instanceLog(id, which = 'server') { return get(`/term/instances/${encodeURIComponent(id)}/log?which=${which}`); },
  // 操作历史（部署 / 启停 / 重启）
  instanceJobs(id) { return get(`/term/instances/${encodeURIComponent(id)}/jobs`); },

  // ---- V2.1 · 远程部署（引导令牌）----
  // 令牌状态（**不回显明文**：明文只在生成时返回一次）
  bootstrapStatus(id) { return get(`/term/instances/${encodeURIComponent(id)}/bootstrap`); },
  // 生成 / 重置引导令牌 → { token, expiresAt, installCommand, publicKeyFingerprint }
  issueBootstrap(id, ttlDays) { return post(`/term/instances/${encodeURIComponent(id)}/bootstrap`, ttlDays ? { ttlDays } : {}); },
  // 撤销令牌（旧令牌立即失效）
  revokeBootstrap(id) { return del(`/term/instances/${encodeURIComponent(id)}/bootstrap`); },
  // V2.1 · 升级记录（当前版本 / 目标版本 / 最近若干次结果与日志）
  instanceUpgrades(id) { return get(`/term/instances/${encodeURIComponent(id)}/upgrades`); },
  // V2.1 · 升级按钮（2026-10-17）
  upgradeVersions() { return get('/term/upgrade-versions'); },
  requestUpgrade(id, version) { return post(`/term/instances/${encodeURIComponent(id)}/upgrade`, { version }); },
  // V2.2 · 版本管理（2026-10-18）：发布包列表 / 删除（上传见 uploadRelease）
  releases() { return get('/term/releases'); },
  deleteRelease(id) { return post(`/term/releases/${encodeURIComponent(id)}/delete`, {}); },
  // V2.2 · 升级令牌（2026-10-18）：签发 / 状态 / 吊销；外部运维机用 POST /api/agent/upgrade 触发
  upgradeTokenStatus(id) { return get(`/term/instances/${encodeURIComponent(id)}/upgrade-token`); },
  issueUpgradeToken(id, version, ttlHours) { return post(`/term/instances/${encodeURIComponent(id)}/upgrade-token`, { version, ttlHours }); },
  revokeUpgradeToken(id) { return post(`/term/instances/${encodeURIComponent(id)}/upgrade-token/revoke`, {}); },
  // V2.2 · 上传发布包（原始二进制 + 文件名走 header）
  uploadRelease(fileName, buf) {
    return fetch('/api/term/releases', {
      method: 'POST',
      headers: { 'X-File-Name': fileName, Authorization: `Bearer ${getToken()}` },
      body: buf,
    }).then(async (r) => {
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || `上传失败（${r.status}）`);
      return j;
    });
  },

  // ---- M3 · 配置下发 ----
  // 心跳健康（最后心跳 / 在线判定 / 版本 / 健康摘要 / 心跳历史）
  instanceHealth(id) { return get(`/term/instances/${encodeURIComponent(id)}/health`); },
  // 重置实例管理员密码（终端下发 → 实例改密 → 回执；返回 { ok, queued }）
  resetAdminPassword(id, password) { return post(`/term/instances/${encodeURIComponent(id)}/reset-admin-password`, { password }); },

  // ---- M4 · 授权与期限 ----
  // 签名密钥信息（公钥 / 指纹 / 存放位置）
  licenseKey() { return get('/term/license/key'); },
  // 单实例授权概览 + 签发历史
  instanceLicense(id) { return get(`/term/instances/${encodeURIComponent(id)}/license`); },
  // 签发 / 续期（payload: { expiresAt, graceDays? }）
  issueLicense(id, payload) { return post(`/term/instances/${encodeURIComponent(id)}/license/issue`, payload); },
  // 吊销某条授权
  revokeLicense(licenseId) { return post('/term/license/revoke', { licenseId }); },
  // 物理删除（不可恢复；confirmName 必须与实例名一致）
  purgeInstance(id, confirmName) { return post(`/term/instances/${encodeURIComponent(id)}/purge`, { confirmName }); },

  // ---- M4 · 到期通知 ----
  notifyLogs(instanceId) {
    const qs = instanceId ? `?instanceId=${encodeURIComponent(instanceId)}` : '';
    return get(`/term/notify-logs${qs}`);
  },
  resendNotify(instanceId, node, expiresAtKey) { return post('/term/notify-logs/resend', { instanceId, node, expiresAtKey }); },
  scanNotify() { return post('/term/notify-logs/scan', {}); },

  // ---- M4 · 终端邮件服务 ----
  mail() { return get('/term/mail'); },
  saveMail(patch) { return post('/term/mail', patch); },
  testMail(to, override) { return post('/term/mail/test', { to, override }); },
  mailTemplates() { return get('/term/mail-templates'); },
  saveMailTemplate(payload) { return post('/term/mail-templates', payload); },
  resetMailTemplate(key, lang) { return post('/term/mail-templates/reset', { key, lang }); },

  // ---- 母品牌默认档 ----
  brand() { return get('/term/brand'); },
  // 终端自身品牌的**公开只读子集**（未登录可读 → 登录页 / 浏览器标签用；只含 terminal_* 字段）
  publicBrand() { return get('/term/brand/public'); },
  saveBrand(patch) { return post('/term/brand', patch); },
  // 上传品牌图片：POST /api/term/brand/upload { dataUrl } → { ok, url }
  uploadBrandImage(dataUrl) { return post('/term/brand/upload', { dataUrl }); },
  // 默认配置固化：把**当前生效的整套品牌**全量设为默认（新建实例的初始品牌 + 各区块「恢复默认」的取值）
  freezeBrandDefault() { return post('/term/brand/freeze-default', {}); },
  clearBrandDefault() { return post('/term/brand/clear-default', {}); },

  // ---- V2.2 · 平台官网配置（终端独占；平台门面 pickai.work）----
  // 设计列表（不含 config 本体）
  siteList() { return get('/term/site'); },
  // 单个设计（含 config）
  siteGet(id) { return get(`/term/site/${encodeURIComponent(id)}`); },
  // 新建 / 保存：{ id?, name, config }；返回 { ok, site }
  siteSave(payload) { return post('/term/site', payload); },
  // 启用（唯一 active）
  siteActivate(id) { return post(`/term/site/${encodeURIComponent(id)}/activate`, {}); },
  // 复制（副本不启用）
  siteDuplicate(id) { return post(`/term/site/${encodeURIComponent(id)}/duplicate`, {}); },
  // 删除（启用中的不可删 → 409）
  siteDelete(id) { return del(`/term/site/${encodeURIComponent(id)}`); },
  // 上传官网图片 { dataUrl } → { ok, url }（落到终端 uploads，公开地址 /api/uploads/site-*.png）
  uploadSiteImage(dataUrl) { return post('/term/site/upload', { dataUrl }); },

  // ---- V2.2 · 内容库（工作流 / Skill / 知识库）—— 终端侧定位：**看 / 改 / 推** ----
  // 内容只从中台上传而来（终端不做「新建」）
  contentList(type) { return get(`/term/content/${type}`); },
  contentGet(type, id) { return get(`/term/content/${type}/${encodeURIComponent(id)}`); },
  // 编辑（元信息级：名称 / 描述 / 正文 / 启用 / 挂载关系）
  contentUpdate(type, id, patch) { return post(`/term/content/${type}/${encodeURIComponent(id)}`, patch); },
  contentDelete(type, id) { return del(`/term/content/${type}/${encodeURIComponent(id)}`); },
  // 分配（**replace 语义**：targets = 最终目标集）→ 后端随即写各实例期望态并 bump 版本
  contentAssign(type, id, targets) { return post(`/term/content/${type}/${encodeURIComponent(id)}/assign`, { targets }); },
  contentRevoke(logId) { return post(`/term/content/dispatch-logs/${encodeURIComponent(logId)}/revoke`, {}); },
  // 内容分组（**仅终端内整理用**，不参与推送、不带去实例）
  contentMoveGroup(type, id, groupId) { return post(`/term/content/${type}/${encodeURIComponent(id)}/group`, { groupId }); },
  contentGroups(type) { return get(`/term/content-groups/${type}`); },
  contentSaveGroup(type, payload) { return post(`/term/content-groups/${type}`, payload); },
  contentDeleteGroup(id) { return del(`/term/content-groups/${encodeURIComponent(id)}`); },
  // 批量操作（对齐中台「批量删除」「批量调整分组」交互；分发为 replace 语义 + 去重后统一推送）
  contentBatchDelete(type, ids) { return post(`/term/content/${type}/batch-delete`, { ids }); },
  contentBatchMoveGroup(type, ids, groupId) { return post(`/term/content/${type}/batch-group`, { ids, groupId }); },
  contentBatchAssign(type, ids, targets) { return post(`/term/content/${type}/batch-assign`, { ids, targets }); },
  // 工作流市场：上架 / 下架（**与分发正交** —— 只改市场可见性，不动任何 assignment、不推送）
  contentSetMarket(type, id, visible) { return post(`/term/content/${type}/${encodeURIComponent(id)}/market`, { visible }); },
  contentBatchMarket(type, ids, visible) { return post(`/term/content/${type}/batch-market`, { ids, visible }); },
  // 分发操作日志（只增不改的流水：什么内容 · 何时 · 分发/下载/撤回 · 给了哪个目标 · 实际落到哪些实例）
  contentLogs() { return get('/term/content-logs'); },
};
