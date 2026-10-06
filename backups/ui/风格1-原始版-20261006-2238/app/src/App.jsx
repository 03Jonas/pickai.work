/**
 * JAI-work · S1.1/S1.2 前端 · 主框架
 * 闭环：向导 → 对话 → 摘要 → PRD 确认 → 自动开发交付（A5 BuildPage）
 */
import React, { useState, useEffect, useRef } from 'react';
import {
  Box, AppBar, Toolbar, Typography, Stepper, Step, StepLabel,
  Container, Chip, Alert, Button, IconButton, Menu, MenuItem, ListItemIcon,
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
import LangMenu from '@shared/components/LangMenu';
import UserAvatar from '@shared/components/UserAvatar';
import PushOverlay from '@shared/components/PushOverlay';
import { useBrand } from '@shared/hooks/useBrand';
import { usePushTransition, pushTransform } from '@shared/hooks/usePushTransition';
import { useEventStream } from '@shared/hooks/useEventStream';
import ByokDialog from './components/ByokDialog';
import ProfileDialog from './components/ProfileDialog';
import BackgroundDialog from './components/BackgroundDialog';
import FeedbackDialog from './components/FeedbackDialog';
import MessagesPage from './pages/MessagesPage';
import LoginPage from './pages/LoginPage';
import HomePage from './pages/HomePage';
import WizardPage from './pages/WizardPage';
import ChatPage from './pages/ChatPage';
import SummaryPage from './pages/SummaryPage';
import PrdPage from './pages/PrdPage';
import TicketsPage from './pages/TicketsPage';
import BuildPage from './pages/BuildPage';
import ProjectPage from './pages/ProjectPage';
import TaskPage from './pages/TaskPage';
import QaPage from './pages/QaPage';

const STEPS = [
  { labelKey: 'step1', phase: 'wizard' },
  { labelKey: 'step2', phase: 'chat' },
  { labelKey: 'step3', phase: 'summary' },
  { labelKey: 'step4', phase: 'prd' },
  { labelKey: 'step5', phase: 'build' },
];

// 工作台两个标签：新工作（向导）/ 我的项目（历史项目列表）；退出时选中的标签持久化，登录后停在上次的位置
const WT_TAB_KEY = 'jai_wt_tab';
const readWtTab = () => {
  try { return localStorage.getItem(WT_TAB_KEY) === 'projects' ? 'projects' : 'new'; } catch { return 'new'; }
};

// 显示向导步骤条的页面（流程内）：wizard 首屏 + 对话/需求书/摘要/构建；
// 独立二级页（project 项目详情 / tickets 我的工单 / messages 消息中心）不显示
const STEPPER_PHASES = ['wizard', 'chat', 'prd', 'summary', 'build'];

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
  // 登录落地：进向导第 1 步「今天想做点什么？」（新工作标签）
  // 当前页面：刷新后**停留在上次的独立页面**（wizard/tickets/messages）。
  // ⚠️ 向导流程内部页（chat/prd/summary/build/project）依赖中间状态，不能裸恢复——白名单过滤后回向导首屏。
  const RESTORABLE_PHASES = ['wizard', 'tickets', 'messages'];
  const [phase, setPhase] = useState(() => {
    try {
      const saved = localStorage.getItem('jai_app_phase');
      const loggedIn = !!getStoredUser();
      return loggedIn && RESTORABLE_PHASES.includes(saved) ? saved : 'wizard';
    } catch { return 'wizard'; }
  });
  const [wtTab, setWtTab] = useState(readWtTab); // 工作台标签（记忆上次选择）
  const [wizard, setWizard] = useState(null);       // 向导数据
  const [sessionId, setSessionId] = useState(null); // 对话会话
  const [answerJson, setAnswerJson] = useState(null); // 收敛后的答案字典
  const [summaryView, setSummaryView] = useState(null); // AI 出题模式：按 Skill 生成的摘要结构（null = 固定格式）
  const [summaryError, setSummaryError] = useState(null); // 步骤 3：AI 摘要生成失败（连接中断）→ 就地报错 + 重试，不兜底
  const lastEditsRef = useRef({});                        // 步骤 4 重试用：记住摘要页提交的编辑参数
  const [prdData, setPrdData] = useState(null);     // { prd, userFacingText }
  const [confirmInfo, setConfirmInfo] = useState(null); // 确认锁定结果
  const [buildTaskId, setBuildTaskId] = useState(null); // 开发任务 ID（A5）
  const [projectRow, setProjectRow] = useState(null);   // 我的项目 → 项目详情页选中的项目
  const [error, setError] = useState(null);
  const [chatSeq, setChatSeq] = useState(0);        // 对话页重置令牌
  // 登录态（强制登录：未登录只显示登录/注册页）
  const [user, setUser] = useState(getStoredUser());
  const [userMenu, setUserMenu] = useState(null);
  const [langAnchor, setLangAnchor] = useState(null); // 语言切换菜单锚点
  // 品牌配置（公开接口）：加载 + 标签页标题/favicon 生效，由公共层 hook 统一处理
  const { brand, setBrand } = useBrand({ fetchBrand: api.brand, prefix: 'app', defaultTitle: 'JAI · work' });
  // BYOK 门禁：新注册用户必须绑定并验证 API Key 后才能使用
  const [byokOpen, setByokOpen] = useState(false);
  const [byokMode, setByokMode] = useState('gate'); // gate=强制绑定 manage=主动管理
  const [profileOpen, setProfileOpen] = useState(false); // 个人中心（头像管理）
  const [bgOpen, setBgOpen] = useState(false);           // 界面背景设置
  const [fbOpen, setFbOpen] = useState(false);           // 提工单（反馈弹窗）
  const [ticketUnread, setTicketUnread] = useState(false); // 我的工单有未读回复 → 顶栏图标变橙
  const [announceUnread, setAnnounceUnread] = useState(0); // 未读公告数（消息中心红点）

  const needsByok = (u) => !!(u && u.byokRequired && !u.apiKeyVerified);

  /** 应用账号记住的语言（2026-10-04）：与本地不同才切换（服务端异常时保持本地） */
  const applyAccountLang = (u) => {
    if (u && u.lang && u.lang !== getLang()) setLang(u.lang);
  };

  // 登录上推动画（公共层 hook）：pre = 主界面垫到视口下方 + 登录页覆盖其上；run = 两页一起上移
  const { pushPhase, enterWithPush } = usePushTransition();

  // 登录 / 注册成功的落地动作：新注册用户（byokRequired）直接进绑定门禁
  const finishAuth = (u) => {
    setUser(u);
    setAuthOpen(false);
    applyAccountLang(u); // 登录即用该账号记住的语言
    if (needsByok(u)) {
      setByokMode('gate');
      setByokOpen(true);
    }
    setPhase('wizard'); // 登录后第一页 = 向导「今天想做点什么？」
  };

  // 工作台标签切换（新工作 / 我的项目）：只刷新标题下方列表区，页面框架不动；选择持久化
  const switchWtTab = (t) => {
    setWtTab(t);
    try { localStorage.setItem(WT_TAB_KEY, t); } catch { /* 忽略 */ }
  };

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
        if (needsByok(r.user)) {
          setByokMode('gate');
          setByokOpen(true);
        }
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

  // 记住当前页面（刷新后停留在同一页）
  useEffect(() => {
    try { localStorage.setItem('jai_app_phase', phase); } catch { /* 忽略存储异常 */ }
  }, [phase]);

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
    setProjectRow(null);
    setUser(null);
    setPhase('wizard'); // 页面复位：防下一个登录者落到上一位停留的页面（与 clearFlowArtifacts 同意图）
    setUserMenu(null);
    setByokOpen(false);
  };

  // 绑定成功（gate：关闭门禁继续用；manage：关闭弹窗回主界面）
  const handleByokSaved = (u) => { setUser(u); };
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

  // 开始新一轮（新工作 / 继续迭代）：先清上一轮产物，再带上本轮向导数据进对话页
  // projectRow 决定「开工页返回」去哪：只有「继续迭代」是从项目详情页发起的，
  // 需保留它以便完成后回到该项目；「新工作」与之前浏览过哪个项目无关，必须清空，
  // 否则开工页返回会跳到上一个浏览过的旧项目（B-126）。
  const startChat = (w) => {
    clearFlowArtifacts();
    if (w?.type !== 'iterate') setProjectRow(null);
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

  // 我的项目 → 项目详情
  const openProject = (row) => { setProjectRow(row); setPhase('project'); };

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

  // 项目详情 → 查看开发进度（进行中/待验收的任务）
  const openProjectBuild = (taskId) => { setBuildTaskId(taskId); setPhase('build'); };

  // 项目详情 → 继续迭代：统一走中台「继续迭代」工作流（mode=iterate）。
  // 原项目名 / 类型 / 需求基线由服务端按 iterateOf 注入，本轮只问「这一轮改什么」；
  // 用户在弹窗里撰写或上传的需求随会话携带（docText），服务端会直接当作本轮改动答案。
  const startIterate = (row, request) => {
    // 问答型项目：「继续迭代」= 开启新一轮对话（新版本），不走需求流程
    if (row.flow === 'answer') {
      startChat({
        type: 'iterate', typeName: t('qa_new_round'), flow: 'answer',
        project_name: row.projectName, description: row.description || '',
        iterateOf: row.taskId, nickname: user?.username || '',
      });
      return;
    }
    const text = String(request || '').trim();
    startChat({
      type: 'iterate',
      typeName: t('proj_iterate'),
      template_id: row.templateId || null,
      project_name: row.projectName,
      description: row.description || '',
      iterateOf: row.taskId,
      ...(text ? { docText: text, docName: t('proj_request_doc') } : {}),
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

  // 重新开始 / 首次开发返回：回工作台「新工作」标签，从「今天想做点什么？」再进向导
  // ⚠️ 必须显式 setPhase('wizard')：否则 phase 仍停在 'build'，而 buildTaskId 已被清空，
  //    BuildPage 会拿 null 去轮询 /api/build/:id → 报「任务不存在」（B-124）
  const restart = () => {
    clearFlowArtifacts();
    setWizard(null);
    setProjectRow(null);
    switchWtTab('new');
    setPhase('wizard');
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
      <AppBar position="static" color="transparent" elevation={0} sx={{ borderBottom: '1px solid', borderColor: 'divider', bgcolor: 'background.paper' }}>
        <Toolbar sx={{ px: { xs: 2, md: 4 } }}>
          <Box sx={{ display: 'flex', alignItems: 'baseline', gap: 1 }}>
            <Box component="img" src={brand?.app_logo || '/api/uploads/logo.png'} alt="logo"
              sx={{ width: 26, height: 26, borderRadius: '8px', objectFit: 'contain', alignSelf: 'center' }} />
            <Typography variant="h6" component="span" sx={{ color: 'primary.main', fontWeight: 800, letterSpacing: '-0.5px' }}>
              {brand?.app_page_title || 'JAI · work'}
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
              <IconButton onClick={(e) => setUserMenu(e.currentTarget)}>
                <UserAvatar user={user} size={30} fontSize={14} name={user.username || '友'} sx={{ fontWeight: 400 }} />
              </IconButton>
              <Menu anchorEl={userMenu} open={!!userMenu} onClose={() => setUserMenu(null)}>
                <MenuItem disabled sx={{ minWidth: 160 }}>
                  {user.username}
                </MenuItem>
                <MenuItem onClick={() => { setUserMenu(null); setProfileOpen(true); }}>
                  <ListItemIcon><ManageAccountsOutlinedIcon fontSize="small" /></ListItemIcon>
                  {t('profile_title')}
                </MenuItem>
                <MenuItem onClick={() => { setUserMenu(null); setBgOpen(true); }}>
                  <ListItemIcon><WallpaperRoundedIcon fontSize="small" /></ListItemIcon>
                  {t('menu_bg')}
                </MenuItem>
                {user.byokRequired && (
                  <MenuItem onClick={() => { setUserMenu(null); setByokMode('manage'); setByokOpen(true); }}>
                    <ListItemIcon><VpnKeyOutlinedIcon fontSize="small" /></ListItemIcon>
                    {user.apiKeyVerified ? `API Key：${user.apiKeyMasked || t('api_key_bound')}` : t('bind_api_key')}
                  </MenuItem>
                )}
                <MenuItem onClick={handleLogout}>
                  <LogoutIcon fontSize="small" sx={{ mr: 1 }} />{t('logout')}
                </MenuItem>
              </Menu>
            </>
          )}
          {wizard && (
            <Chip
              size="small"
              // 向导/继续迭代传的都是 project_name（下划线）；这里兼容驼峰，避免恒显示「新项目」
              label={`${wizard.project_name || wizard.projectName || t('new_project')} · ${wizard.typeName || wizard.type_name || ''}`}
              color="primary" variant="outlined" sx={{ ml: 1 }}
            />
          )}
        </Toolbar>
      </AppBar>

      <Container maxWidth="lg" sx={{ py: { xs: 2, md: 3 } }}>
        {/* 步骤条只在「向导流程内」显示（白名单，避免新增独立页时误显示） */}
        {STEPPER_PHASES.includes(phase) && <WizardStepper activeStep={activeStep} />}

        {phase === 'tickets' && <TicketsPage onBack={() => setPhase('wizard')} onFeedback={() => setFbOpen(true)} brand={brand} user={user}
          onPrefs={(patch) => setUser((u) => (u ? { ...u, prefs: { ...(u.prefs || {}), ...patch } } : u))} />}
        {phase === 'messages' && <MessagesPage onBack={() => setPhase('wizard')} onGoTickets={() => setPhase('tickets')} />}

        {phase === 'wizard' && (
          <WizardPage onStart={startChat} user={user}
            tab={wtTab} onTabChange={switchWtTab}
            listMode={wtTab === 'projects'}
            listNode={<HomePage onOpenProject={openProject} />} />
        )}

        {error && (
          <Alert severity="error" sx={{ maxWidth: 900, mx: 'auto', mb: 2 }} onClose={() => setError(null)}>
            {error}
          </Alert>
        )}

        {phase === 'project' && projectRow && (
          <ProjectPage
            row={projectRow}
            user={user}
            onBack={() => { switchWtTab('projects'); setProjectRow(null); setPhase('wizard'); }}
            onIterate={startIterate}
            onOpenQa={openQa}
            onOpenBuild={openProjectBuild}
          />
        )}
        {phase === 'task' && (
          <TaskPage
            wizard={wizard}
            user={user}
            onBack={() => setPhase('wizard')}
            onDone={(taskId) => { setBuildTaskId(taskId); setPhase('build'); }}
          />
        )}
        {phase === 'qa' && (
          <QaPage
            wizard={wizard}
            brand={brand}
            user={user}
            onBack={() => setPhase('wizard')}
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
            onBack={() => setPhase('wizard')}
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
            onBack={projectRow ? () => setPhase('project') : restart}
            backIsProject={!!projectRow}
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
