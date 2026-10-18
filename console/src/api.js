/**
 * pickai.work 业务中台 · API 层（对齐 server/index.cjs 中台接口契约）
 * token 存 localStorage：jai_console_token / jai_console_user
 * token 管理、请求封装与统一错误在公共层 @shared/api；本文件只声明本端端点清单。
 */
import { createApiClient } from '@shared/api';
import { tRaw } from './i18n';

const client = createApiClient({
  tokenKey: 'jai_console_token',
  userKey: 'jai_console_user',
  // 413 = 请求体超服务端 8MB 上限（上传走 base64）→ 给一句人话，别只甩状态码
  requestErrorText: (status) => (status === 413 ? tRaw('err_too_large') : tRaw('err_request', { status })),
});

export const { getToken, getStoredUser, clearAuth } = client;
const { get, post, del, setAuth } = client;

export const api = {
  // 登录：POST /api/auth/login（用户名/邮箱 + 密码 + 图形验证码）→ { ok, token, user }
  // scope='console'：服务端按端校验，只有中台账号（console_accounts）可登，用户端账号会被 403 挡回
  async login(username, password, captchaId, captcha) {
    const data = await post('/auth/login', { username, password, captchaId, captcha, scope: 'console' });
    setAuth(data);
    return data;
  },
  // 邮箱验证码登录：POST /api/auth/login-code（邮箱 + 验证码；不需图形验证码）→ { ok, token, user }
  async loginByCode(email, code) {
    const data = await post('/auth/login-code', { email, code, scope: 'console' });
    setAuth(data);
    return data;
  },
  // 忘记密码（未登录）：POST /api/auth/reset-password（邮箱 + 验证码 + 新密码）
  // 注意与下方管理员重置他人密码的 resetPassword(userId, password) 区分
  // scope='console'：2026-10-15 三端账号独立——重置只认中台账号（console_accounts）
  forgotPassword(email, code, password) { return post('/auth/reset-password', { email, code, password, scope: 'console' }); },
  // 发送邮箱验证码：POST /api/auth/email-code（purpose: register 注册 / login 登录 / reset 重置密码，三者分桶互不通用）
  sendEmailCode(email, purpose = 'register') { return post('/auth/email-code', { email, purpose }); },
  // 登录图形验证码：GET /api/auth/captcha → { id, svg }
  getCaptcha() { return get('/auth/captcha'); },
  // 加入「AI 测试组」验证码：POST /api/admin/ai-group/code（发到**被加入账号**的邮箱，用途桶 aigroup）
  // payload：{ user_ids:[...] } 已有账号（批量逐个发）| { email } 代开账号（新账号邮箱）
  sendAiGroupCode(payload = {}) { return post('/admin/ai-group/code', payload); },
  // 校验当前 token：GET /api/auth/me
  me() { return get('/auth/me'); },
  // 保存中台账号的语言偏好（登录；AI 生成按它输出）
  saveLang(lang) { return post('/me/lang', { lang }); },
  // 保存账号通用偏好（如工单「按回车发送」）
  savePrefs(patch) { return post('/me/prefs', patch); },
  // ---- 任务管理 ----
  listTasks() { return get('/admin/tasks'); },
  taskDetail(taskId) { return get(`/admin/tasks/${taskId}`); },
  retryTask(taskId) { return post(`/admin/tasks/${taskId}/retry`, {}); },
  // 停止运行中的任务（中台对**活跃态**任务提供「停止」入口，对应后端 POST /api/build/:id/stop；
  //   解决「3101 多次重启后留下 BUILDING 孤儿任务 → 既不能删也不能重试」的死锁问题，T61）
  stopTask(taskId) { return post(`/build/${taskId}/stop`, {}); },
  // 忽略任务（从任务总览隐藏，不改任务状态）
  ignoreTask(taskId) { return post(`/admin/tasks/${encodeURIComponent(taskId)}/ignore`, {}); },
  // ---- 用户管理 ----
  listUsers() { return get('/admin/users'); },
  createUser(payload) { return post('/admin/users', payload); },
  toggleUser(userId, status) { return post(`/admin/users/${userId}/toggle`, { status }); },
  resetPassword(userId, password) { return post(`/admin/users/${userId}/reset-password`, { password }); },
  // 用户分组（15-用户分组与工作流授权；树形层级，未分组为系统组）
  listUserGroups() { return get('/admin/user-groups'); },
  createUserGroup(payload) { return post('/admin/user-groups', payload); },
  updateUserGroup(id, payload) { return post(`/admin/user-groups/${id}`, payload); },
  deleteUserGroup(id) { return post(`/admin/user-groups/${id}/delete`, {}); },
  // extra：加入「AI 测试组」时附带的安全校验字段 { captchaId, captcha, emailCode }
  setUserGroup(userId, groupId, extra = {}) { return post(`/admin/users/${userId}/group`, { group_id: groupId, ...extra }); },
  batchSetUserGroup(userIds, groupId, extra = {}) { return post('/admin/users/batch-group', { user_ids: userIds, group_id: groupId, ...extra }); },
  // ---- B1 邀请码 ----
  listInvites() { return get('/admin/invites'); },
  createInvites(payload) { return post('/admin/invites', payload); },
  deleteInvite(code) { return post(`/admin/invites/${encodeURIComponent(code)}/delete`, {}); },
  // ---- B2 用量统计 ----
  stats() { return get('/admin/stats'); },
  // ---- B3 模型管理 ----
  listModels() { return get('/admin/models'); },
  saveModel(payload) { return post('/admin/models', payload); },
  verifyModel(payload) { return post('/admin/models/verify', payload); },
  // 邮件模板（模板库页：验证码 / 任务通知邮件的主题与正文）
  listMailTemplates() { return get('/admin/mail-templates'); },
  saveMailTemplate(key, payload) { return post(`/admin/mail-templates/${encodeURIComponent(key)}`, payload); },
  // payload 可选：{ lang } → 只重置该语言版本；不传 → 重置该模板全部语言
  resetMailTemplate(key, payload = {}) { return post(`/admin/mail-templates/${encodeURIComponent(key)}/reset`, payload); },
  toggleModel(id, status) { return post(`/admin/models/${id}/status`, { status }); },
  setDefaultModel(id, isDefault) { return post(`/admin/models/${id}/default`, { isDefault }); },
  deleteModel(id) { return post(`/admin/models/${id}/delete`, {}); },

  // ---- AI 测试通道（2026-10-09）：中台下指令 → 以 AI 测试组真实账号身份跑用户端完整流程 ----
  listAiRuns() { return get('/admin/ai-runs'); },
  getAiRun(id) { return get(`/admin/ai-runs/${encodeURIComponent(id)}`); },
  createAiRun(payload) { return post('/admin/ai-runs', payload); },
  // AI 优化测试指令（平台兜底模型；只回文本不落库）
  optimizeAiInstruction(payload) { return post('/admin/ai-runs/optimize', payload); },
  // 测试通道设置（用户端 AI 断线重试次数）
  getAiSettings() { return get('/admin/ai-runs/settings'); },
  saveAiSettings(payload) { return post('/admin/ai-runs/settings', payload); },
  // 批量删除测试记录（只删中台操作记录，不影响用户端已生成的项目）
  deleteAiRuns(ids) { return post('/admin/ai-runs/delete', { ids }); },
  stopAiRun(id) { return post(`/admin/ai-runs/${encodeURIComponent(id)}/stop`, {}); },
  // ---- B5 任务监控 ----
  monitor() { return get('/admin/monitor'); },
  // ---- B12 敏感词 ----
  listWords() { return get('/admin/words'); },
  // ---- 工单（tickets）----
  listTickets() { return get('/admin/tickets'); },
  updateTicketStatus(id, payload) { return post(`/admin/tickets/${encodeURIComponent(id)}/status`, payload); },
  // 中台回复（可带附件 attachments: [{name,url,size}]）
  addTicketComment(id, content, attachments) { return post(`/admin/tickets/${encodeURIComponent(id)}/comment`, { content, attachments }); },
  // 上传工单附件（中台复用统一上传通道；{ name, dataUrl } → { ok, file }）
  uploadTicketFile(name, dataUrl) { return post('/tickets/upload', { name, dataUrl }); },
  // 公告（中台：富文本 + 定向推送 + 撤回）
  listAnnouncements() { return get('/admin/announcements'); },
  saveAnnouncement(payload) { return post('/admin/announcements', payload); },
  retractAnnouncement(id) { return post(`/admin/announcements/${id}/retract`, {}); },
  getTicketSettings() { return get('/admin/tickets/settings'); },
  saveTicketSettings(payload) { return post('/admin/tickets/settings', payload); },
  ticketPendingCount() { return get('/admin/tickets/pending-count'); },
  // 中台打开工单 → 记为已读（清未读；2026-10-04 状态改为 未读/已读/关闭）
  markTicketRead(id) { return post(`/admin/tickets/${encodeURIComponent(id)}/read`, {}); },
  getTicketAutoreply() { return get('/admin/tickets/autoreply'); },
  saveTicketAutoreply(payload) { return post('/admin/tickets/autoreply', payload); },
  createWord(payload) { return post('/admin/words', payload); },
  updateWord(id, payload) { return post(`/admin/words/${id}`, payload); },
  deleteWord(id) { return post(`/admin/words/${id}/delete`, {}); },
  importWords(rows, mode) { return post('/admin/words/import', { rows, mode }); },
  // 敏感词分组（2026-10-02 分类升级为分组实体）
  listWordGroups() { return get('/admin/word-groups'); },
  createWordGroup(name) { return post('/admin/word-groups', { name }); },
  updateWordGroup(id, name) { return post(`/admin/word-groups/${id}`, { name }); },
  deleteWordGroup(id) { return post(`/admin/word-groups/${id}/delete`, {}); },
  // ---- 已移除的接口 ----
  // 注（2026-10-02 移除）：原 listTemplates（模板库/脚手架总览）随脚手架机制移除
  // 注：行业模板体系已废弃（2026-10-02）—— 具体场景改由「工作流」承载，前端不再调用相关接口
  // B13 知识库（工作流可挂载的业务资料集；上传仅 .md）
  listKnowledge() { return get('/admin/knowledge'); },
  saveKnowledgeBase(payload) { return post('/admin/knowledge', payload); },
  deleteKnowledgeBase(id) { return del(`/admin/knowledge/${encodeURIComponent(id)}`); },
  listKnowledgeDocs(kbId) { return get(`/admin/knowledge/${encodeURIComponent(kbId)}/docs`); },
  saveKnowledgeDoc(payload) { return post('/admin/knowledge/docs', payload); },
  deleteKnowledgeDoc(docId) { return del(`/admin/knowledge/docs/${encodeURIComponent(docId)}`); },
  // 批量删除某库下的知识条目（ids 必须都属于该库，服务端校验防跨库误删；单次上限 500）
  batchDeleteKnowledgeDocs(kbId, ids) { return post('/admin/knowledge/docs/batch-delete', { kb_id: kbId, ids }); },
  importKnowledgeMd(payload) { return post('/admin/knowledge/import', payload); },
  // 知识库分组（2026-10-17：与 Skill 分组同款交互，纯组织维度 —— 不影响挂载 / 授权）
  listKnowledgeGroups() { return get('/admin/knowledge-groups'); },
  saveKnowledgeGroup(payload) { return post('/admin/knowledge-groups', payload); }, // {id?} 有 id 改名，无 id 新建
  deleteKnowledgeGroup(id) { return post(`/admin/knowledge-groups/${encodeURIComponent(id)}/delete`); },
  batchMoveKnowledgeToGroup(ids, groupId) { return post('/admin/knowledge/batch-group', { ids, groupId }); },
  // ---- 工作流 v2（模式列表 + 节点提示词/skill 配置，保存即生效）----
  listModes() { return get('/admin/modes'); },
  saveMode(mode, payload) { return post(`/admin/modes/${encodeURIComponent(mode)}`, payload); },
  createMode(payload) { return post('/admin/modes', payload); },
  deleteMode(mode) { return del(`/admin/modes/${encodeURIComponent(mode)}`); },
  lockMode(mode) { return post(`/admin/modes/${encodeURIComponent(mode)}/lock`, {}); },
  unlockMode(mode, payload) { return post(`/admin/modes/${encodeURIComponent(mode)}/unlock`, payload); },

  // 工作流封面：{dataUrl} 上传并设置 / {cover:''} 清除（用户端「新工作」卡片封面）
  setWorkflowCover(mode, payload) { return post(`/admin/modes/${encodeURIComponent(mode)}/cover`, payload); },

  // 提需求工单 → AI 自动建工作流（仅提交者可见；幂等）
  autoProcessTicket(id) { return post(`/admin/tickets/${encodeURIComponent(id)}/auto-process`); },

  // 工作流分组（2026-10-12）：组织维度，不参与授权
  listWorkflowGroups() { return get('/admin/workflow-groups'); },
  saveWorkflowGroup(payload) { return post('/admin/workflow-groups', payload); }, // {id?} 有 id 改名，无 id 新建
  deleteWorkflowGroup(id) { return post(`/admin/workflow-groups/${encodeURIComponent(id)}/delete`); },
  moveWorkflowToGroup(mode, groupId) { return post(`/admin/modes/${encodeURIComponent(mode)}/group`, { wfGroupId: groupId }); },
  batchMoveWorkflowsToGroup(modes, groupId) { return post('/admin/modes/batch-group', { modes, wfGroupId: groupId }); }, // 批量移动（上限 200）
  moveMode(mode, dir) { return post(`/admin/modes/${encodeURIComponent(mode)}/move`, { dir }); },
  copyMode(mode) { return post(`/admin/modes/${encodeURIComponent(mode)}/copy`, {}); }, // 复制工作流（副本初始为草稿）
  testWorkflow(mode) { return post('/admin/workflow/test', { mode }); },
  // 需求澄清槽位目录（A/D 方案：全部槽位 + 按交付形态的建议预设）
  clarifySlots() { return get('/admin/clarify-slots'); },
  // ---- Skill 仓库（markdown 提示词片段，供工作流节点挂载）----
  listSkills() { return get('/admin/skills'); },
  // Skill 分组（2026-10-15）：与工作流分组同款，纯组织维度（不参与授权）
  listSkillGroups() { return get('/admin/skill-groups'); },
  saveSkillGroup(payload) { return post('/admin/skill-groups', payload); }, // {id?} 有 id 改名，无 id 新建
  deleteSkillGroup(id) { return post(`/admin/skill-groups/${encodeURIComponent(id)}/delete`); },
  moveSkillToGroup(id, groupId) { return post(`/admin/skills/${encodeURIComponent(id)}/group`, { groupId }); },
  batchMoveSkillsToGroup(ids, groupId) { return post('/admin/skills/batch-group', { ids, groupId }); }, // 批量移动（上限 200）
  listArtifacts() { return get('/admin/artifacts'); }, // v3 产出物形态清单（勾选框数据源）
  draftWorkflow(prompt, withSkills = true) { return post('/admin/workflows/draft', { prompt, withSkills }); }, // v3 AI 生成工作流草稿（withSkills：产出可自动创建的 Skill 清单）
  // 批量建工作流：① AI 按「核心目标/职责/要求」拆分清单（只回清单，不落库）② 按清单批量创建（可见范围按分组必选）
  draftWorkflowsBatch(payload) { return post('/admin/workflows/draft-batch', payload); },
  createModesBatch(payload) { return post('/admin/workflows/create-batch', payload); },
  optimizeWorkflow(mode, goals, note, withSkills = false) { return post('/admin/workflows/optimize', { mode, goals, note, withSkills }); }, // AI 优化现有工作流（只回草稿）
  // V2.2 · 内容分发：把工作流（连同它挂载的 Skill 与知识库）**出站**上传到终端
  // 返回 { ok, terminal, uploaded:{skills,knowledgeBases}, missing:{skills[],knowledgeBases[]} }
  uploadWorkflowToTerminal(mode) { return post('/admin/workflows/upload-to-terminal', { mode }); },
  // V2.2 · 工作流市场（2026-10-17）：终端已上架的货架列表（透传，不缓存）+ 下载到本实例
  // 下载 = 在终端幂等写 assignment 并记 `download` 动作日志 → 本实例心跳（≤60s）落地为本地 tasks
  workflowMarket() { return get('/admin/workflow-market'); },
  downloadWorkflowFromMarket(id) { return post(`/admin/workflow-market/${encodeURIComponent(id)}/download`, {}); },
  saveSkill(payload) { return post('/admin/skills', payload); },
  draftSkill(scene) { return post('/admin/skills/draft', { scene }); },
  deleteSkill(id) { return del(`/admin/skills/${encodeURIComponent(id)}`); },
  lockSkill(id) { return post(`/admin/skills/${encodeURIComponent(id)}/lock`, {}); },
  unlockSkill(id, payload) { return post(`/admin/skills/${encodeURIComponent(id)}/unlock`, payload); },
  sendUnlockCode() { return post('/admin/unlock/code', {}); },
  // 改绑账号邮箱（两步：发码到新邮箱 → 验证码校验后保存）
  sendEmailChangeCode(id, email) { return post(`/admin/users/${encodeURIComponent(id)}/email/code`, { email }); },
  setEmail(id, email, code) { return post(`/admin/users/${encodeURIComponent(id)}/email`, { email, code }); },
  // ---- 账号管理（中台登录账号）----
  listAccounts() { return get('/admin/console-accounts'); },

  // 产物空间策略（账号管理 → 空间设置）：清理周期 + 单用户配额
  getStorageSettings() { return get('/admin/storage'); },
  saveStorageSettings(payload) { return post('/admin/storage', payload); },
  createAccount(payload) { return post('/admin/console-accounts', payload); },
  updateAccount(id, payload) { return post(`/admin/console-accounts/${id}`, payload); },
  // 自助改密：服务端在 M3-05 起回发新 token（改密使旧 token 立刻失效）→ 这里静默换存
  async changePassword(oldPassword, newPassword) {
    const data = await post('/console/change-password', { oldPassword, newPassword });
    if (data && data.token) setAuth({ token: data.token });
    return data;
  },
  // V2.0 M3：实例 Agent 状态（是否已接入终端平台 / 已应用配置版本 / 实际启用菜单）
  agentStatus() { return get('/admin/agent/status'); },
  // V2.0 M4：授权状态（四态：valid / expiring / grace / locked）——中台顶部横幅用
  licenseStatus() { return get('/license/status'); },

  // ---- 品牌管理 ----
  brand() { return get('/brand'); },
  saveBrand(settings) { return post('/admin/brand', { settings }); },
  async uploadBrandImage(dataUrl) { return post('/admin/brand/upload', { dataUrl }); },
  // ---- 菜单配置（显示名/顺序）----
  menuSettings() { return get('/menus'); },
  saveMenuSettings(items) { return post('/admin/menus', { items }); },
  // ---- 邮件服务（SMTP 配置 + 测试发信）----
  // 说明：返回的 settings.mail_pass 恒为空串（服务端不回显授权码），mail_passSet 表示已存过授权码
  mail() { return get('/admin/mail'); },
  saveMail(settings) { return post('/admin/mail', { settings }); },
  testMail(to, settings) { return post('/admin/mail/test', { to, settings }); },
};
