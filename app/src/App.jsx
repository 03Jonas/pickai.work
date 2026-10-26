/**
 * pickai.work · S1.1/S1.2 前端 · 主框架
 * 闭环：向导 → 对话 → 摘要 → PRD 确认 → 自动开发交付（A5 BuildPage）
 */
import React, { useState, useEffect, useRef } from 'react';
import {
  Box, AppBar, Toolbar, Typography, Stepper, Step, StepLabel,
  Container, Chip, Alert, Button, IconButton, Menu, MenuItem, ListItemIcon,
  LinearProgress, Divider,
  useTheme,
  Badge,
} from '@mui/material';
import CheckRoundedIcon from '@mui/icons-material/CheckRounded';
import LogoutIcon from '@mui/icons-material/Logout';
import VpnKeyOutlinedIcon from '@mui/icons-material/VpnKeyOutlined';
import ManageAccountsOutlinedIcon from '@mui/icons-material/ManageAccountsOutlined';
import WallpaperRoundedIcon from '@mui/icons-material/WallpaperRounded';
import NotificationsOutlinedIcon from '@mui/icons-material/NotificationsOutlined';
import ReceiptLongOutlinedIcon from '@mui/icons-material/ReceiptLongOutlined';
import DarkModeOutlinedIcon from '@mui/icons-material/DarkModeOutlined';
import LightModeOutlinedIcon from '@mui/icons-material/LightModeOutlined';
import LanguageOutlinedIcon from '@mui/icons-material/LanguageOutlined';
import Tooltip from '@mui/material/Tooltip';
import { api, getStoredUser, clearAuth } from './api';
import { useT, getLang, setLang } from './i18n';
import { readInitialRoute, writeHash, useHashChange } from './useHashRoute'; // 轻量 hash 路由（刷新保持 / 深链）
import LangMenu from '@shared/components/LangMenu';
import UserAvatar from '@shared/components/UserAvatar';
import PushOverlay from '@shared/components/PushOverlay';
import { useBrand } from '@shared/hooks/useBrand';
import { fmtSize } from '@shared/utils/format'; // 容量展示统一口径（头像菜单空间条 / 项目与版本占用）
import { usePushTransition, pushTransform } from '@shared/hooks/usePushTransition';
import { useEventStream } from '@shared/hooks/useEventStream';
import ByokDialog from './components/ByokDialog';
import ProfileDialog from './components/ProfileDialog';
import BackgroundDialog from './components/BackgroundDialog';
import FeedbackDialog from './components/FeedbackDialog';
import MessagesPage from './pages/MessagesPage';
import LoginPage from './pages/LoginPage';
import ChatPage from './pages/ChatPage';
import SummaryPage from './pages/SummaryPage';
import PrdPage from './pages/PrdPage';
import TicketsPage from './pages/TicketsPage';
import BuildPage from './pages/BuildPage';
import ProjectPage from './pages/ProjectPage';
import WizardPage from './pages/WizardPage';
import TaskPage from './pages/TaskPage';
import QaPage from './pages/QaPage';

const STEPS = [
  { labelKey: 'step1', phase: 'newProject' },
  { labelKey: 'step2', phase: 'chat' },
  { labelKey: 'step3', phase: 'summary' },
  { labelKey: 'step4', phase: 'prd' },
  { labelKey: 'step5', phase: 'build' },
];

// 显示向导步骤条的页面（流程内）：新建向导 / 对话 / 需求书 / 摘要 / 构建；
// 首页（项目管理中心）与独立二级页（tickets 我的工单 / messages 消息中心）不显示
const STEPPER_PHASES = ['newProject', 'chat', 'prd', 'summary', 'build'];

/** 自定义步骤圆点：当前=主色渐变+光晕；已完成=主色+对勾；未到=浅灰圆 */
function WizardStepIcon({ active, completed, icon }) {
  const theme = useTheme();
  const dark = theme.palette.mode === 'dark';
  const base = {
    width: 34, height: 34, borderRadius: '50%',
    display: 'flex', alignItems: 'center', justifyContent: 'center',
    fontSize: 14, fontWeight: 700,
    transition: 'all 0.25s ease',
  };
  if (completed) {
    return (
      <Box sx={{ ...base, bgcolor: 'primary.main', color: '#fff' }}>
        <CheckRoundedIcon sx={{ fontSize: 18 }} />
      </Box>
    );
  }
  if (active) {
    return (
      <Box sx={{
        ...base,
        color: '#fff',
        background: `linear-gradient(135deg, ${theme.palette.primary.main} 0%, ${theme.palette.primary.light} 100%)`,
        boxShadow: dark
          ? '0 0 0 5px rgba(255,102,51,0.18), 0 4px 14px rgba(255,102,51,0.45)'
          : '0 0 0 5px rgba(255,102,51,0.14), 0 4px 14px rgba(255,102,51,0.35)',
      }}>
        {icon}
      </Box>
    );
  }
  return (
    <Box sx={{
      ...base,
      bgcolor: dark ? '#2A2F38' : '#EEF1F5',
      color: dark ? '#6B7280' : '#98A2B3',
      border: '1px solid', borderColor: dark ? '#343A45' : 'transparent',
    }}>
      {icon}
    </Box>
  );
}

