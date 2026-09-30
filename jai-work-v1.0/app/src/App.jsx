/**
 * JAI-work · S1.1/S1.2 前端 · 主框架
 * 闭环：向导 → 对话 → 摘要 → PRD 确认 → 自动开发交付（A5 BuildPage）
 */
import React, { useState, useEffect } from 'react';
import {
  Box, AppBar, Toolbar, Typography, Stepper, Step, StepLabel,
  Container, Chip, Alert, Button, IconButton, Menu, MenuItem, Avatar, ListItemIcon,
  Stack, useTheme,
} from '@mui/material';
import CheckRoundedIcon from '@mui/icons-material/CheckRounded';
import FolderOpenOutlinedIcon from '@mui/icons-material/FolderOpenOutlined';
import ArrowBackIosNewRoundedIcon from '@mui/icons-material/ArrowBackIosNewRounded';
import LogoutIcon from '@mui/icons-material/Logout';
import VpnKeyOutlinedIcon from '@mui/icons-material/VpnKeyOutlined';
import ManageAccountsOutlinedIcon from '@mui/icons-material/ManageAccountsOutlined';
import WallpaperRoundedIcon from '@mui/icons-material/WallpaperRounded';
import DarkModeOutlinedIcon from '@mui/icons-material/DarkModeOutlined';
import LightModeOutlinedIcon from '@mui/icons-material/LightModeOutlined';
import LanguageOutlinedIcon from '@mui/icons-material/LanguageOutlined';
import CheckIcon from '@mui/icons-material/Check';
import Tooltip from '@mui/material/Tooltip';
import { api, getStoredUser, clearAuth } from './api';
import { LANGS, useT, getLang, setLang } from './i18n';
import ByokDialog from './components/ByokDialog';
import FlagIcon from './components/FlagIcon';
import MyAppsDrawer from './components/MyAppsDrawer';
import ProfileDialog from './components/ProfileDialog';
import BackgroundDialog from './components/BackgroundDialog';
import AuthDialog from './components/AuthDialog';
import LoginPage from './pages/LoginPage';
import HomePage from './pages/HomePage';
import WizardPage from './pages/WizardPage';
import ChatPage from './pages/ChatPage';
import SummaryPage from './pages/SummaryPage';
import PrdPage from './pages/PrdPage';
import BuildPage from './pages/BuildPage';

const STEPS = [
  { labelKey: 'step1', phase: 'wizard' },
  { labelKey: 'step2', phase: 'chat' },
  { labelKey: 'step3', phase: 'summary' },
  { labelKey: 'step4', phase: 'prd' },
  { labelKey: 'step5', phase: 'build' },
];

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

/** 语言切换（顶栏：地球图标 + 下拉，当前语言打勾） */
function LangMenu() {
  const t = useT();
  const [anchor, setAnchor] = useState(null);
  return (
    <>
      <Tooltip title={t('lang_title')}>
        <IconButton size="small" sx={{ mr: 0.5 }} onClick={(e) => setAnchor(e.currentTarget)}>
          <LanguageOutlinedIcon fontSize="small" />
        </IconButton>
      </Tooltip>
      <Menu anchorEl={anchor} open={!!anchor} onClose={() => setAnchor(null)}>
        {LANGS.map((l) => (
          <MenuItem key={l.code} onClick={() => { setLang(l.code); setAnchor(null); }}>
            <ListItemIcon>
              {getLang() === l.code ? <CheckIcon fontSize="small" /> : <Box sx={{ width: 18 }} />}
            </ListItemIcon>
            <Stack direction="row" spacing={1} alignItems="center">
              <FlagIcon code={l.code} />
              <span>{l.label}</span>
            </Stack>
          </MenuItem>
        ))}
      </Menu>
    </>
  );
}

