/**
 * pickai.work · S1.1 前端 · API 层（对齐 server/index.cjs 接口契约）
 * token 管理、请求封装与统一错误在公共层 @shared/api；本文件只声明本端端点清单。
 */
import { createApiClient } from '@shared/api';
import { tRaw } from './i18n';

const client = createApiClient({
  tokenKey: 'jai_app_token',
  userKey: 'jai_app_user',
  // 413 = 请求体超服务端 8MB 上限（上传走 base64，原文件约 >6MB 即触发）→ 给一句人话，别只甩状态码
  requestErrorText: (status) => (status === 413 ? tRaw('err_too_large') : tRaw('err_request', { status })),
  timeoutText: tRaw('err_timeout'),
});

export const { getToken, getStoredUser, clearAuth } = client;
const { get, post, del, setAuth, setUser } = client;

export const api = {
  // 登录：POST /api/auth/login（用户名/邮箱 + 密码 + 图形验证码）→ 存 token + user
  // scope='app'：服务端按端校验，只有用户端账号可登，中台账号会被 403 挡回（提示从中台登录）
  async login(username, password, captchaId, captcha) {
    const data = await post('/auth/login', { username, password, captchaId, captcha, scope: 'app' });
    setAuth(data);
    return data;
  },
  // 邮箱验证码登录：POST /api/auth/login-code（邮箱 + 验证码；不需图形验证码）→ 存 token + user
  async loginByCode(email, code) {
    const data = await post('/auth/login-code', { email, code, scope: 'app' });
    setAuth(data);
    return data;
  },
  // 忘记密码：POST /api/auth/reset-password（邮箱 + 验证码 + 新密码；成功后不自动登录，回登录态）
  // scope='app'：2026-10-15 三端账号独立——重置只认用户端账号（users）
  forgotPassword(email, code, password) { return post('/auth/reset-password', { email, code, password, scope: 'app' }); },
  // 邀请码注册：POST /api/auth/register → 注册即登录（新用户 byokRequired=true，需绑定 API Key）
  async register(username, email, code, password, inviteCode, agreed = true) {
    const data = await post('/auth/register', { username, email, code, password, inviteCode, agreed });
    setAuth(data);
    return data;
  },
  // 发送邮箱验证码：POST /api/auth/email-code（purpose: register 注册 / login 登录 / reset 重置密码，三者分桶互不通用）
  sendEmailCode(email, purpose = 'register') { return post('/auth/email-code', { email, purpose }); },

  // 登录图形验证码：GET /api/auth/captcha → { id, svg }
  getCaptcha() { return get('/auth/captcha'); },
  // 校验当前 token：GET /api/auth/me
  me() { return get('/auth/me'); },
  // 保存账号语言偏好（登录态；失败由调用方静默忽略）
  saveLang(lang) { return post('/me/lang', { lang }); },
  // 保存账号通用偏好（如工单「按回车发送」）
  savePrefs(patch) { return post('/me/prefs', patch); },
  // 品牌配置（公开）：页面标题 / 标签页标题 / logo / 登录背景
  async brand() {
    const res = await fetch('/api/brand');
    const data = await res.json().catch(() => ({}));
    return data.settings || {};
  },
  // 绑定/重绑 API Key：POST /api/byok/verify → 验证通过返回更新后的 user
  async verifyByok(payload) {
    const data = await post('/byok/verify', payload);
    setUser(data.user);
    return data;
  },
  // 更换头像：POST /api/me/avatar（dataUrl base64）→ 成功后同步本地缓存 user
  async updateAvatar(dataUrl) {
    const data = await post('/me/avatar', { dataUrl });
    setUser(data.user);
    return data;
  },
  // 修改用户名（登录名 = 展示名；2026-10-05 与昵称合并）：POST /api/me/username → 成功后同步本地缓存 user
  async updateUsername(username) {
    const data = await post('/me/username', { username });
    setUser(data.user);
    return data;
  },
  // 自定义界面背景：POST /api/me/background（dataUrl 为空 = 清除恢复默认）→ 成功后同步本地缓存 user
  // 背景：dataUrl 传 '' 清除；opacity 传 0-100 数字（null=清除个人透明度）；不传 opacity 则不动
  async updateBackground(dataUrl, opacity) {
    const body = { dataUrl };
    if (opacity !== undefined) body.opacity = opacity;
    const data = await post('/me/background', body);
    setUser(data.user);
    return data;
  },
  // 仅调背景透明度（不动背景图）
  async updateBgOpacity(opacity) {
    const data = await post('/me/background', { opacity });
    setUser(data.user);
    return data;
  },
  // 仅调首页「我的项目」栏底色不透明度（0-100；100 = 不透明，不动背景图）
  async updateBarOpacity(opacity) {
    const data = await post('/me/background', { barOpacity: opacity });
    setUser(data.user);
    return data;
  },
  // 仅调首页「版本」栏底色不透明度（0-100；100 = 不透明，不动背景图）
  async updateVersOpacity(opacity) {
    const data = await post('/me/background', { versOpacity: opacity });
    setUser(data.user);
    return data;
  },
  // 仅调首页右栏「版本详情」底色不透明度（0-100；100 = 不透明，不动背景图）
  async updateDetailOpacity(opacity) {
    const data = await post('/me/background', { detailOpacity: opacity });
    setUser(data.user);
    return data;
  },
  // 明确不使用背景图（存哨兵 'none'，优先级高于平台默认）
  async setBackgroundNone() {
    const data = await post('/me/background', { none: true });
    setUser(data.user);
    return data;
  },
  // 我的历史任务：GET /api/my/tasks
  // 问答型「创建项目」（向导确认后调用；继续迭代传 iterateOf → 版本号递增）
  createQaProject(payload) { return post('/qa/project', payload); },
  myTasks() { return get('/my/tasks'); },

  // GET /api/me/storage：当前用户空间占用（头像菜单里的进度条用）
  storage() { return get('/me/storage'); },
  // 修改项目描述：POST /api/my/tasks/:taskId/description（存量项目补录描述用）
  updateTaskDescription(taskId, description) {
    return post(`/my/tasks/${taskId}/description`, { description });
  },
  // 删除项目：DELETE /api/my/tasks/:taskId（物理删除，不可恢复；进行中项目须先停止）
  // 注：参数是 taskId，删的是**单个版本**；删除整个项目时由前端循环调用（同名全版本）。
  deleteProject(taskId) { return del(`/my/tasks/${taskId}`); },
  // 失败任务重试：POST /api/my/tasks/:taskId/retry
  // **重新发起**（用原始需求重跑），不是「继续迭代」；仅 FAILED 状态可重试，返回新 taskId。
  retryTask(taskId) { return post(`/my/tasks/${taskId}/retry`, {}); },
  // 置顶 / 取消置顶项目：POST /api/my/projects/pin（作用于整个项目，同名项目全部版本一起置顶）
  pinProject(name, pinned) { return post('/my/projects/pin', { name, pinned }); },
  // GET /api/meta：应用类型 + 行业模板
  // v3：必须带 token —— 服务端按 status + audience 过滤工作流列表；
  // 不带 token 时只能看到 public 的工作流（"仅限 admin / 指定用户"的会看不到）。
  async meta() {
    const token = getToken();
    const res = await fetch('/api/meta', {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    return res.json();
  },
  // POST /api/wizard/parse-doc：上传文档解析（{ name, dataBase64 } → 抽取文本）
  parseDoc(name, dataBase64) {
    return post('/wizard/parse-doc', { name, dataBase64 });
  },
  // GET /api/project-name-check?name=xxx：向导起名时校验项目重名（同用户维度）
  // 项目身份在版本号体系里按「项目名 + 用户」分组，同名会让两个项目被当成同一项目的不同版本
  checkProjectName(name) {
    return get(`/project-name-check?name=${encodeURIComponent(name)}`);
  },
  // POST /api/session：创建对话会话（归属账号由服务端从登录 token 写入，前端无需传 username）
  createSession(meta) {
    return post('/session', { meta });
  },
  // POST /api/chat：提交答案（{ questionId, value, raw }）
  sendAnswer(sessionId, answer) {
    // ⚠️ 90s 超时：出题失败时服务端会重试一次（LLM 各 25s）→ 最坏约 50s；留足余量。
    //    不给超时的话，上游 hang 住会让前端 busy 永久为 true → 用户既等不到结果、
    //    也等不到「重新连接 AI」按钮（2026-10-16 用户反馈的「重试按钮不见」根因之一）。
    return post('/chat', { sessionId, answer }, { timeoutMs: 90000 });
  },
  // POST /api/chat/undo：回退上一步
  undo(sessionId) {
    return post('/chat/undo', { sessionId });
  },
  // POST /api/prd：生成需求书（edits 可选：{ name }）
  generatePrd(sessionId, edits) {
    return post('/prd', { sessionId, edits: edits || {} });
  },
  // POST /api/summary/regenerate：步骤 3「确认需求摘要」断线重试 —— 重新生成 AI 需求摘要。
  // 用原生 fetch 且不抛错：断线属预期分支，由调用方据 data.ok / data.errorCode 就地提示，
  // 避免被统一错误抛出吞掉「连接中断」这一语义。
  async regenerateSummary(sessionId) {
    const token = getToken();
    const res = await fetch('/api/summary/regenerate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify({ sessionId }),
    });
    return res.json().catch(() => ({}));
  },
  // POST /api/prd/confirm：确认锁定（关键点①）
  confirmPrd(sessionId) {
    return post('/prd/confirm', { sessionId });
  },
  // ---- S1.2 · build 任务状态机 ----
  // GET /api/build/:id：查任务状态（轮询，不抛错；C-2 起服务端强制鉴权，必须带 token）
  async getBuild(taskId) {
    const token = getToken();
    const res = await fetch(`/api/build/${taskId}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    return res.json();
  },
  // POST /api/build：启动开发任务（需已确认的 session）
  // POST /api/build/:id/comment：新增一条版本评论
  async addBuildComment(taskId, text) {
    return post(`/build/${taskId}/comment`, { text });
  },
  // DELETE /api/build/:id/comment/:cid：删除一条版本评论
  async delBuildComment(taskId, cid) {
    const token = getToken();
    const res = await fetch(`/api/build/${taskId}/comment/${cid}`, {
      method: 'DELETE',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `删除失败（${res.status}）`);
    return data;
  },

  startBuild(sessionId) {
    return post('/build', { sessionId });
  },
  // POST /api/build/:id/stop：停止任务
  stopBuild(taskId) {
    return post(`/build/${taskId}/stop`, {});
  },
  // POST /api/build/:id/accept：验收交付
  acceptBuild(taskId) {
    return post(`/build/${taskId}/accept`, {});
  },
  // GET /api/build/:id/preview-file：文件类产物预览（md → 文本；pdf → base64；其余 binary）
  async buildPreviewFile(taskId, filePath) {
    const token = getToken();
    const res = await fetch(`/api/build/${taskId}/preview-file?path=${encodeURIComponent(filePath)}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `预览读取失败（${res.status}）`);
    return data;
  },

  // GET /api/build/:id/download：下载「项目文件」压缩包（带 token 取 blob 后浏览器直接保存）
  async downloadBuild(taskId, fileName) {
    const token = getToken();
    const res = await fetch(`/api/build/${taskId}/download`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || `下载失败（${res.status}）`);
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName || 'package.zip';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  },

  // GET /api/build/:id/preview?version=v1.1.0：拿产物「在线运行」的预览地址
  // 2026-10-27：交付主流程改为「先运行预览 → 满意再打包下载」；url 指向独立端口的预览服务
  async buildPreviewUrl(taskId, version) {
    const q = version ? `?version=${encodeURIComponent(version)}` : '';
    return get(`/build/${encodeURIComponent(taskId)}/preview${q}`);
  },

  // GET /api/build/:id/repo：项目的仓库版本线（2026-10-25 仓库化）
  // 返回该版本所属项目的全部版本：tag / commit / 提交说明 / 与上一版的差异文件。
  async buildRepo(taskId) {
    const token = getToken();
    const res = await fetch(`/api/build/${taskId}/repo`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `读取版本记录失败（${res.status}）`);
    return data;
  },

  // ---- 工单（tickets）----
  // POST /api/tickets 提交工单 { type, title, content }
  // 问答型（flow=answer）：直接提问 → 依据该工作流挂载的知识库作答（不走构建链路）
  askQa(payload) { return post('/qa', payload); },
  // GET /api/qa/messages?taskId=xxx：打开问答页时拉取该版本的历史对话（消息挂在 task.qaMessages）
  qaMessages(taskId) { return get(`/qa/messages?taskId=${encodeURIComponent(taskId)}`); },
  submitTicket(payload) { return post('/tickets', payload); },
  supportAgents(type) { return get('/support-agents' + (type ? `?type=${encodeURIComponent(type)}` : '')); }, // 可用客服名单（按工单类型过滤）
  // GET /api/tickets 我的工单列表（服务端按登录用户强制过滤，前端不做任何筛选兜底）
  myTickets() { return get('/tickets'); },
  // 用户查看工单 → 记为已读（清「有新回复」；2026-10-04 状态改为 未读/已读/关闭）
  markTicketRead(id) { return post(`/tickets/${encodeURIComponent(id)}/read`, {}); },
  // 公告（消息中心：中台推送；撤回的不可见）
  myAnnouncements() { return get('/announcements'); },
  readAnnouncement(id) { return post(`/announcements/${id}/read`, {}); },
  readAllAnnouncements() { return post('/announcements/read-all', {}); },
  // POST /api/tickets/:id/comment 追加一条回复（仅本人）
  // 追加回复（可带附件 attachments: [{name,url,size}]）
  addTicketComment(id, content, attachments) { return post(`/tickets/${encodeURIComponent(id)}/comment`, { content, attachments }); },
  // POST /api/tickets/upload 上传工单附件（{ name, dataUrl } → { ok, file: { name, url, size } }）
  uploadTicketFile(name, dataUrl) { return post('/tickets/upload', { name, dataUrl }); },
  // POST /api/tickets/polish AI 润色内容（用当前登录用户自己的 BYOK Key）
  polishTicket(content) { return post('/tickets/polish', { content }); },
};