/** 向导进度条：胶囊卡 + 自定义圆点 + 分段着色连接线 */
function WizardStepper({ activeStep }) {
  const t = useT();
  const theme = useTheme();
  const dark = theme.palette.mode === 'dark';
  const doneColor = theme.palette.primary.main;
  const todoColor = dark ? '#343A45' : '#E5E9F0';
  return (
    <Box sx={{
      mb: 3.5, maxWidth: 900, mx: 'auto',
      bgcolor: dark ? 'background.paper' : '#FFFFFF',
      border: '1px solid', borderColor: dark ? '#2E333D' : '#E8ECF2',
      borderRadius: '999px', px: { xs: 2, md: 4 }, py: 2,
      boxShadow: dark ? 'none' : '0 6px 20px rgba(31,41,55,0.06)',
    }}>
      <Stepper activeStep={activeStep} alternativeLabel connector={undefined} sx={{
        '& .MuiStepConnector-root': { top: 17 },
        '& .MuiStepConnector-line': {
          height: 3, borderRadius: 3, borderColor: 'transparent',
          backgroundColor: todoColor,
        },
        '& .MuiStepConnector-root.Mui-completed .MuiStepConnector-line': {
          backgroundColor: doneColor,
        },
        '& .MuiStepConnector-root.Mui-active .MuiStepConnector-line': {
          backgroundColor: doneColor,
        },
      }}>
        {STEPS.map((s) => (
          <Step key={s.labelKey}>
            <StepLabel StepIconComponent={WizardStepIcon} sx={{
              '& .MuiStepLabel-label': {
                mt: 1, fontSize: 13, fontWeight: 500,
                color: dark ? '#9CA3AF' : '#98A2B3',
              },
              '& .MuiStepLabel-label.Mui-active': {
                fontWeight: 700, color: dark ? '#F3F4F6' : '#1F2937',
              },
              '& .MuiStepLabel-label.Mui-completed': {
                fontWeight: 600, color: dark ? '#C7CBD1' : '#4B5563',
              },
            }}>{t(s.labelKey)}</StepLabel>
          </Step>
        ))}
      </Stepper>
    </Box>
  );
}