export default function App({ mode = 'light', onToggleMode }) {
  const t = useT();
  const [phase, setPhase] = useState('home');       // home=项目列表首页 → wizard=创建向导 → …
  const [wizard, setWizard] = useState(null);       // 向导数据
  const [sessionId, setSessionId] = useState(null); // 对话会话
  const [answerJson, setAnswerJson] = useState(null); // 收敛后的答案字典
  const [prdData, setPrdData] = useState(null);     // { prd, userFacingText }
  const [confirmInfo, setConfirmInfo] = useState(null); // 确认锁定结果
  const [buildTaskId, setBuildTaskId] = useState(null); // 开发任务 ID（A5）
  const [error, setError] = useState(null);
  const [chatSeq, setChatSeq] = useState(0);        // 对话页重置令牌
  // 登录态（强制登录：未登录只显示登录/注册页）
  const [user, setUser] = useState(getStoredUser());
  const [myAppsOpen, setMyAppsOpen] = useState(false);
  const [userMenu, setUserMenu] = useState(null);
  const [brand, setBrand] = useState({});   // 品牌配置（公开接口）
  // BYOK 门禁：新注册用户必须绑定并验证 API Key 后才能使用
  const [byokOpen, setByokOpen] = useState(false);
  const [byokMode, setByokMode] = useState('gate'); // gate=强制绑定 manage=主动管理
  const [profileOpen, setProfileOpen] = useState(false); // 个人中心（头像管理）
  const [bgOpen, setBgOpen] = useState(false);           // 界面背景设置
  const [guest, setGuest] = useState(false);            // 游客模式：可浏览首页，点功能弹登录
  const [authOpen, setAuthOpen] = useState(false);      // 登录/注册弹窗（游客点功能时）

  // 品牌配置加载 + 浏览器标签页标题生效
  useEffect(() => {
    api.brand().then((s) => setBrand(s || {})).catch(() => {});
  }, []);
  // 品牌生效：浏览器标签页标题 + 图标（favicon 跟随品牌 logo，未配置用内置默认）
  useEffect(() => {
    document.title = brand?.app_browser_title || 'JAI · work';
    const logo = brand?.app_logo || '/api/uploads/logo.png';
    let link = document.querySelector('link[rel="icon"]');
    if (!link) {
      link = document.createElement('link');
      link.rel = 'icon';
      document.head.appendChild(link);
    }
    if (link.getAttribute('href') !== logo) link.setAttribute('href', logo);
  }, [brand]);

  const needsByok = (u) => !!(u && u.byokRequired && !u.apiKeyVerified);

  // 登录上推动画：pre = 主界面垫到视口下方 + 登录页覆盖其上；run = 两页一起上移；结束回 idle（登录页卸载）
  const [pushPhase, setPushPhase] = useState('idle');

  // 登录 / 注册成功的落地动作：新注册用户（byokRequired）直接进绑定门禁
  const finishAuth = (u) => {
    setUser(u);
    setGuest(false);
    setAuthOpen(false);
    if (needsByok(u)) {
      setByokMode('gate');
      setByokOpen(true);
    }
  };

  // 整页上推进入：主界面从视口下方升入，登录页被同步推出视口顶部
  const enterWithPush = (apply) => {
    setPushPhase('pre');
    requestAnimationFrame(() => requestAnimationFrame(() => {
      setPushPhase('run');
      setTimeout(() => { setPushPhase('idle'); apply(); }, 880);
    }));
  };

  const handleAuthed = (u) => {
    // 游客模式已在主界面（弹窗登录/注册）→ 不在登录页，无上推特效，直接进入
    if (guest) { finishAuth(u); return; }
    enterWithPush(() => finishAuth(u));
  };

  // 游客进入主界面（与登录一致走上推特效）
  const handleGuest = () => enterWithPush(() => setGuest(true));

  // 刷新登录态（拿最新 BYOK 状态；token 失效 → 清除登录态回登录页）
  useEffect(() => {
    if (!user) return undefined;
    let alive = true;
    api.me()
      .then((r) => {
        if (!alive || !r?.user) return;
        setUser(r.user);
        if (needsByok(r.user)) {
          setByokMode('gate');
          setByokOpen(true);
        }
      })
      .catch(() => {
        if (!alive) return;
        clearAuth();
        setUser(null);
      });
    return () => { alive = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const handleLogout = () => {
    clearAuth();
    setUser(null);
    setGuest(false); // 退出后回登录页（游客态一并清除）
    setUserMenu(null);
    setByokOpen(false);
  };

  // 绑定成功（gate：关闭门禁继续用；manage：关闭弹窗回主界面）
  const handleByokSaved = (u) => { setUser(u); };
  const handleByokClose = () => { setByokOpen(false); };

  // 强制登录：未登录且非游客 → 登录/注册页；游客 → 进主界面浏览，点功能由 gate 拦截
  // 上推动画期间（pre/run）主界面已渲染、登录页以 overlay 形式覆盖，故仅 idle 时走登录页分支
  if (!user && !guest && pushPhase === 'idle') {
    return <LoginPage brand={brand} onLogin={handleAuthed} onGuest={handleGuest} mode={mode} onToggleMode={onToggleMode} />;
  }
  const isGuest = !user;
  // 游客点功能：弹出登录/注册弹窗并中止本次交互
  const guestGate = isGuest ? () => { setAuthOpen(true); return true; } : null;

  const stepIndex = STEPS.findIndex((s) => s.phase === phase);
  const activeStep = stepIndex === -1 ? STEPS.length - 1 : stepIndex;

  // 界面背景：用户自定义 > 中台默认背景（游客/未自定义时用中台默认，都没有则纯主题色）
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

  const startChat = (w) => {
    setWizard(w);
    setChatSeq((n) => n + 1);
    setPhase('chat');
  };

  // 对话收敛 → 进摘要
  const onChatDone = (json, sid) => {
    setAnswerJson(json);
    setSessionId(sid);
    setPhase('summary');
  };

  // 摘要提交 → 生成 PRD
  const onSummaryNext = async (edits) => {
    setError(null);
    try {
      const res = await api.generatePrd(sessionId, edits);
      if (!res.ok) throw new Error(res.errors ? `需求书生成校验未通过：${res.errors.join('；')}` : '需求书生成失败');
      setPrdData(res);
      setPhase('prd');
    } catch (e) {
      setError(e.message);
    }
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
    }
  };

  // 重新开始（A5 终态）：回项目列表首页，从「创建项目」再进向导
  const restart = () => {
    setPhase('home');
    setWizard(null);
    setSessionId(null);
    setAnswerJson(null);
    setPrdData(null);
    setConfirmInfo(null);
    setBuildTaskId(null);
    setError(null);
    setChatSeq((n) => n + 1);
  };

  return (
    <Box sx={{
      minHeight: '100vh', bgcolor: 'background.default', position: 'relative', zIndex: 0,
      // 登录上推动画：pre 垫到视口下方（无过渡），run 升入就位；结束回 none 无动画
      transform: pushPhase === 'pre' ? 'translateY(100%)' : 'none',
      transition: pushPhase === 'run' ? 'transform 0.85s cubic-bezier(0.65, 0, 0.25, 1)' : 'none',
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
              sx={{ width: 26, height: 26, borderRadius: 1, objectFit: 'contain', alignSelf: 'center' }} />
            <Typography variant="h6" component="span" sx={{ color: 'primary.main', fontWeight: 800, letterSpacing: '-0.5px' }}>
              {brand?.app_page_title || 'JAI · work'}
            </Typography>
            <Typography variant="body2" component="span" sx={{ color: 'text.secondary' }}>
              {brand?.app_slogan || '不着一码，尽得风流'}
            </Typography>
          </Box>
          <Box sx={{ flex: 1 }} />
          <Tooltip title={mode === 'light' ? t('theme_to_dark') : t('theme_to_light')}>
            <IconButton size="small" sx={{ mr: 0.5 }} onClick={onToggleMode}>
              {mode === 'light' ? <DarkModeOutlinedIcon fontSize="small" /> : <LightModeOutlinedIcon fontSize="small" />}
            </IconButton>
          </Tooltip>
          <LangMenu />
          {isGuest ? (
            <Button size="small" variant="contained" sx={{ ml: 1, color: '#fff', whiteSpace: 'nowrap' }}
              onClick={() => setAuthOpen(true)}>
              {t('login_register')}
            </Button>
          ) : (
            <>
              <IconButton size="small" sx={{ mr: 1 }} title={t('my_apps')} onClick={() => setMyAppsOpen(true)}>
                <FolderOpenOutlinedIcon fontSize="small" color="primary" />
              </IconButton>
              <IconButton onClick={(e) => setUserMenu(e.currentTarget)}>
                <Avatar src={user.avatarUrl || undefined} sx={{ width: 30, height: 30, bgcolor: 'primary.main', color: '#fff', fontSize: 14 }}>
                  {(user.nickname || user.username || '友').slice(0, 1)}
                </Avatar>
              </IconButton>
              <Menu anchorEl={userMenu} open={!!userMenu} onClose={() => setUserMenu(null)}>
                <MenuItem disabled sx={{ minWidth: 160 }}>
                  {user.nickname || user.username}（{user.username}）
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
            <Chip size="small" label={`${wizard.projectName || t('new_project')} · ${wizard.typeName}`} color="primary" variant="outlined" sx={{ ml: 1 }} />
          )}
        </Toolbar>
      </AppBar>

      <Container maxWidth="lg" sx={{ py: { xs: 2, md: 3 } }}>
        {phase !== 'home' && <WizardStepper activeStep={activeStep} />}

        {error && (
          <Alert severity="error" sx={{ maxWidth: 900, mx: 'auto', mb: 2 }} onClose={() => setError(null)}>
            {error}
          </Alert>
        )}

        {phase === 'home' && <HomePage onCreate={() => setPhase('wizard')} gate={guestGate} />}
        {phase === 'wizard' && (
          <>
            <Box sx={{ maxWidth: 900, mx: 'auto', mb: 1 }}>
              <Button size="small" startIcon={<ArrowBackIosNewRoundedIcon sx={{ fontSize: 14 }} />}
                onClick={() => setPhase('home')}>
                {t('home_back')}
              </Button>
            </Box>
            <WizardPage onStart={startChat} gate={guestGate} />
          </>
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
            onBack={() => setPhase('chat')}
            onNext={onSummaryNext}
          />
        )}
        {phase === 'prd' && (
          <PrdPage
            prdData={prdData}
            onBack={() => setPhase('summary')}
            onConfirm={onPrdConfirm}
            confirmInfo={confirmInfo}
          />
        )}
        {phase === 'build' && (
          <BuildPage
            taskId={buildTaskId}
            onRestart={restart}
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
      <BackgroundDialog
        open={bgOpen}
        user={user}
        defaultBg={brand?.app_default_bg || null}
        onClose={() => setBgOpen(false)}
        onSaved={(u) => setUser(u)}
      />
      <MyAppsDrawer open={myAppsOpen && !isGuest} onClose={() => setMyAppsOpen(false)} />
      <AuthDialog
        open={authOpen}
        brand={brand}
        onAuthed={handleAuthed}
        onClose={() => setAuthOpen(false)}
      />

      {/* 登录页上推 overlay：动画期间覆盖主界面，随 pushPhase=run 被推出视口顶部后卸载 */}
      {pushPhase !== 'idle' && (
        <Box sx={{
          position: 'fixed', inset: 0, zIndex: 1300, overflow: 'hidden',
          transform: pushPhase === 'run' ? 'translateY(-100%)' : 'none',
          transition: pushPhase === 'run' ? 'transform 0.85s cubic-bezier(0.65, 0, 0.25, 1)' : 'none',
        }}>
          <LoginPage brand={brand} onLogin={() => {}} mode={mode} onToggleMode={onToggleMode} />
        </Box>
      )}
    </Box>
  );
}