export default function App({ mode = 'light', onToggleMode }) {
  const t = useT();
  const dark = mode === 'dark';
  // 登录落地：进首页「项目管理中心」（三栏：我的项目 / 版本 / 版本详情；风格2，2026-10-06 替换原向导首屏）
  // 当前页面：**URL hash 优先**（刷新保持 + 可深链分享），localStorage 兜底（兼容旧会话）。
  // ⚠️ 只恢复「打开即能复原」的页面：向导流程内部页（chat/prd/summary/task）依赖中间状态，
  //    裸恢复会白屏 → 白名单过滤后回首页。
  const RESTORABLE_PHASES = ['wizard', 'newProject', 'tickets', 'messages'];
  const initialRouteRef = useRef(null);
  if (initialRouteRef.current === null) initialRouteRef.current = readInitialRoute();
  const initialRoute = initialRouteRef.current;
  const [phase, setPhase] = useState(() => {
    const loggedIn = !!getStoredUser();
    if (!loggedIn) return 'wizard';
    if (RESTORABLE_PHASES.includes(initialRoute.name)) return initialRoute.name;
    if ((initialRoute.name === 'build' || initialRoute.name === 'qa') && initialRoute.taskId) return initialRoute.name;
    try {
      const saved = localStorage.getItem('jai_app_phase');
      return RESTORABLE_PHASES.includes(saved) ? saved : 'wizard';
    } catch { return 'wizard'; }
  });
  const [wizard, setWizard] = useState(null);       // 向导数据
  const [seedType, setSeedType] = useState(null);   // 新建向导：首页选中并带过来的工作流（有它则直接落在第 2 步）
  const [sessionId, setSessionId] = useState(null); // 对话会话
  const [answerJson, setAnswerJson] = useState(null); // 收敛后的答案字典
  const [summaryView, setSummaryView] = useState(null); // AI 出题模式：按 Skill 生成的摘要结构（null = 固定格式）
  const [summaryError, setSummaryError] = useState(null); // 步骤 3：AI 摘要生成失败（连接中断）→ 就地报错 + 重试，不兜底
  const lastEditsRef = useRef({});                        // 步骤 4 重试用：记住摘要页提交的编辑参数
  const [prdData, setPrdData] = useState(null);     // { prd, userFacingText }
  const [confirmInfo, setConfirmInfo] = useState(null); // 确认锁定结果
  const [buildTaskId, setBuildTaskId] = useState(() => (initialRoute.name === 'build' ? initialRoute.taskId : null)); // 开发任务 ID（A5）
  const [deepLinkQaId, setDeepLinkQaId] = useState(() => (initialRoute.name === 'qa' ? initialRoute.taskId : null)); // 深链直达的问答项目 id（用于反查填充 wizard）
  const [error, setError] = useState(null);
  const [chatSeq, setChatSeq] = useState(0);        // 对话页重置令牌
  // 登录态（强制登录：未登录只显示登录/注册页）
  const [user, setUser] = useState(getStoredUser());
  const [userMenu, setUserMenu] = useState(null);
  const [storage, setStorage] = useState(null); // 空间占用（头像菜单进度条；打开菜单时拉取）
  const [langAnchor, setLangAnchor] = useState(null); // 语言切换菜单锚点
  // 品牌配置（公开接口）：加载 + 标签页标题/favicon 生效，由公共层 hook 统一处理
  const { brand, setBrand } = useBrand({ fetchBrand: api.brand, prefix: 'app', defaultTitle: 'pickai.work' });
  // API Key 提醒弹窗（2026-10-15 用户口径优化）：
  //   ① 不再在登录回调里「立即弹」——改为**登录完成后**统一判断（见下方 useEffect，延迟 600ms 等首屏/上推动画结束）；
  //   ② 判定只看**是否已配置**（`apiKeyMasked` 有值即已配置），**不校验连通性、不要求 apiKeyVerified**
  //      —— 原先用 `!apiKeyVerified` 会把「已配置但未验证」的历史/代开账号也当成未配置；
  //   ③ 弹窗为**提醒**性质且**必带取消按钮**（取消后本次会话不再自动弹，仍可从头像菜单主动打开）。
  const [byokOpen, setByokOpen] = useState(false);
  const [byokMode, setByokMode] = useState('notice'); // notice=未配置提醒 manage=主动管理 gate=强制绑定（保留能力）
  const [byokNoticeShown, setByokNoticeShown] = useState(false); // 本次登录会话是否已自动弹过提醒（弹过即不再自动弹）
  const [profileOpen, setProfileOpen] = useState(false); // 个人中心（头像管理）
  const [bgOpen, setBgOpen] = useState(false);           // 界面背景设置
  const [fbOpen, setFbOpen] = useState(false);           // 提工单（反馈弹窗）
  const [ticketUnread, setTicketUnread] = useState(false); // 我的工单有未读回复 → 顶栏图标变橙
  const [announceUnread, setAnnounceUnread] = useState(0); // 未读公告数（消息中心红点）
  // 首页「新建项目」的工作流刷新令牌（每次点击递增 → WizardPage 重拉 meta）。
  // ⚠️ 必须与其它 hooks 一起放在**未登录 early return 之前**：放到后面会导致登录/登出时
  //    hooks 数量不一致（React 报 "Rendered fewer hooks than expected"，2026-10-08 修复）
  const [wfRefreshTick, setWfRefreshTick] = useState(0);

  // 打开头像菜单时拉取空间占用（R-2）。失败静默：拿不到就不显示该项，不影响菜单其它功能。
  const openUserMenu = async (e) => {
    setUserMenu(e.currentTarget);
    try {
      const r = await api.storage();
      if (r && r.ok) setStorage(r);
    } catch { /* 静默：进度条非关键功能 */ }
  };
  // 空间占用百分比（quotaBytes = 0 表示不限，不显示进度条）
  const storagePct = storage && storage.quotaBytes > 0
    ? Math.min(100, Math.round((storage.usedBytes / storage.quotaBytes) * 100))
    : 0;

  // API 信息「是否已配置」（2026-10-15 用户口径）：
  //   **只看有没有配置**（后端 publicUser 的 apiKeyMasked 非空 = 已存 Key），
  //   **不做连通性验证、不要求 apiKeyVerified** —— 因此弹窗前不会发起任何网络请求。
  const isByokConfigured = (u) => !!(u && u.apiKeyMasked);

  /** 应用账号记住的语言（2026-10-04）：与本地不同才切换（服务端异常时保持本地） */
  const applyAccountLang = (u) => {
    if (u && u.lang && u.lang !== getLang()) setLang(u.lang);
  };

  // 登录上推动画（公共层 hook）：pre = 主界面垫到视口下方 + 登录页覆盖其上；run = 两页一起上移
  const { pushPhase, enterWithPush } = usePushTransition();

  // 登录 / 注册成功的落地动作：**只完成登录本身，不在这里弹窗**。
  // 未配置提醒统一交给下方 useEffect 在「登录完成后」判断并弹出（时机/条件见该处注释）。
  const finishAuth = (u) => {
    setUser(u);
    setAuthOpen(false);
    applyAccountLang(u); // 登录即用该账号记住的语言
    setByokNoticeShown(false); // 重新登录 / 换账号 → 提醒重新计一次
    setPhase('wizard'); // 登录后第一页 = 向导「今天想做点什么？」
  };

  // 工作台标签已随风格2 首页下线（项目管理中心自带项目列表）：此处不再有标签切换逻辑

  const handleAuthed = (u) => enterWithPush(() => finishAuth(u));

  // 刷新登录态（拿最新 BYOK 状态；token 失效 → 清除登录态回登录页）
  useEffect(() => {
    if (!user) return undefined;
    let alive = true;
    api.me()
      .then((r) => {
        if (!alive || !r?.user) return;
        setUser(r.user);
        applyAccountLang(r.user); // 刷新时以账号语言为准
        // 未配置 API 信息的提醒不在这里弹：统一走下方 useEffect（刷新页面与登录共用同一时机）
      })
      .catch((e) => {
        if (!alive) return;
        // 只有 401（token 真失效）才清除登录态；网络错误 / server 重启间隙（无 status 或 5xx）
        // 不能误判为未登录——否则一次请求失败就把用户登出（踩坑：server 重启间隙 me() 失败被误登出）
        if (e?.status === 401) {
          clearAuth();
          setUser(null);
        }
      });
    return () => { alive = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  /**
   * 「未配置 API 信息」提醒弹窗 —— 统一的触发时机（2026-10-15 用户口径）。
   *
   * 触发时机：**登录完成之后**，且上推动画结束（pushPhase === 'idle'）再延迟 400ms 弹出
   *   —— 保证主界面已落定、不与登录动画/首屏渲染抢焦点；刷新页面（已登录）走同一时机。
   * 判断条件：`user.apiKeyMasked` 为空 = 未配置 → 弹；**不做任何连通性校验、不要求已验证**。
   * 只弹一次：本次登录会话内弹过（byokNoticeShown）就不再自动弹 —— 避免用户改头像/背景等
   *   操作触发 user 刷新时被反复打扰；关闭弹窗后仍可从头像菜单的「API Key」入口主动打开。
   */
  useEffect(() => {
    if (!user || byokNoticeShown) return undefined;
    if (isByokConfigured(user)) return undefined;
    if (pushPhase !== 'idle') return undefined;
    const timer = setTimeout(() => {
      setByokNoticeShown(true);
      setByokMode('notice');
      setByokOpen(true);
    }, 400);
    return () => clearTimeout(timer);
  }, [user, pushPhase, byokNoticeShown]); // eslint-disable-line react-hooks/exhaustive-deps

  // 我的工单：是否有未读的管理员回复（顶栏「我的工单」图标变橙）。
  // 依赖 phase —— 进过工单页（会标记已读）再回来时重新拉，橙点随即消失。
  const pullTicketUnread = () => api.myTickets()
    .then((r) => setTicketUnread((r.tickets || []).some((x) => x.unread)))
    .catch(() => { /* 失败不打扰，保持现状 */ });
  const pullAnnounceUnread = () => api.myAnnouncements()
    .then((r) => setAnnounceUnread(r.unread || 0))
    .catch(() => { /* 失败不打扰 */ });
  useEffect(() => {
    if (!user) return undefined;
    pullTicketUnread();
    pullAnnounceUnread();
    // SSE 已实时推送，这里 60s 兜底轮询（页面隐藏时暂停）
    const timer = setInterval(() => { if (!document.hidden) { pullTicketUnread(); pullAnnounceUnread(); } }, 60000);
    return () => clearInterval(timer);
  }, [user, phase]); // eslint-disable-line react-hooks/exhaustive-deps

  // 记住当前页面（刷新后停留在同一页）——localStorage 兜底；URL hash 为主（见下）
  useEffect(() => {
    try { localStorage.setItem('jai_app_phase', phase); } catch { /* 忽略存储异常 */ }
  }, [phase]);

  // URL 同步：当前页面 / 任务变化 → 写 hash。
  // 用 replaceState（不新增历史条目、不触发 hashchange），因此不会与下面的 hashchange 形成循环。
  useEffect(() => {
    if (!user) return;
    const tid = phase === 'build' ? buildTaskId : (phase === 'qa' ? (wizard?.taskId || deepLinkQaId) : null);
    writeHash(phase, tid);
  }, [phase, buildTaskId, wizard, deepLinkQaId, user]);

  // 浏览器前进 / 后退 / 手改地址栏 → 同步页面状态
  useHashChange((r) => {
    if (RESTORABLE_PHASES.includes(r.name)) { setPhase(r.name); return; }
    if (r.name === 'build' && r.taskId) { setBuildTaskId(r.taskId); setPhase('build'); return; }
    if (r.name === 'qa' && r.taskId) { setDeepLinkQaId(r.taskId); setPhase('qa'); }
  });

  // 深链直达问答项目（或刷新 qa 页）：wizard 为空 → 用任务列表反查填充 QaPage 需要的显示字段
  useEffect(() => {
    if (phase !== 'qa' || wizard || !deepLinkQaId) return;
    api.myTasks().then((r) => {
      const row = (r.tasks || []).find((x) => x.taskId === deepLinkQaId);
      if (!row) return;
      setWizard({
        taskId: row.taskId,
        project_name: row.projectName,
        description: row.description,
        type: row.type || row.mode,
        typeName: row.typeName || row.type,
      });
    }).catch(() => { /* 反查失败：QaPage 自身有兜底文案，不阻断 */ });
  }, [phase, wizard, deepLinkQaId]);

  // SSE：工单事件实时到达 → 刷新未读橙点 + 广播给工单页
  useEventStream({
    getToken: api.getToken,
    enabled: !!user,
    onEvent: (data) => {
      if (!data) return;
      if (data.type === 'ticket') {
        pullTicketUnread();
        window.dispatchEvent(new CustomEvent('jai:ticket', { detail: data }));
      } else if (data.type === 'announcement') {
        pullAnnounceUnread();
        window.dispatchEvent(new CustomEvent('jai:announcement', { detail: data }));
      } else if (data.type === 'workflows') {
        // 中台改了工作流（改名/顺序/封面/上下架等）→ 广播：向导与首页卡片自动刷新，不用手动刷新页面
        window.dispatchEvent(new CustomEvent('jai:workflows', { detail: data }));
      }
    },
  });

  // 清空「一轮流程」的中间产物（开始新一轮 / 重新开始 / 退出登录时调用）
  // ⚠️ confirmInfo 必须清：它是 PrdPage 判定「已锁定」的唯一依据，
  //    残留会把上一轮的锁定信息串到本轮 PRD 页（B-125：新项目名 + 旧版本号）。
  const clearFlowArtifacts = () => {
    setSessionId(null);
    setAnswerJson(null);
    setSummaryView(null);
    setSummaryError(null);
    setPrdData(null);
    setConfirmInfo(null);
    setBuildTaskId(null);
    setError(null);
    setChatSeq((n) => n + 1);
  };

  const handleLogout = () => {
    clearAuth(); // 内含工单状态筛选记忆的清理（退出登录 → 下次进来回到「未读」）
    clearFlowArtifacts(); // 防串号：下一个登录者不该看到上一位的流程残留
    setWizard(null);
    setSeedType(null);
    setUser(null);
    setPhase('wizard'); // 页面复位：防下一个登录者落到上一位停留的页面（与 clearFlowArtifacts 同意图）
    setUserMenu(null);
    setByokOpen(false);
    setByokMode('notice');     // 下一位登录者从「未配置提醒」态开始
    setByokNoticeShown(false); // 提醒重新计一次
  };

  // 绑定成功（manage：关闭弹窗回主界面）
  const handleByokSaved = (u) => { setUser(u); };
  // 关闭弹窗：notice（即「稍后再说」取消）→ 仅关闭，不阻断使用、也不再自动弹；
  // 用户仍可随时从头像菜单的「API Key」入口主动打开（那是 manage 模式）。
  const handleByokClose = () => { setByokOpen(false); };

  // 强制登录（2026-10-04 起无游客模式）：未登录 → 登录/注册页
  // 上推动画期间（pre/run）主界面已渲染、登录页以 overlay 形式覆盖，故仅 idle 时走登录页分支
  if (!user && pushPhase === 'idle') {
    return <LoginPage brand={brand} onLogin={handleAuthed} mode={mode} onToggleMode={onToggleMode} />;
  }

  const stepIndex = STEPS.findIndex((s) => s.phase === phase);
  const activeStep = stepIndex === -1 ? STEPS.length - 1 : stepIndex;

  // 界面背景：用户自定义 > 中台默认背景（未自定义时用中台默认，都没有则纯主题色）
  // 背景图：用户明确选「不使用」（bgNone）→ 无背景；否则 自定义 > 平台默认
  const bgImage = user?.bgNone ? null : ((user && user.backgroundUrl) || brand?.app_default_bg || null);
  // 背景透明度：自定义背景用个人设置（缺省 15%），平台默认背景用中台配置（缺省 50%）
  const bgOpacity = (() => {
    if (user?.backgroundUrl && user?.bgOpacity != null && user.bgOpacity !== '') {
      const p = Number(user.bgOpacity);
      if (Number.isFinite(p)) return Math.min(1, Math.max(0, p / 100));
      return 0.15;
    }
    const raw = brand?.app_default_bg_opacity;
    if (raw == null || raw === '') return 0.5;
    const n = Number(raw);
    if (!Number.isFinite(n)) return 0.5;
    return Math.min(1, Math.max(0, n / 100));
  })();

  // 0-100 的配置值 → 0-1 的 alpha（空/非法 = 缺省值）
  const toAlpha = (raw, def) => {
    if (raw == null || raw === '') return def;
    const n = Number(raw);
    return Number.isFinite(n) ? Math.min(1, Math.max(0, n / 100)) : def;
  };

  // 首页三栏底色的不透明度：用户在「界面背景」里自调，空 = 1（不透明，默认）
  const barAlpha = toAlpha(user?.barOpacity, 1);   // 左栏「我的项目」
  const versAlpha = toAlpha(user?.versOpacity, 1); // 中栏「版本」
  const detailAlpha = toAlpha(user?.detailOpacity, 1); // 右栏「版本详情 / 新建表单」

  // 开始新一轮（新建项目 / 继续迭代 / 开启新一轮问答）：先清上一轮产物，再带上本轮向导数据进对应外壳
  const startChat = (w) => {
    clearFlowArtifacts();
    setWizard(w);
    // v4 工作形态分流：项目型走原有向导流程；单次任务型进任务页；问答型进问答页
    const flow = w?.flow || 'full';
    if (flow === 'answer') {
      // 问答型：创建/迭代问答项目 → 带 taskId 进问答页（聊天记录挂项目，按版本区分）
      api.createQaProject({
        mode: w.type,
        project_name: w.project_name || w.projectName || '',
        description: w.description || '',
        type_name: w.typeName || w.type_name || '',
        iterateOf: w.iterateOf || null,
      }).then((r) => {
        if (!r.ok) { setError(r.error || '创建失败'); return; }
        setWizard({ ...w, taskId: r.taskId, version: r.version });
        setPhase('qa');
      }).catch((e) => setError(e.message));
      return;
    }
    if (flow === 'result') { setPhase('task'); return; }
    setPhase('chat');
  };

  // 项目详情 → 进入问答（问答型项目；newRound=true 先创建新版本）
  const openQa = (row, newRound = false) => {
    const doOpen = (taskId) => {
      setWizard({
        type: row.mode, typeName: row.typeName || row.mode,
        project_name: row.projectName, description: row.description || '',
        taskId, flow: 'answer',
        nickname: user?.username || '',
      });
      setPhase('qa');
    };
    if (!newRound) { doOpen(row.taskId); return; }
    api.createQaProject({
      mode: row.mode || row.type, project_name: row.projectName,
      description: row.description || '', iterateOf: row.taskId,
    }).then((r) => {
      if (!r.ok) { setError(r.error || '创建失败'); return; }
      doOpen(r.taskId);
    }).catch((e) => setError(e.message));
  };

  // 首页 → 新建项目向导（风格1 流程 UI）：带上用户点的那张工作流卡片，直接落在向导第 2 步
  const startNewProject = (tp) => {
    setSeedType(tp || null);
    setWfRefreshTick((v) => v + 1);
    setPhase('newProject');
  };

  // 项目详情 → 查看开发进度（进行中/待验收的任务）
  const openProjectBuild = (taskId) => { setBuildTaskId(taskId); setPhase('build'); };

  // 项目详情 → 继续迭代：统一走中台「继续迭代」工作流（mode=iterate）。
  // 原项目名 / 类型 / 需求基线由服务端按 iterateOf 注入，本轮只问「这一轮改什么」；
  // 用户在弹窗里撰写或上传的需求随会话携带（docText），服务端会直接当作本轮改动答案。
  const startIterate = (row, request, attach) => {
    // 问答型项目：首页中栏「＋（开启新一轮对话）」已由 ProjectPage 就地处理
    // （建新版本后留在首页并直接定位，见 ProjectPage#newQaRound），正常不会再走到这里；
    // 保留此分支作兜底：万一从别处调用，仍按「原项目工作流 mode」建新版本并进问答页。
    if (row.flow === 'answer') {
      // ⚠️ type 必须传**原项目的工作流 mode**，不能传 'iterate'：
      //    /api/qa/project 会校验该 mode 的形态必须是 answer，传 'iterate' 必被判「该工作流不是问答型」。
      //    /api/my/tasks 已下发 mode（见 index.cjs 注释「问答型开启新一轮对话建新版本要用」）。
      startChat({
        type: row.mode || row.type, typeName: row.typeName || row.mode || row.type,
        flow: 'answer',
        project_name: row.projectName, description: row.description || '',
        iterateOf: row.taskId, nickname: user?.username || '',
      });
      return;
    }
    const text = String(request || '').trim();
    const attachText = String(attach || '').trim();
    // 修改说明（text）与「新一轮需求附件」（attachText）合并为单通道 docText —— 服务端只认 doc_text 这一条；
    // 附件已在前端以「=== 附件 N：名字 ===」分段标注，模型侧仍能区分来源。
    const docText = [text, attachText].filter(Boolean).join('\n\n');
    // 单次任务型（flow=result）：增加版本**仍走单次任务型流程** —— 重新提交输入后直接出结果，
    // 不套「继续迭代」（iterate）那套多轮需求对话。同名即自动递增版本（computeVersion 按项目名计数），
    // 无需 iterate 注入原基线；服务端 /api/session 对带 iterateOf 的续版豁免重名拦截。
    if (row.flow === 'result') {
      startChat({
        type: row.mode || row.type,
        typeName: row.typeName || row.mode || row.type,
        flow: 'result',
        template_id: row.templateId || null,
        project_name: row.projectName,
        description: row.description || '',
        iterateOf: row.taskId,
        ...(docText ? { docText, docName: t('proj_request_doc') } : {}),
        nickname: user?.username || '',
      });
      return;
    }
    startChat({
      type: 'iterate',
      typeName: t('proj_iterate'),
      template_id: row.templateId || null,
      project_name: row.projectName,
      description: row.description || '',
      iterateOf: row.taskId,
      ...(docText ? { docText, docName: t('proj_request_doc') } : {}),
      nickname: user?.username || '',
    });
  };

  // 对话收敛 → 进摘要（AI 出题模式携带按 Skill 生成的自定义摘要结构，null = 固定格式）
  // summaryError 非空 = 模型连接中断、摘要没生成出来 → 摘要页就地报错 + 重试，不展示任何兜底
  const onChatDone = (json, sid, summaryView = null, summaryError = null) => {
    setAnswerJson(json);
    setSummaryView(summaryView);
    setSummaryError(summaryError);
    setSessionId(sid);
    setPhase('summary');
  };

  // 摘要提交 → 生成 PRD
  const onSummaryNext = async (edits) => {
    setError(null);
    lastEditsRef.current = edits || {};
    try {
      const res = await api.generatePrd(sessionId, edits);
      if (!res.ok) throw new Error(res.errors ? `需求书生成校验未通过：${res.errors.join('；')}` : '需求书生成失败');
      setPrdData(res);
      // 刚重新生成的需求书尚未确认：清掉上一轮的锁定态，否则第 4 步会直接显示「已锁定」而看不到需求书
      setConfirmInfo(null);
      setBuildTaskId(null);
      setSummaryError(null);
      setPhase('prd');
    } catch (e) {
      setError(e.message);
    }
  };

  // 步骤 3 断线重试：重新生成 AI 需求摘要（留在当前页，不跳步、不兜底）
  const retrySummary = async () => {
    setError(null);
    try {
      const r = await api.regenerateSummary(sessionId);
      if (!r.ok) throw new Error(r.error || '重新生成摘要失败');
      setSummaryView(r.summaryView);
      setSummaryError(null);
    } catch (e) {
      setError(e.message); // 仍失败则保持错误态，用户可再次点重试
    }
  };

  // 步骤 4 断线重试：用上次的编辑参数重新生成需求书（模型恢复后即可继续确认）
  const retryPrd = async () => {
    await onSummaryNext(lastEditsRef.current);
  };

  // PRD 确认（关键点①）→ 锁定 + 启动开发任务 → 跳 A5 进度页
  const onPrdConfirm = async () => {
    setError(null);
    try {
      const res = await api.confirmPrd(sessionId);
      if (!res.ok) throw new Error(res.error || '需求确认失败');
      setConfirmInfo(res);
      // 确认后立即启动 build 任务
      const b = await api.startBuild(sessionId);
      if (!b.ok) throw new Error(b.error || '启动开发失败');
      setBuildTaskId(b.taskId);
      setPhase('build');
    } catch (e) {
      setError(e.message);
      // 锁定成功但启动开发失败：回滚锁定视图，让用户看到需求书并能重试
      // （/api/prd/confirm 幂等：已锁定的 PRD 重复确认直接返回既有版本，不会重复打戳）
      setConfirmInfo(null);
    }
  };

  // 重新开始 / 返回首页：回首页「项目管理中心」（新建项目走左栏加号，或点首页右栏空态按钮）
  // ⚠️ 必须显式 setPhase('wizard')：否则 phase 仍停在 'build'，而 buildTaskId 已被清空，
  //    BuildPage 会拿 null 去轮询 /api/build/:id → 报「任务不存在」（B-124）
  const restart = () => {
    clearFlowArtifacts();
    setWizard(null);
    setSeedType(null);
    setPhase('wizard'); // 回首页即项目管理中心：刚跑完的项目/新版本会立刻出现在列表里
  };

  return (
    <Box sx={{
      minHeight: '100vh', bgcolor: 'background.default', position: 'relative', zIndex: 0,
      ...pushTransform(pushPhase),
      // 背景图经 ::before 叠加层渲染（zIndex:-1 = 垫在内容之下、主题底色之上），透明度由中台品牌管理统一配置
      ...(bgImage ? {
        '&::before': {
          content: '""', position: 'absolute', inset: 0, zIndex: -1, pointerEvents: 'none',
          backgroundImage: `url(${bgImage})`, backgroundSize: 'cover', backgroundPosition: 'center',
          opacity: bgOpacity,
        },
      } : {}),
    }}>
      {/* position="sticky"：页面纵向滚动时顶栏固定在视口顶部（不脱离文档流，无需给内容补 padding）。
          祖先链上没有任何 overflow 非 visible 的容器，且 body 是滚动容器，故 sticky 正常生效。 */}
      <AppBar position="sticky" color="transparent" elevation={0} sx={{ borderBottom: '1px solid', borderColor: 'divider', bgcolor: 'background.paper' }}>
        <Toolbar sx={{ px: { xs: 2, md: 4 } }}>
          <Box sx={{ display: 'flex', alignItems: 'baseline', gap: 1 }}>
            <Box component="img" src={brand?.app_logo || '/api/uploads/logo.png'} alt="logo"
              sx={{ width: 26, height: 26, borderRadius: '8px', objectFit: 'contain', alignSelf: 'center' }} />
            <Typography variant="h6" component="span" sx={{ color: 'primary.main', fontWeight: 800, letterSpacing: '-0.5px' }}>
              {brand?.app_page_title || 'pickai.work'}
            </Typography>
            <Typography variant="body2" component="span" sx={{ color: 'text.secondary' }}>
              {brand?.app_slogan || '不写一行代码，把你的想法交付成私有部署的软件'}
            </Typography>
          </Box>
          <Box sx={{ flex: 1 }} />
          {!!user && (
            <>
              <Tooltip title={t('menu_messages')}>
                <IconButton size="small" sx={{ mr: 0.5 }} data-jai-messages onClick={() => setPhase('messages')}>
                  {/* 未读（公告 + 工单回复）→ 角标数字；无未读时普通图标 */}
                  <Badge
                    color="warning"
                    badgeContent={announceUnread + (ticketUnread ? 1 : 0)}
                    invisible={announceUnread === 0 && !ticketUnread}
                    max={99}
                  >
                    <NotificationsOutlinedIcon fontSize="small" />
                  </Badge>
                </IconButton>
              </Tooltip>
              <Tooltip title={t('menu_my_tickets')}>
                <IconButton size="small" sx={{ mr: 0.5 }} data-jai-my-tickets onClick={() => setPhase('tickets')}>
                  {/* 有未读的管理员回复 → 橙色提醒 */}
                  <ReceiptLongOutlinedIcon
                    fontSize="small"
                    sx={{ color: ticketUnread ? 'warning.main' : 'inherit' }}
                  />
                </IconButton>
              </Tooltip>
            </>
          )}
          <Tooltip title={t('lang_title')}>
            <IconButton size="small" sx={{ mr: 0.5 }} onClick={(e) => setLangAnchor(e.currentTarget)}>
              <LanguageOutlinedIcon fontSize="small" />
            </IconButton>
          </Tooltip>
          <LangMenu
            anchorEl={langAnchor} open={!!langAnchor} onClose={() => setLangAnchor(null)}
            onChanged={(code) => {
              api.saveLang(code).catch(() => { /* 保存失败不影响本地切换 */ });
              setUser((u) => (u ? { ...u, lang: code } : u)); // 同步本地快照，避免下次 me 回退
            }}
          />
          <Tooltip title={mode === 'light' ? t('theme_to_dark') : t('theme_to_light')}>
            <IconButton size="small" sx={{ mr: 0.5 }} onClick={onToggleMode}>
              {mode === 'light' ? <DarkModeOutlinedIcon fontSize="small" /> : <LightModeOutlinedIcon fontSize="small" />}
            </IconButton>
          </Tooltip>
          {/* ⚠️ 这里必须包 `!!user`：未登录 / 退出登录后 user 为 null，而下面直接读 user.nickname
              会抛 "Cannot read properties of null (reading 'username')"（2026-10-05 用户报障，条件被误删） */}
          {!!user && (
            <>
              <IconButton onClick={openUserMenu}>
                <UserAvatar user={user} size={30} fontSize={14} name={user.username || '友'} sx={{ fontWeight: 400 }} />
              </IconButton>
              <Menu anchorEl={userMenu} open={!!userMenu} onClose={() => setUserMenu(null)}>
                <MenuItem disabled sx={{ minWidth: 160 }}>
                  {user.username}
                </MenuItem>
                {/* 空间使用情况（R-2 配额可视化）：打开菜单时拉取；拿不到数据则不显示本块 */}
                {storage && (
                  <Box sx={{ px: 2, pt: 0.5, pb: 1.25, minWidth: 240 }}>
                    <Box sx={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 2 }}>
                      <Typography variant="caption" color="text.secondary">{t('storage_title')}</Typography>
                      <Typography variant="caption" color="text.secondary">
                        {storage.quotaBytes > 0
                          ? t('storage_used_of', { used: fmtSize(storage.usedBytes), total: fmtSize(storage.quotaBytes) })
                          : t('storage_used_only', { size: fmtSize(storage.usedBytes) })}
                      </Typography>
                    </Box>
                    {storage.quotaBytes > 0 && (
                      <LinearProgress
                        variant="determinate"
                        value={storagePct}
                        color={storagePct >= 90 ? 'error' : storagePct >= 70 ? 'warning' : 'primary'}
                        sx={{ mt: 0.75, height: 6, borderRadius: 3, bgcolor: 'action.hover' }}
                      />
                    )}
                    <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>
                      {storage.quotaBytes > 0
                        ? t('storage_free', { size: fmtSize(Math.max(0, storage.quotaBytes - storage.usedBytes)) })
                        : t('storage_hint_ttl', { hours: storage.ttlHours })}
                    </Typography>
                  </Box>
                )}
                {storage && <Divider sx={{ my: 0.5 }} />}
                <MenuItem onClick={() => { setUserMenu(null); setProfileOpen(true); }}>
                  <ListItemIcon><ManageAccountsOutlinedIcon fontSize="small" /></ListItemIcon>
                  {t('profile_title')}
                </MenuItem>
                <MenuItem onClick={() => { setUserMenu(null); setBgOpen(true); }}>
                  <ListItemIcon><WallpaperRoundedIcon fontSize="small" /></ListItemIcon>
                  {t('menu_bg')}
                </MenuItem>
                {/* API Key 入口**常驻**（不再只在 byokRequired 时出现）：
                    已配置 → 显示脱敏 Key 便于核对；未配置 → 显示「绑定 API Key」。
                    口径与提醒弹窗一致：**只看是否已配置（apiKeyMasked），不看 apiKeyVerified**。 */}
                <MenuItem onClick={() => { setUserMenu(null); setByokMode('manage'); setByokOpen(true); }}>
                  <ListItemIcon><VpnKeyOutlinedIcon fontSize="small" /></ListItemIcon>
                  {user.apiKeyMasked ? `API Key：${user.apiKeyMasked}` : t('bind_api_key')}
                </MenuItem>
                <MenuItem onClick={handleLogout}>
                  <LogoutIcon fontSize="small" sx={{ mr: 1 }} />{t('logout')}
                </MenuItem>
              </Menu>
            </>
          )}
        </Toolbar>
      </AppBar>

      <Container maxWidth="lg" sx={{ py: { xs: 2, md: 3 } }}>
        {/* 全局错误条：固定放在页面最上方（顶栏之下、内容之前）。
            放到内容之后会随页面高度沉到最底部 —— 首页三栏是整屏高，错误提示就跑出视野了。 */}
        {error && (
          <Alert severity="error" sx={{ maxWidth: 900, mx: 'auto', mb: 2 }} onClose={() => setError(null)}>
            {error}
          </Alert>
        )}

        {/* 步骤条只在「向导流程内」显示（白名单，避免新增独立页时误显示） */}
        {STEPPER_PHASES.includes(phase) && <WizardStepper activeStep={activeStep} />}

        {phase === 'tickets' && <TicketsPage onBack={() => setPhase('wizard')} onFeedback={() => setFbOpen(true)} brand={brand} user={user}
          onPrefs={(patch) => setUser((u) => (u ? { ...u, prefs: { ...(u.prefs || {}), ...patch } } : u))} />}
        {phase === 'messages' && <MessagesPage onBack={() => setPhase('wizard')} onGoTickets={() => setPhase('tickets')} />}

        {/* 首页：项目管理中心（风格2 · 三栏）。原向导首屏「今天想做点什么？」+「我的项目」卡片网格
            已由本页统一承载：新建项目 = 左栏加号 / 右栏空态按钮，项目与版本在左右栏联动查看 */}
        {phase === 'wizard' && (
          <ProjectPage
            user={user}
            brand={brand}
            barOpacity={barAlpha}
            versOpacity={versAlpha}
            detailOpacity={detailAlpha}
            onIterate={startIterate}
            onOpenQa={openQa}
            onOpenBuild={openProjectBuild}
            onPickType={startNewProject}
            onFeedback={() => setFbOpen(true)}
          />
        )}

        {/* 新建项目向导（风格1 流程 UI）：从首页的工作流卡片进来，带 seedType 直接落在第 2 步；
            之后的对话 / 摘要 / 需求书 / 构建也都是风格1 这套页面 */}
        {phase === 'newProject' && (
          <WizardPage
            user={user}
            seedType={seedType}
            refreshKey={wfRefreshTick}
            onStart={startChat}
            onBack={() => { setSeedType(null); setPhase('wizard'); }}
          />
        )}

        {phase === 'task' && (
          <TaskPage
            wizard={wizard}
            user={user}
            onBack={restart}
            onDone={(taskId) => { setBuildTaskId(taskId); setPhase('build'); }}
          />
        )}
        {phase === 'qa' && (
          <QaPage
            wizard={wizard}
            brand={brand}
            user={user}
            onBack={restart}
            onFeedback={() => setFbOpen(true)}
          />
        )}
        {phase === 'chat' && (
          <ChatPage
            key={chatSeq}
            wizard={wizard}
            brand={brand}
            user={user}
            onDone={onChatDone}
            onBack={restart}
          />
        )}
        {phase === 'summary' && (
          <SummaryPage
            wizard={wizard}
            answerJson={answerJson}
            summaryView={summaryView}
            summaryError={summaryError}
            onBack={() => setPhase('chat')}
            onNext={onSummaryNext}
            onRetry={retrySummary}
          />
        )}
        {phase === 'prd' && (
          <PrdPage
            prdData={prdData}
            onBack={() => setPhase('summary')}
            onConfirm={onPrdConfirm}
            onRetry={retryPrd}
            confirmInfo={confirmInfo}
          />
        )}
        {phase === 'build' && (
          <BuildPage
            taskId={buildTaskId}
            user={user}
            onRestart={restart}
            onBindKey={() => { setByokMode('manage'); setByokOpen(true); }}
            onBack={restart}
          />
        )}
      </Container>

      <ByokDialog
        open={byokOpen}
        mode={byokMode}
        user={user}
        onSaved={handleByokSaved}
        onClose={handleByokClose}
        onLogout={handleLogout}
        onGoConfig={() => setByokMode('manage')}
      />
      <ProfileDialog
        open={profileOpen}
        user={user}
        onClose={() => setProfileOpen(false)}
        onSaved={(u) => setUser(u)}
      />
      <FeedbackDialog open={fbOpen} onClose={() => setFbOpen(false)} />
      <BackgroundDialog
        open={bgOpen}
        user={user}
        defaultBg={brand?.app_default_bg || null}
        onClose={() => setBgOpen(false)}
        onSaved={(u) => setUser(u)}
      />
      {/* 登录页上推 overlay：动画期间覆盖主界面，随 pushPhase=run 被推出视口顶部后卸载 */}
      <PushOverlay phase={pushPhase}>
        <LoginPage brand={brand} onLogin={() => {}} mode={mode} onToggleMode={onToggleMode} />
      </PushOverlay>
    </Box>
  );
}
