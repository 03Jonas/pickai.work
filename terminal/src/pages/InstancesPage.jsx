/**
 * 终端管理平台 · 实例管理（两栏：左「客户 / 组织」分组 → 右实例台账 + 生命周期操作）
 *
 * M2 起这里不只是台账：可以直接**部署 / 启动 / 停止 / 重启**实例，并查看日志与操作历史。
 * 布局与交互对齐 v1.0 中台「用户管理」：左栏 GroupSidebar（计数徽标 + 仅选中显示编辑/删除）
 * + 右栏列表；分组新建/编辑同一个弹窗（含「上级分组」选择，两级）。
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Box, Stack, Button, Typography, IconButton, Tooltip, Table, TableHead, TableBody,
  TableRow, TableCell, Chip, TextField, MenuItem, Checkbox, Select,
  Divider, Alert, CircularProgress, Dialog, DialogTitle, DialogContent, DialogActions,
  InputAdornment,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import ArrowUpwardIcon from '@mui/icons-material/ArrowUpward';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import RestoreFromTrashOutlinedIcon from '@mui/icons-material/RestoreFromTrashOutlined';
import DriveFileMoveOutlinedIcon from '@mui/icons-material/DriveFileMoveOutlined';
import RefreshIcon from '@mui/icons-material/Refresh';
import RocketLaunchOutlinedIcon from '@mui/icons-material/RocketLaunchOutlined';
import PlayArrowIcon from '@mui/icons-material/PlayArrow';
import StopCircleOutlinedIcon from '@mui/icons-material/StopCircleOutlined';
import RestartAltIcon from '@mui/icons-material/RestartAlt';
import ArticleOutlinedIcon from '@mui/icons-material/ArticleOutlined';
import WebOutlinedIcon from '@mui/icons-material/WebOutlined';
import DashboardOutlinedIcon from '@mui/icons-material/DashboardOutlined';
import MonitorHeartOutlinedIcon from '@mui/icons-material/MonitorHeartOutlined';
import LockResetOutlinedIcon from '@mui/icons-material/LockResetOutlined';
import SendOutlinedIcon from '@mui/icons-material/SendOutlined';
import VisibilityOutlinedIcon from '@mui/icons-material/VisibilityOutlined';
import VisibilityOffOutlinedIcon from '@mui/icons-material/VisibilityOffOutlined';
import CodeBlock from '@shared/components/CodeBlock';
import useBatchSelect from '@shared/hooks/useBatchSelect';
import useCopy from '@shared/hooks/useCopy';
import { fmtDateTime, fmtDate } from '@shared/utils/format';
import { InfoRow } from '@shared/components/InfoList';
import PageLoading from '@shared/components/PageLoading';
import { useCrudList } from '@shared/hooks/useCrudList';
import { useConfirm } from '@shared/components/ConfirmDialog';
import FilterChips from '@shared/components/FilterChips';
import { api } from '../api';
import { useT } from '../i18n';
import { STATUS_COLOR, LIVE_STATUS as LIVE } from '../statusStyle';
import StatusChip from '@shared/components/StatusChip';
import RowActions from '@shared/components/RowActions';
import GroupSidebar from '../components/GroupSidebar';
import ListShell from '../components/ListShell';
import FormShell from '../components/FormShell';
import DeliveryDialog from '../components/DeliveryDialog';

const UNGROUPED = '__ungrouped__';
/**
 * 状态标签配色（2026-10-14 定稿）：**与 v1.0 业务中台完全统一** ——
 *   形态 = `<Chip size="small" variant="outlined" />`（同中台列表状态列）
 *   颜色 = MUI 主题枚举色（default/info/success/warning/secondary/error），**不写自定义 hex**
 * 语义对齐中台 `shared/constants/taskStatus.js` 的映射口径：
 *   中性未开始→default、处理中→info、健康完成→success、需关注→warning、故障→error。
 * ⚠️ 映射已抽到 `src/statusStyle.js`（套餐页「占用实例」侧拉共用同一份，避免两处漂移）。
 */
/** 正在变更中：操作按钮禁用，避免重复点击 */
const BUSY = new Set(['deploying']);
/** M4：授权状态 → Chip 颜色 */
const LIC_COLOR = { valid: 'success', expiring: 'warning', grace: 'warning', locked: 'error', none: 'default' };

/** V2.1 · 升级任务状态 → i18n key（显式映射，避免动态拼接 key 逃过静态扫描） */
const UPG_ST_KEY = {
  pending: 'upg_st_pending',
  running: 'upg_st_running',
  done: 'upg_st_done',
  failed: 'upg_st_failed',
  rolled_back: 'upg_st_rolled_back',
  // 2026-10-18：之前漏了这个状态 → 回落到「待执行」，把已取消的旧任务显示成"排队中"
  cancelled: 'upg_st_cancelled',
};
const UPG_ST_COLOR = { done: 'success', rolled_back: 'warning', failed: 'error', running: 'info', pending: 'default', cancelled: 'default' };

export default function InstancesPage() {
  const t = useT();
  const [confirmDialog, confirm] = useConfirm();

  const [groups, setGroups] = useState({ tree: [], ungrouped: { id: UNGROUPED, name: '', count: 0 } });
  const [curGroup, setCurGroup] = useState('all');
  const [packages, setPackages] = useState([]);   // 可选套餐（新建 / 改绑下拉）
  const [driver, setDriver] = useState(null);

  const [dialog, setDialog] = useState(null);   // { mode: 'create'|'edit', inst? }
  const [form, setForm] = useState(emptyForm());
  const [showAdminPwd, setShowAdminPwd] = useState(false); // 新建实例：初始密码明文开关（关闭弹窗时复位）
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState('');
  const [notice, setNotice] = useState('');
  const [busyId, setBusyId] = useState('');     // 正在执行 lifecycle 的实例 id
  const [domain, setDomain] = useState('');     // 对外业务域名（JAI_PUBLIC_DOMAIN；空 = 未配置）

  const [gDialog, setGDialog] = useState(null); // { id: string|null, name, parentId }（id = null 即新建）
  const [gBusy, setGBusy] = useState(false);
  const [gError, setGError] = useState('');

  const [logDlg, setLogDlg] = useState(null);   // { inst, which, text, loading }
  const [hbDlg, setHbDlg] = useState(null);     // M3：{ inst, data, loading, resetBusy, resetPw }
  const [copiedPw, copyPassword] = useCopy(2000); // 临时密码复制回显（公共 hook）
  // 回收站（2026-10-15）：{ loading, error, rows }（null = 未打开）
  const [trash, setTrash] = useState(null);
  // V2.1 · 交付（远程部署）：当前打开交付弹窗的实例（null = 未打开）
  const [dlvRow, setDlvRow] = useState(null);

  const curGroupRef = useRef(curGroup);
  curGroupRef.current = curGroup;

  const list = useCrudList({
    fetcher: async () => (await api.instances(curGroupRef.current)).instances || [],
    // 状态筛选（工具行 Chip）；分组过滤在 fetcher 里按左栏选中分组向后端取
    filterFn: (f) => (row) => f === 'all' || row.status === f,
    searchFn: (kw) => (row) => String(row.name || '').toLowerCase().includes(kw),
    // 默认筛选「全部」（2026-10-15 用户要求）：进场即见全部状态实例，
    // 需要聚焦运行中 / 草稿 / 已停止时，点上方状态 Chip 切换即可。
    initialFilter: 'all',
  });

  function emptyForm() {
    return {
      name: '', groupId: '', adminEmail: '', expiresAt: '', graceDays: 7,
      packageId: '',                                // 套餐决定菜单 / 动作权限 / 三类配额
      slug: '',                                     // 对外地址码（留空 = 自动生成 8 位随机码）
      adminUsername: 'admin', adminPassword: '',    // 初始管理员（仅新建时使用）
    };
  }

  const flash = (msg) => { setNotice(msg); setTimeout(() => setNotice(''), 3000); };

  const loadGroups = async () => {
    try {
      const r = await api.groups();
      setGroups({ tree: r.tree || [], ungrouped: r.ungrouped || { id: UNGROUPED, name: t('grp_ungrouped'), count: 0 } });
    } catch (err) {
      list.setError(err.message || String(err));
    }
  };

  useEffect(() => {
    loadGroups();
    api.packagesSelectable().then((r) => setPackages(r.packages || [])).catch(() => {});
    api.driver().then((r) => setDriver(r)).catch(() => {});
    // 对外业务域名（未配置时地址预览降级为提示，不阻断新建）
    api.addressMap().then((r) => setDomain(r.domain || '')).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 切换分组 → 重新拉列表（fetcher 用 ref 兜住，load() 时取最新分组）
  const skipFirst = useRef(true);
  useEffect(() => {
    if (skipFirst.current) { skipFirst.current = false; return; }
    list.load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [curGroup]);

  /** 地址预览：已填 → https://<slug>.<域名>；未填 → 提示将自动生成；无域名 → 空串（由调用方降级提示） */
  const slugPreview = useMemo(() => {
    if (!domain) return '';
    const s = String(form.slug || '').trim().toLowerCase();
    return s ? `https://${s}.${domain}` : t('inst_slug_auto_preview');
  }, [form.slug, domain, t]);

  const groupOptions = useMemo(() => {
    const out = [{ id: '', label: t('grp_ungrouped') }];
    for (const top of groups.tree) {
      out.push({ id: top.id, label: top.name });
      for (const c of top.children) out.push({ id: c.id, label: `　${c.name}` });
    }
    return out;
  }, [groups, t]);

  // ---- 生命周期 ----
  const doDeploy = async (inst, recreate = false) => {
    setBusyId(inst.id);
    list.setError('');
    try {
      const r = await api.deployInstance(inst.id, { recreate });
      if (r.ok) flash(t('inst_deploy_ok'));
      else list.setError(r.error || (r.detail || t('act_failed')));
      await Promise.all([list.load(), loadGroups()]);
    } catch (err) {
      list.setError(err.message || String(err));
    } finally {
      setBusyId('');
    }
  };

  const doLifecycle = async (inst, action) => {
    setBusyId(inst.id);
    list.setError('');
    try {
      const r = await api.lifecycleInstance(inst.id, action);
      if (!r.ok) list.setError(r.error || r.detail || t('act_failed'));
      await Promise.all([list.load(), loadGroups()]);
    } catch (err) {
      list.setError(err.message || String(err));
    } finally {
      setBusyId('');
    }
  };

  const openLog = async (inst, which = 'server') => {
    setLogDlg({ inst, which, text: '', loading: true });
    try {
      const r = await api.instanceLog(inst.id, which);
      setLogDlg({ inst, which, text: r.text || '', loading: false });
    } catch (err) {
      setLogDlg({ inst, which, text: `❌ ${err.message || err}`, loading: false });
    }
  };

  /**
   * 打开实例站点（用户端 / 中台）。
   * ⚠️ 地址一律用**后端下发**的 `app_url` / `console_url`，前端不再自己拼：
   *   实例内部端口只绑 `127.0.0.1`，且无域名方案下对外端口是 `8443+N`（不是内部的 4100+N）
   *   → 自己拼会得到 `http://<host>:4201/admin/` 这种**必然打不开**的地址（2026-10-15 实测）。
   *   后端按「域名方案 → <slug>.<域名>；无域名 → 终端 host + 8443+N」统一给出。
   */
  const openSite = (row, which) => {
    const url = which === 'console' ? row.console_url : row.app_url;
    if (!url) return;
    window.open(url, '_blank', 'noopener');
  };

  // ---- M3 · 心跳健康看板 ----
  // V2.1 · 升级按钮（2026-10-17 补齐）：选可用版本 → 写 target_version → agent 心跳自动拉包执行
  const [upgDlg, setUpgDlg] = useState(false);
  const [upgVersions, setUpgVersions] = useState([]);
  const [upgVersion, setUpgVersion] = useState('');
  const [upgBusy, setUpgBusy] = useState(false);
  const [upgError, setUpgError] = useState('');

  const openUpgradeDlg = async () => {
    setUpgError('');
    setUpgDlg(true);
    setUpgBusy(true);
    try {
      const r = await api.upgradeVersions();
      setUpgVersions(r.versions || []);
    } catch (e) { setUpgError(e.message || String(e)); } finally { setUpgBusy(false); }
  };

  const submitUpgrade = async () => {
    if (!hbDlg || !upgVersion) return;
    setUpgBusy(true); setUpgError('');
    try {
      await api.requestUpgrade(hbDlg.inst.id, upgVersion);
      setUpgDlg(false);
      await openHealth(hbDlg.inst);   // 刷新：版本列显示 `当前 → 目标`，升级记录出现 pending job
    } catch (e) { setUpgError(e.message || String(e)); } finally { setUpgBusy(false); }
  };

  const openHealth = async (inst) => {
    setHbDlg({ inst, data: null, lic: null, upgrades: null, loading: true, resetBusy: false, resetPw: '', error: '', renewDate: '', renewBusy: false, purgeBusy: false });
    try {
      const [r, l, up] = await Promise.all([
        api.instanceHealth(inst.id),
        api.instanceLicense(inst.id).catch(() => null),
        api.instanceUpgrades(inst.id).catch(() => null),   // V2.1 · 升级记录
      ]);
      setHbDlg((s) => ({ ...s, data: r, lic: l, upgrades: up, loading: false }));
    } catch (err) {
      setHbDlg((s) => ({ ...s, loading: false, error: err.message || String(err) }));
    }
  };

  /** M4-09 续期：改到期日 → 重新签发（实例下次心跳取回即恢复，无需重装、数据不动） */
  const doRenew = async () => {
    if (!hbDlg || !hbDlg.renewDate) { setHbDlg((s) => ({ ...s, error: t('lic_renew_pick') })); return; }
    setHbDlg((s) => ({ ...s, renewBusy: true, error: '' }));
    try {
      const expiresAt = new Date(`${hbDlg.renewDate}T23:59:59`).toISOString();
      const r = await api.issueLicense(hbDlg.inst.id, { expiresAt });
      setHbDlg((s) => ({ ...s, renewBusy: false, lic: { ...(s.lic || {}), overview: r.overview }, renewDate: '' }));
      flash(t('lic_renewed_ok'));
      await list.load();
    } catch (err) {
      setHbDlg((s) => ({ ...s, renewBusy: false, error: err.message || String(err) }));
    }
  };

  /** M4-10 物理删除：停用前置 + 手输实例名二次确认 + 不可恢复提示 */
  const doPurge = async () => {
    if (!hbDlg) return;
    const inst = hbDlg.inst;
    const yes = await confirm({ title: t('inst_purge'), message: t('inst_purge_msg', { name: inst.name }), danger: true });
    if (!yes) return;
    // 二次确认：必须逐字输入实例名称（沿用「删项目需输入项目名」的既有交互口径）
    let typed = '';
    try { typed = window.prompt(t('inst_purge_type', { name: inst.name })) || ''; } catch { typed = ''; }
    if (typed !== inst.name) { setHbDlg((s) => ({ ...s, error: t('inst_purge_name_bad') })); return; }
    setHbDlg((s) => ({ ...s, purgeBusy: true, error: '' }));
    try {
      await api.purgeInstance(inst.id, typed);
      setHbDlg(null);
      flash(t('inst_purge_ok'));
      await Promise.all([list.load(), loadGroups()]);
    } catch (err) {
      setHbDlg((s) => ({ ...s, purgeBusy: false, error: err.message || String(err) }));
    }
  };

  /** 重置管理员密码：生成临时密码 → 下发 → 显示（实例需登录后自行修改） */
  const doResetPassword = async () => {
    if (!hbDlg) return;
    const yes = await confirm({ title: t('hb_reset'), message: t('hb_reset_hint'), danger: true });
    if (!yes) return;
    const pw = `Jai${Math.random().toString(36).slice(2, 8)}${Math.floor(Math.random() * 90 + 10)}!`;
    setHbDlg((s) => ({ ...s, resetBusy: true, error: '' }));
    try {
      await api.resetAdminPassword(hbDlg.inst.id, pw);
      setHbDlg((s) => ({ ...s, resetBusy: false, resetPw: pw }));
      await list.load();
    } catch (err) {
      setHbDlg((s) => ({ ...s, resetBusy: false, error: err.message || String(err) }));
    }
  };

  // ---- 实例弹窗 ----
  const openCreate = () => {
    setForm({ ...emptyForm(), groupId: curGroup === 'all' || curGroup === UNGROUPED ? '' : curGroup });
    setFormError('');
    setShowAdminPwd(false);
    setDialog({ mode: 'create' });
  };
  const openEdit = (inst) => {
    setForm({
      name: inst.name || '',
      groupId: inst.group_id || '',
      adminEmail: inst.admin_email || '',
      expiresAt: inst.license_expires_at || '',
      graceDays: Number.isFinite(inst.grace_days) ? inst.grace_days : 7,
      packageId: inst.package_id || '',
      slug: inst.slug || '',
    });
    setFormError('');
    setDialog({ mode: 'edit', inst });
  };

  const submitInstance = async () => {
    if (!String(form.name || '').trim()) { setFormError(t('inst_need_name')); return; }
    if (!form.packageId) { setFormError(t('inst_need_package')); return; }
    // 初始管理员只在**新建**时校验（编辑不出现这两个字段，后端也会忽略）
    if (dialog.mode === 'create') {
      if (!/^[A-Za-z0-9_-]{3,32}$/.test(String(form.adminUsername || '').trim())) {
        setFormError(t('inst_admin_user_bad')); return;
      }
      if (String(form.adminPassword || '').length < 8) { setFormError(t('inst_admin_pass_bad')); return; }
    }
    setBusy(true);
    setFormError('');
    try {
      const payload = {
        name: form.name.trim(),
        groupId: form.groupId || '',
        adminEmail: form.adminEmail.trim(),
        expiresAt: form.expiresAt || '',
        graceDays: Number(form.graceDays) || 7,
        packageId: form.packageId,
        slug: String(form.slug || '').trim(),
      };
      if (dialog.mode === 'create') {
        payload.adminUsername = String(form.adminUsername || 'admin').trim();
        payload.adminPassword = form.adminPassword;
        await api.createInstance(payload);
      } else {
        await api.updateInstance(dialog.inst.id, payload);
      }
      setDialog(null);
      flash(t(dialog.mode === 'create' ? 'inst_created_ok' : 'inst_saved_ok'));
      await Promise.all([list.load(), loadGroups()]);
    } catch (err) {
      setFormError(err.message || String(err));
    } finally {
      setBusy(false);
    }
  };

  const removeInstance = async (inst) => {
    const yes = await confirm({
      title: t('inst_del_title'),
      message: t('inst_del_msg', { name: inst.name }),
      danger: true,
    });
    if (!yes) return;
    try {
      await api.deleteInstance(inst.id);
      await Promise.all([list.load(), loadGroups()]);
    } catch (err) {
      list.setError(err.message || String(err));
    }
  };

  // ---- 回收站（2026-10-15）：软删除实例的恢复 / 物理删除 ----
  const openTrash = async () => {
    setTrash({ loading: true, error: '', rows: [] });
    try {
      const data = await api.trashInstances();
      setTrash({ loading: false, error: '', rows: data.instances || [] });
    } catch (err) {
      setTrash({ loading: false, error: err.message || String(err), rows: [] });
    }
  };

  const doRestore = async (inst) => {
    const yes = await confirm({ title: t('trash_restore'), message: t('trash_restore_msg', { name: inst.name }) });
    if (!yes) return;
    try {
      await api.restoreInstance(inst.id);
      flash(t('trash_restored_ok'));
      await Promise.all([openTrash(), list.load(), loadGroups()]);
    } catch (err) {
      setTrash((s) => ({ ...(s || { rows: [] }), error: err.message || String(err) }));
    }
  };

  /** 回收站内的物理删除：与心跳弹窗同一套二次确认（手输实例名） */
  const doTrashPurge = async (inst) => {
    const yes = await confirm({ title: t('inst_purge'), message: t('inst_purge_msg', { name: inst.name }), danger: true });
    if (!yes) return;
    let typed = '';
    try { typed = window.prompt(t('inst_purge_type', { name: inst.name })) || ''; } catch { typed = ''; }
    if (typed !== inst.name) { setTrash((s) => ({ ...(s || { rows: [] }), error: t('inst_purge_name_bad') })); return; }
    try {
      await api.purgeInstance(inst.id, typed);
      flash(t('inst_purge_ok'));
      await openTrash();
    } catch (err) {
      setTrash((s) => ({ ...(s || { rows: [] }), error: err.message || String(err) }));
    }
  };

  // ---- 批量调整分组（多选模式：工具栏进按钮 → 列表勾选 → 弹窗选目标组，一次批量移动）----
  const [moveMode, setMoveMode] = useState(false);
  // 批量多选（公共 hook：勾选 / 全选 / 退出多选）
  const { sel: selected, toggleRow, toggleAll, allChecked, someChecked, clear } = useBatchSelect();
  const [moveOpen, setMoveOpen] = useState(false);
  const [moveGroupId, setMoveGroupId] = useState('');
  const [moveError, setMoveError] = useState('');
  const [moving, setMoving] = useState(false);

  const exitMoveMode = () => { setMoveMode(false); clear(); };

  const doMove = async () => {
    setMoveError('');
    setMoving(true);
    try {
      const r = await api.batchSetInstanceGroup([...selected], moveGroupId);
      if (!r.ok) throw new Error(r.error || t('act_failed'));
      flash(t('inst_move_ok', { n: r.moved }));
      setMoveOpen(false);
      exitMoveMode();
      await Promise.all([list.load(), loadGroups()]);
    } catch (err) {
      setMoveError(err.message || String(err));
    } finally {
      setMoving(false);
    }
  };

  // ---- 分组弹窗（与中台用户管理同款：同一弹窗管新建/编辑，含「上级分组」选择）----
  const openGroupCreate = () => { setGDialog({ id: null, name: '', parentId: '' }); setGError(''); };
  const openGroupEdit = (g) => { setGDialog({ id: g.id, name: g.name, parentId: g.parentId || '' }); setGError(''); };

  // 可选上级：只列顶级分组（两级上限），编辑时排除自己
  const parentOptions = useMemo(
    () => (groups.tree || [])
      .filter((g) => !(gDialog && gDialog.id) || g.id !== gDialog.id)
      .map((g) => ({ value: g.id, label: g.name })),
    [groups, gDialog],
  );

  const submitGroup = async () => {
    const nm = String((gDialog && gDialog.name) || '').trim();
    if (!nm) { setGError(t('grp_required')); return; }
    setGBusy(true);
    setGError('');
    try {
      await api.saveGroup({
        ...(gDialog.id ? { id: gDialog.id } : {}),
        name: nm,
        parentId: gDialog.parentId || '',
      });
      setGDialog(null);
      await Promise.all([loadGroups(), list.load()]);
    } catch (err) {
      setGError(err.message || String(err));
    } finally {
      setGBusy(false);
    }
  };

  const removeGroup = async (g) => {
    const n = g.count || 0;
    // 组内还有实例：后端会拒绝（避免实例「消失在未分组」而不自知）——直接说明，不必点完才知道
    if (n > 0) { list.setError(t('grp_del_msg_n', { name: g.name, n })); return; }
    const yes = await confirm({ title: t('grp_del'), message: t('grp_del_msg', { name: g.name }), danger: true });
    if (!yes) return;
    try {
      await api.deleteGroup(g.id);
      if (curGroup === g.id) setCurGroup('all');
      await Promise.all([loadGroups(), list.load()]);
    } catch (err) {
      list.setError(err.message || String(err));
    }
  };

  const groupItems = useMemo(() => {
    const items = [{ id: 'all', name: t('grp_all'), count: totalCount(groups), virtual: true, depth: 0 }];
    for (const top of groups.tree) {
      items.push({ id: top.id, name: top.name, count: top.count, depth: 0, parentId: '' });
      for (const c of top.children) items.push({ id: c.id, name: c.name, count: c.count, depth: 1, parentId: top.id });
    }
    items.push({ id: UNGROUPED, name: t('grp_ungrouped'), count: groups.ungrouped ? groups.ungrouped.count : 0, virtual: true, depth: 0 });
    return items;
  }, [groups, t]);

  return (
    <Box sx={{ flex: 1, minHeight: 0, display: 'flex', gap: 2 }}>
      {/* 左栏：客户 / 组织（两级）——与中台用户管理的分组面板同款 */}
      <GroupSidebar
        items={groupItems}
        selected={curGroup}
        onSelect={setCurGroup}
        onAdd={openGroupCreate}
        addLabel={t('grp_new')}
        onEdit={openGroupEdit}
        editLabel={t('grp_edit')}
        onDelete={removeGroup}
        delLabel={t('grp_del')}
      />

      {/* 右栏：实例台账 */}
      <Box sx={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
        {!!notice && <Alert severity="success" sx={{ mb: 1.5, flexShrink: 0 }}>{notice}</Alert>}
        {!!driver && !driver.environment?.ok && (
          <Alert severity="warning" sx={{ mb: 1.5, flexShrink: 0 }}>
            {driver.environment.missing.map((m) => m.label).join('、')}
          </Alert>
        )}
        {moveMode && (
          <Alert severity="info" sx={{ mb: 1.5, flexShrink: 0 }}>{t('inst_move_hint', { n: selected.size })}</Alert>
        )}
        <ListShell
          list={list}
          primary={(
            <>
              <Button variant="contained" startIcon={<AddIcon />} onClick={openCreate}>{t('inst_new')}</Button>
              {moveMode ? (
                <>
                  <Button variant="contained" startIcon={<DriveFileMoveOutlinedIcon />}
                    disabled={selected.size === 0}
                    onClick={() => { setMoveGroupId(''); setMoveError(''); setMoveOpen(true); }}>
                    {t('inst_move')}
                  </Button>
                  <Button variant="text" onClick={exitMoveMode}>{t('btn_cancel')}</Button>
                </>
              ) : (
                <Button variant="outlined" startIcon={<DriveFileMoveOutlinedIcon />} onClick={() => setMoveMode(true)}>
                  {t('inst_move')}
                </Button>
              )}
              {/* 回收站：软删除的实例在这里恢复 / 物理删除 */}
              <Button variant="outlined" startIcon={<RestoreFromTrashOutlinedIcon />} onClick={openTrash}>
                {t('trash_btn')}
              </Button>
            </>
          )}
          filters={(
            <FilterChips
              options={[
                { key: 'all', label: t('inst_filter_all') },
                { key: 'running', label: t('st_running') },
                { key: 'stopped', label: t('st_stopped') },
                { key: 'draft', label: t('st_draft') },
                { key: 'failed', label: t('st_failed') },
              ]}
              value={list.filter}
              onChange={list.setFilter}
            />
          )}
          searchPlaceholder={t('inst_search_ph')}
          right={(
            <Tooltip title={t('btn_refresh')}>
              <IconButton size="small" onClick={() => { list.load(); loadGroups(); }}><RefreshIcon fontSize="small" /></IconButton>
            </Tooltip>
          )}
        >
          <Table size="small" stickyHeader>
            <TableHead>
              <TableRow>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>
                  {moveMode ? (
                    <Checkbox size="small" sx={{ p: 0.5 }} checked={allChecked}
                      indeterminate={!allChecked && list.rows.some((r) => selected.has(r.id))}
                      onChange={() => toggleAll(list.rows)} />
                  ) : t('col_op')}
                </TableCell>
                <TableCell sx={{ width: 56 }}>#</TableCell>
                <TableCell>{t('col_status')}</TableCell>
                <TableCell>{t('col_name')}</TableCell>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>{t('col_deploy_mode')}</TableCell>
                <TableCell>{t('col_group')}</TableCell>
                <TableCell>{t('col_package')}</TableCell>
                <TableCell>{t('col_admin')}</TableCell>
                <TableCell>{t('col_ports')}</TableCell>
                <TableCell>{t('col_heartbeat')}</TableCell>
                <TableCell>{t('col_expires')}</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {list.pagedRows.map((row, idx) => {
                const rowBusy = busyId === row.id || BUSY.has(row.status);
                const live = LIVE.has(row.status);
                return (
                  <TableRow key={row.id} hover>
                    {/* 操作列在最左（列表设计规范）；多选模式下换成勾选框 */}
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>
                      {moveMode ? (
                        <Checkbox size="small" sx={{ p: 0.5 }} checked={selected.has(row.id)} onChange={() => toggleRow(row)} />
                      ) : (
                      <RowActions actions={[
                        // 状态相关操作
                        row.status === 'draft' && {
                          icon: <RocketLaunchOutlinedIcon sx={{ fontSize: 18 }} />, title: t('inst_deploy'),
                          color: 'primary', disabled: rowBusy, onClick: () => doDeploy(row),
                        },
                        live && {
                          icon: <StopCircleOutlinedIcon sx={{ fontSize: 18 }} />, title: t('inst_stop'),
                          disabled: rowBusy, onClick: () => doLifecycle(row, 'stop'),
                        },
                        live && {
                          icon: <RestartAltIcon sx={{ fontSize: 18 }} />, title: t('inst_restart'),
                          disabled: rowBusy, onClick: () => doLifecycle(row, 'restart'),
                        },
                        ['stopped', 'failed', 'expired'].includes(row.status) && {
                          icon: <PlayArrowIcon sx={{ fontSize: 18 }} />,
                          title: row.status === 'failed' ? t('inst_retry') : t('inst_start'),
                          color: 'primary', disabled: rowBusy,
                          onClick: () => (row.status === 'failed' ? doDeploy(row, true) : doLifecycle(row, 'start')),
                        },
                        // 打开站点（仅运行中）
                        live && {
                          icon: <WebOutlinedIcon sx={{ fontSize: 17 }} />, title: t('inst_open_app'),
                          onClick: () => openSite(row, 'app'),
                        },
                        live && {
                          icon: <DashboardOutlinedIcon sx={{ fontSize: 17 }} />, title: t('inst_open_console'),
                          onClick: () => openSite(row, 'console'),
                        },
                        // 通用
                        // V2.1 · 交付：生成引导令牌 + 安装命令（远程部署 / 对外交付）
                        {
                          icon: <SendOutlinedIcon sx={{ fontSize: 17 }} />, title: t('dlv_title_short'),
                          onClick: () => setDlvRow(row),
                        },
                        { icon: <MonitorHeartOutlinedIcon sx={{ fontSize: 17 }} />, title: t('hb_title'), onClick: () => openHealth(row) },
                        { icon: <ArticleOutlinedIcon sx={{ fontSize: 17 }} />, title: t('inst_log'), onClick: () => openLog(row, 'server') },
                        { icon: <EditOutlinedIcon sx={{ fontSize: 17 }} />, title: t('btn_edit'), onClick: () => openEdit(row) },
                        { icon: <DeleteOutlineIcon sx={{ fontSize: 17 }} />, title: t('btn_delete'), onClick: () => removeInstance(row) },
                      ]} />
                      )}
                    </TableCell>
                    <TableCell sx={{ color: 'text.secondary', fontSize: 12 }}>{list.page * list.rowsPerPage + idx + 1}</TableCell>
                    <TableCell>
                      <Stack direction="row" spacing={0.5} alignItems="center">
                        {rowBusy && <CircularProgress size={12} />}
                        <StatusChip status={row.status} colorMap={STATUS_COLOR} />
                      </Stack>
                    </TableCell>
                    <TableCell sx={{ fontWeight: 600 }}>
                      {row.name}
                      {/* V2.1 · 版本：`当前 → 目标`（有升级任务时）；无目标版本只显示当前版本 */}
                      {(row.applied_pkg_version || row.version || row.target_version) && (
                        <Typography variant="caption" display="block" color="text.secondary"
                          sx={{ fontWeight: 400, fontFamily: 'monospace', fontSize: 11 }}>
                          {row.applied_pkg_version || row.version || '—'}
                          {row.target_version && row.target_version !== (row.applied_pkg_version || row.version)
                            ? ` → ${row.target_version}` : ''}
                        </Typography>
                      )}
                    </TableCell>
                    {/* 部署方式：云托管 = 实例跑在我们服务器上（由我们代管）；
                        私有化部署 = 装到客户自己的机器（目标机持引导令牌接入，终端不持有其凭据） */}
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>
                      <Chip size="small" variant="outlined"
                        color={row.deploy_mode === 'remote' ? 'info' : 'default'}
                        label={row.deploy_mode === 'remote' ? t('deploy_remote') : t('deploy_local')} />
                    </TableCell>
                    <TableCell>
                      {row.group_name
                        ? <Chip size="small" variant="outlined" label={row.group_name} />
                        : <Typography variant="body2" color="text.disabled">{t('grp_ungrouped')}</Typography>}
                    </TableCell>
                    {/* 所属套餐（决定该实例的菜单 / 单功能 / 四类配额；未挂 = 不限）*/}
                    <TableCell sx={{ fontSize: 12 }}>
                      {row.package_name || <Typography component="span" variant="body2" color="text.disabled">—</Typography>}
                    </TableCell>
                    <TableCell sx={{ fontFamily: 'monospace', fontSize: 12 }}>{row.admin_username || '—'}</TableCell>
                    <TableCell sx={{ fontFamily: 'monospace', fontSize: 12, color: 'text.secondary' }}>
                      {row.app_port || '-'} / {row.console_port || '-'} / {row.server_port || '-'}
                    </TableCell>
                    <TableCell>
                      <Stack direction="row" spacing={0.75} alignItems="center">
                        <Box sx={{
                          width: 7, height: 7, borderRadius: '50%', flexShrink: 0,
                          bgcolor: hbOnline(row.last_heartbeat_at) ? 'success.main' : 'text.disabled',
                        }} />
                        <Typography variant="body2" sx={{ fontSize: 12 }}
                          color={row.last_heartbeat_at ? 'text.secondary' : 'text.disabled'}>
                          {row.last_heartbeat_at ? relTime(row.last_heartbeat_at, t) : t('hb_never')}
                        </Typography>
                      </Stack>
                    </TableCell>
                    <TableCell>{row.license_expires_at || '—'}</TableCell>
                  </TableRow>
                );
              })}
              {!list.loading && list.pagedRows.length === 0 && (
                <EmptyState variant="row" colSpan={11} title={t('inst_empty')} />
              )}
            </TableBody>
          </Table>
        </ListShell>
      </Box>

      {/* 实例弹窗 */}
      <FormShell
        open={!!dialog}
        onClose={() => { setDialog(null); setShowAdminPwd(false); }}
        title={dialog && dialog.mode === 'create' ? t('inst_new') : t('inst_edit')}
        busy={busy}
        error={formError}
        onSubmit={submitInstance}
        submitLabel={t('btn_save')}
      >
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField label={t('inst_name')} placeholder={t('inst_name_ph')} value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })} required fullWidth />
          <TextField select label={t('inst_group')} value={form.groupId}
            onChange={(e) => setForm({ ...form, groupId: e.target.value })} fullWidth>
            {groupOptions.map((o) => <MenuItem key={o.id} value={o.id}>{o.label}</MenuItem>)}
          </TextField>
          {/* 初始管理员：**仅新建时填写**（实例中台首次启动用它播种登录账号；编辑不出现） */}
          {dialog && dialog.mode === 'create' && (
            <Stack direction="row" spacing={2}>
              <TextField label={t('inst_admin_account')} helperText={t('inst_admin_account_hint')}
                value={form.adminUsername}
                onChange={(e) => setForm({ ...form, adminUsername: e.target.value })}
                name="jai_inst_admin_user" autoComplete="off" fullWidth />
              <TextField label={t('inst_admin_password')} helperText={t('inst_admin_password_hint')}
                type={showAdminPwd ? 'text' : 'password'} value={form.adminPassword}
                onChange={(e) => setForm({ ...form, adminPassword: e.target.value })}
                name="jai_inst_admin_pwd" autoComplete="new-password" fullWidth
                InputProps={{
                  endAdornment: (
                    <InputAdornment position="end">
                      <IconButton size="small" edge="end" tabIndex={-1}
                        aria-label={showAdminPwd ? t('pwd_hide') : t('pwd_show')}
                        onClick={() => setShowAdminPwd((v) => !v)}>
                        {showAdminPwd
                          ? <VisibilityOffOutlinedIcon fontSize="small" />
                          : <VisibilityOutlinedIcon fontSize="small" />}
                      </IconButton>
                    </InputAdornment>
                  ),
                }} />
            </Stack>
          )}
          <TextField label={t('inst_admin_email')} helperText={t('inst_admin_email_hint')}
            value={form.adminEmail} onChange={(e) => setForm({ ...form, adminEmail: e.target.value })} fullWidth />
          <Stack direction="row" spacing={2}>
            <TextField label={t('inst_expires')} type="date" value={form.expiresAt}
              onChange={(e) => setForm({ ...form, expiresAt: e.target.value })}
              InputLabelProps={{ shrink: true }} fullWidth />
            <TextField label={t('inst_grace')} type="number" value={form.graceDays}
              onChange={(e) => setForm({ ...form, graceDays: e.target.value })} sx={{ width: 140 }} />
          </Stack>
          {/* 对外地址码（设计说明 §4）：留空 = 自动生成 8 位随机码；可自定义 4~32 位 */}
          <Box>
            <Typography variant="body2" sx={{ fontWeight: 600 }}>{t('inst_slug')}</Typography>
            <Typography variant="caption" color="text.secondary">{t('inst_slug_hint')}</Typography>
            <Divider sx={{ my: 1 }} />
            <TextField size="small" fullWidth value={form.slug}
              placeholder={t('inst_slug_ph')}
              onChange={(e) => setForm({ ...form, slug: e.target.value })}
              helperText={slugPreview ? `${t('inst_slug_preview')}：${slugPreview}` : t('inst_domain_unset')}
              InputProps={{ sx: { fontFamily: 'monospace' } }} />
            {dialog && dialog.mode === 'edit' && (
              <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>
                {t('inst_slug_edit_hint')}
              </Typography>
            )}
          </Box>
          {/* 套餐（2026-10-14 起取代原「手勾启用菜单」）：菜单 / 操作按钮权限 / 三类配额全部来自套餐 */}
          <Box>
            <Typography variant="body2" sx={{ fontWeight: 600 }}>{t('inst_package')}</Typography>
            <Typography variant="caption" color="text.secondary">{t('inst_package_hint')}</Typography>
            <Divider sx={{ my: 1 }} />
            {packages.length === 0 ? (
              <Alert severity="warning">{t('inst_package_none')}</Alert>
            ) : (
              <>
                <TextField select size="small" value={form.packageId}
                  onChange={(e) => setForm({ ...form, packageId: e.target.value })} fullWidth>
                  {packages.map((p) => (
                    <MenuItem key={p.id} value={p.id}>{`${p.name}（${t('pkg_menu_count', { n: p.menus.length })}）`}</MenuItem>
                  ))}
                </TextField>
                <PackageSummary pkg={packages.find((p) => p.id === form.packageId)} />
              </>
            )}
          </Box>
        </Stack>
      </FormShell>

      {/* 分组新建/编辑弹窗（与中台用户管理同款：含「上级分组」，两级） */}
      <FormShell
        open={!!gDialog}
        onClose={() => setGDialog(null)}
        title={gDialog && gDialog.id ? t('grp_edit') : t('grp_new')}
        busy={gBusy}
        error={gError}
        onSubmit={submitGroup}
        submitLabel={t('btn_save')}
        maxWidth="xs"
      >
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField autoFocus size="small" fullWidth
            label={t('grp_name')}
            placeholder={t('grp_name_ph')}
            value={(gDialog && gDialog.name) || ''}
            onChange={(e) => setGDialog((s) => ({ ...s, name: e.target.value }))} />
          <TextField select size="small" fullWidth
            label={t('grp_parent')}
            value={(gDialog && gDialog.parentId) || ''}
            onChange={(e) => setGDialog((s) => ({ ...s, parentId: e.target.value }))}>
            <MenuItem value="">{t('grp_parent_none')}</MenuItem>
            {parentOptions.map((g) => (
              <MenuItem key={g.value} value={g.value}>{g.label}</MenuItem>
            ))}
          </TextField>
        </Stack>
      </FormShell>

      {/* 批量调整分组弹窗（多选模式下确认目标分组）——与中台用户管理同款 */}
      <FormShell
        open={moveOpen} onClose={() => setMoveOpen(false)}
        title={t('inst_move')}
        busy={moving} error={moveError}
        onSubmit={doMove}
        submitLabel={t('btn_save')}
      >
        <Typography variant="body2" sx={{ mt: 1, mb: 2 }}>
          {t('inst_move_for', { n: selected.size })}
        </Typography>
        <TextField select size="small" fullWidth autoFocus
          label={t('col_group')}
          value={moveGroupId}
          onChange={(e) => setMoveGroupId(e.target.value)}>
          <MenuItem value="">{t('grp_ungrouped')}</MenuItem>
          {groupOptions.filter((o) => o.id).map((o) => (
            <MenuItem key={o.id} value={o.id}>{o.label}</MenuItem>
          ))}
        </TextField>
      </FormShell>

      {/* M3 · 心跳健康看板 */}
      <Dialog open={!!hbDlg} onClose={() => setHbDlg(null)} maxWidth="sm" fullWidth>
        <DialogTitle sx={{ fontWeight: 700, pb: 1 }}>
          {t('hb_title')} · {(hbDlg && hbDlg.inst && hbDlg.inst.name) || ''}
        </DialogTitle>
        <DialogContent>
          {hbDlg && hbDlg.loading && <PageLoading size={22} py={4} />}
          {hbDlg && hbDlg.error && <Alert severity="error" sx={{ mb: 2 }}>{hbDlg.error}</Alert>}
          {hbDlg && !hbDlg.loading && hbDlg.data && (
            <Stack spacing={1.5} sx={{ mt: 0.5 }}>
              <Stack direction="row" spacing={1} alignItems="center">
                <Chip size="small" variant="outlined"
                  color={hbDlg.data.online ? 'success' : (hbDlg.data.lastHeartbeatAt ? 'default' : 'warning')}
                  label={hbDlg.data.online ? t('hb_online') : (hbDlg.data.lastHeartbeatAt ? t('hb_offline') : t('hb_never'))} />
                {hbDlg.data.pendingAdminReset && <Chip size="small" variant="outlined" color="warning" label={t('hb_pending_reset')} />}
              </Stack>
              <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1 }}>
                <InfoRow layout="stack" label={t('hb_last')} value={fmtDateTime(hbDlg.data.lastHeartbeatAt) || '—'} />
                <InfoRow layout="stack" label={t('hb_registered')} value={fmtDateTime(hbDlg.data.registeredAt) || '—'} />
                <InfoRow layout="stack" label={t('hb_version')} value={(hbDlg.data.lastReport && hbDlg.data.lastReport.version) || '—'} />
                <InfoRow layout="stack" label={t('hb_applied')} value={String(hbDlg.data.appliedVersion || 0)} />
                <InfoRow layout="stack" label={t('hb_admin_email')} value={hbDlg.data.reportedAdminEmail || '—'} />
              </Box>
              {hbDlg.resetPw && (
                <Alert severity="success">
                  {t('hb_reset_queued')}
                  {/* 密码 + 复制按钮**同一行**（2026-10-26 用户要求：按钮跟在密码后面，不做右上角 action） */}
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mt: 0.5, flexWrap: 'wrap' }}>
                    <Box sx={{ fontFamily: 'monospace', fontWeight: 700, fontSize: 15 }}>{hbDlg.resetPw}</Box>
                    <Button size="small" color="inherit" variant="outlined"
                      startIcon={<ContentCopyIcon sx={{ fontSize: 15 }} />}
                      onClick={() => copyPassword(hbDlg.resetPw)}
                      sx={{ py: 0, minWidth: 0, fontSize: 12, whiteSpace: 'nowrap' }}>
                      {copiedPw ? t('btn_copied') : t('btn_copy')}
                    </Button>
                  </Box>
                  {/* 手抄易错（1/l、0/o 与结尾 !）→ 引导复制 */}
                  <Typography variant="caption" sx={{ display: 'block', mt: 0.75 }}>
                    {t('hb_reset_copy_hint')}
                  </Typography>
                </Alert>
              )}
              <Box>
                <Typography variant="caption" sx={{ color: 'text.secondary', fontWeight: 600 }}>{t('hb_records')}</Typography>
                <Box sx={{ mt: 0.5, maxHeight: 220, overflow: 'auto', border: 1, borderColor: 'divider', borderRadius: 2 }}>
                  {(hbDlg.data.heartbeats || []).length === 0
                    ? <Typography variant="body2" sx={{ p: 2, color: 'text.disabled' }}>{t('hb_empty')}</Typography>
                    : (hbDlg.data.heartbeats || []).map((h, i) => (
                      <Stack key={`${h.reportedAt}-${i}`} direction="row" justifyContent="space-between"
                        sx={{ px: 1.5, py: 0.75, borderBottom: i === hbDlg.data.heartbeats.length - 1 ? 0 : 1, borderColor: 'divider' }}>
                        <Typography variant="body2" sx={{ fontSize: 12 }}>{fmtDateTime(h.reportedAt)}</Typography>
                        <Typography variant="body2" sx={{ fontSize: 12, color: 'text.secondary', fontFamily: 'monospace' }}>
                          v{h.version || '—'} / cfg#{h.menus ? h.menus.length : 0}
                        </Typography>
                      </Stack>
                    ))}
                </Box>
              </Box>

              {/* V2.1 · 升级记录：当前版本 / 目标版本 / 最近若干次结果（含回滚） */}
              {hbDlg.upgrades && (
                <Box>
                  <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 0.5 }}>
                    <Typography variant="caption" sx={{ color: 'text.secondary', fontWeight: 600 }}>
                      {t('upg_title')}：<Box component="span" sx={{ fontFamily: 'monospace' }}>
                        {hbDlg.upgrades.currentVersion || '—'}
                        {hbDlg.upgrades.targetVersion && hbDlg.upgrades.targetVersion !== hbDlg.upgrades.currentVersion
                          ? ` → ${hbDlg.upgrades.targetVersion}` : ''}
                      </Box>
                    </Typography>
                    {/* 升级按钮：选可用版本 → 写 target_version，agent 下次心跳自动拉包执行 */}
                    <Button size="small" variant="outlined" startIcon={<ArrowUpwardIcon />}
                      onClick={openUpgradeDlg} disabled={upgBusy}>{t('upg_btn')}</Button>
                  </Stack>
                  {upgDlg && (
                    <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}>
                      <Select size="small" value={upgVersion} onChange={(e) => setUpgVersion(e.target.value)}
                        displayEmpty sx={{ minWidth: 140, fontSize: 13 }}>
                        <MenuItem value="" disabled>{t('upg_pick_version')}</MenuItem>
                        {(upgVersions || []).map((v) => (
                          <MenuItem key={v.version} value={v.version} sx={{ fontSize: 13 }}>
                            {v.version}（{v.size ? `${(v.size / 1024).toFixed(0)}KB` : '—'}）
                          </MenuItem>
                        ))}
                      </Select>
                      <Button size="small" variant="contained" disabled={upgBusy || !upgVersion} onClick={submitUpgrade}>
                        {t('upg_confirm')}
                      </Button>
                      <Button size="small" onClick={() => setUpgDlg(false)}>{t('btn_cancel')}</Button>
                    </Stack>
                  )}
                  {upgError && <Alert severity="error" sx={{ mb: 1 }}>{upgError}</Alert>}
                  <Box sx={{ mt: 0.5, maxHeight: 180, overflow: 'auto', border: 1, borderColor: 'divider', borderRadius: 2 }}>
                    {(hbDlg.upgrades.jobs || []).length === 0
                      ? <Typography variant="body2" sx={{ p: 2, color: 'text.disabled' }}>{t('upg_empty')}</Typography>
                      : (hbDlg.upgrades.jobs || []).map((j) => (
                        <Stack key={j.id} direction="row" justifyContent="space-between" alignItems="center"
                          sx={{ px: 1.5, py: 0.75, borderBottom: 1, borderColor: 'divider', '&:last-child': { borderBottom: 0 } }}>
                          <Typography variant="body2" sx={{ fontSize: 12, fontFamily: 'monospace' }}>
                            {j.from_version || '—'} → {j.to_version}
                          </Typography>
                          <Stack direction="row" spacing={1} alignItems="center">
                            <Chip size="small" variant="outlined" color={UPG_ST_COLOR[j.status] || 'default'}
                              label={t(UPG_ST_KEY[j.status] || 'upg_st_pending')} />
                            <Typography variant="caption" color="text.secondary">
                              {fmtDateTime(j.finished_at)}
                            </Typography>
                          </Stack>
                        </Stack>
                      ))}
                  </Box>
                </Box>
              )}

              {/* M4 · 授权（到期日 / 剩余天数 / 续期） */}
              {hbDlg.lic && hbDlg.lic.overview && (
                <Box sx={{ border: 1, borderColor: 'divider', borderRadius: 2, p: 1.5 }}>
                  <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}>
                    <Typography variant="caption" sx={{ fontWeight: 600, color: 'text.secondary' }}>{t('lic_title')}</Typography>
                    <Chip size="small" variant="outlined"
                      color={LIC_COLOR[hbDlg.lic.overview.status] || 'default'}
                      label={t(`lic_st_${hbDlg.lic.overview.status}`)} />
                  </Stack>
                  <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1 }}>
                    <InfoRow layout="stack" label={t('lic_expires')} value={fmtDate(hbDlg.lic.overview.expiresAt) || '—'} />
                    <InfoRow layout="stack" label={t('lic_days_left')} value={hbDlg.lic.overview.daysLeft == null ? '—' : String(hbDlg.lic.overview.daysLeft)} />
                    <InfoRow layout="stack" label={t('lic_grace_days')} value={String(hbDlg.lic.overview.graceDays || 0)} />
                    <InfoRow layout="stack" label={t('lic_key_fp')} value={(hbDlg.lic.keyFingerprint || '—')} />
                  </Box>
                  <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 1.5 }}>
                    <TextField size="small" type="date" label={t('lic_renew_date')}
                      value={hbDlg.renewDate || ''}
                      onChange={(e) => setHbDlg((s) => ({ ...s, renewDate: e.target.value }))}
                      InputLabelProps={{ shrink: true }} sx={{ width: 190 }} />
                    <Button size="small" variant="contained" disabled={hbDlg.renewBusy} onClick={doRenew}>
                      {t('lic_renew')}
                    </Button>
                  </Stack>
                </Box>
              )}

              {/* M4-10 · 危险区：物理删除（不可恢复） */}
              <Box sx={{ border: 1, borderColor: 'error.light', borderRadius: 2, p: 1.5 }}>
                <Typography variant="caption" sx={{ fontWeight: 600, color: 'error.main' }}>{t('inst_danger')}</Typography>
                <Stack direction="row" spacing={1} alignItems="center" sx={{ mt: 0.5, flexWrap: 'wrap' }}>
                  <Button size="small" color="error" variant="outlined"
                    disabled={hbDlg.purgeBusy} onClick={doPurge}>{t('inst_purge')}</Button>
                  <Typography variant="caption" color="text.secondary">{t('inst_purge_hint')}</Typography>
                </Stack>
              </Box>
            </Stack>
          )}
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2, justifyContent: 'space-between' }}>
          <Button color="warning" startIcon={<LockResetOutlinedIcon />}
            disabled={!hbDlg || hbDlg.loading || hbDlg.resetBusy} onClick={doResetPassword}>
            {t('hb_reset')}
          </Button>
          <Button onClick={() => setHbDlg(null)}>{t('btn_close')}</Button>
        </DialogActions>
      </Dialog>

      {/* 回收站（2026-10-15）：软删除实例（数据保留）→ 恢复 / 物理删除 */}
      <Dialog open={!!trash} onClose={() => setTrash(null)} maxWidth="sm" fullWidth>
        <DialogTitle sx={{ fontWeight: 700, pb: 1 }}>{t('trash_title')}</DialogTitle>
        <DialogContent>
          {trash && trash.loading && <PageLoading size={22} py={4} />}
          {trash && trash.error && <Alert severity="error" sx={{ mb: 1 }}>{trash.error}</Alert>}
          {trash && !trash.loading && trash.rows.length === 0 && (
            <Typography variant="body2" sx={{ py: 3, color: 'text.disabled' }}>{t('trash_empty')}</Typography>
          )}
          {trash && !trash.loading && trash.rows.length > 0 && (
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell>{t('col_name')}</TableCell>
                  <TableCell>{t('trash_col_prev')}</TableCell>
                  <TableCell>{t('trash_col_deleted')}</TableCell>
                  <TableCell sx={{ width: 130 }}>{t('col_op')}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {trash.rows.map((r) => (
                  <TableRow key={r.id} hover>
                    <TableCell sx={{ fontWeight: 600 }}>{r.name}</TableCell>
                    <TableCell>
                      <StatusChip status={r.prev_status || 'stopped'} colorMap={STATUS_COLOR} />
                    </TableCell>
                    <TableCell sx={{ color: 'text.secondary', fontSize: 12 }}>
                      {fmtDateTime(r.deleted_at) || '—'}
                    </TableCell>
                    <TableCell sx={{ whiteSpace: 'nowrap' }}>
                      <Button size="small" onClick={() => doRestore(r)}>{t('trash_restore')}</Button>
                      <Button size="small" color="error" onClick={() => doTrashPurge(r)}>{t('btn_delete')}</Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
          <Typography variant="caption" sx={{ display: 'block', mt: 1.5, color: 'text.secondary' }}>
            {t('trash_tip')}
          </Typography>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setTrash(null)}>{t('btn_close')}</Button>
        </DialogActions>
      </Dialog>

      {/* 日志弹窗 */}
      <Dialog open={!!logDlg} onClose={() => setLogDlg(null)} maxWidth="md" fullWidth>
        <DialogTitle sx={{ fontWeight: 700, pb: 1 }}>
          {t('inst_log_title', { name: (logDlg && logDlg.inst && logDlg.inst.name) || '' })}
        </DialogTitle>
        <DialogContent>
          <Stack direction="row" spacing={1} sx={{ mb: 1 }}>
            <Button size="small" variant={logDlg && logDlg.which === 'server' ? 'contained' : 'outlined'}
              onClick={() => logDlg && openLog(logDlg.inst, 'server')}>server</Button>
            <Button size="small" variant={logDlg && logDlg.which === 'web' ? 'contained' : 'outlined'}
              onClick={() => logDlg && openLog(logDlg.inst, 'web')}>web</Button>
            <Button size="small" onClick={() => logDlg && openLog(logDlg.inst, logDlg.which)}>{t('inst_log_refresh')}</Button>
          </Stack>
          <CodeBlock maxHeight={420} radius={2}>
            {logDlg && logDlg.loading
              ? <CircularProgress size={18} />
              : ((logDlg && logDlg.text) || t('inst_log_empty'))}
          </CodeBlock>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <Button onClick={() => setLogDlg(null)}>{t('btn_close')}</Button>
        </DialogActions>
      </Dialog>

      {/* ⚠️ useConfirm 的弹窗必须渲染进 JSX，否则确认永远挂起（点在按钮上没反应） */}
      {confirmDialog}
      {/* V2.1 · 交付（远程部署）：引导令牌 + 安装命令 */}
      <DeliveryDialog open={!!dlvRow} instance={dlvRow} onClose={() => setDlvRow(null)} />
    </Box>
  );
}

/** 配额展示：0（或空）= 不限 */
function quotaText(n, t) {
  return Number(n) > 0 ? String(n) : t('pkg_unlimited');
}

/** 所选套餐摘要（新建 / 改绑实例弹窗内展示） */
function PackageSummary({ pkg }) {
  const t = useT();
  if (!pkg) return null;
  const featCount = pkg.menus.reduce((n, m) => n + ((m.features && m.features.length) || 0), 0);
  return (
    <Box sx={{ mt: 1.5 }}>
      <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
        <Chip size="small" variant="outlined" label={t('pkg_menu_count', { n: pkg.menus.length })} />
        <Chip size="small" variant="outlined" label={t('pkg_action_count', { n: featCount })} />
        <Chip size="small" variant="outlined" label={`${t('pkg_users')}：${quotaText(pkg.maxUsers, t)}`} />
        <Chip size="small" variant="outlined" label={`${t('pkg_invites')}：${quotaText(pkg.maxInvites, t)}`} />
        <Chip size="small" variant="outlined" label={`${t('pkg_workflows')}：${quotaText(pkg.maxWorkflows, t)}`} />
        <Chip size="small" variant="outlined" label={`${t('pkg_accounts')}：${quotaText(pkg.maxConsoleAccounts, t)}`} />
      </Stack>
      {!!pkg.description && (
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1 }}>{pkg.description}</Typography>
      )}
    </Box>
  );
}

/** 在线判定：3 分钟内有过心跳（与后端 agent-api.instanceHealth 同口径） */
function hbOnline(iso) {
  if (!iso) return false;
  const t0 = new Date(iso).getTime();
  return Number.isFinite(t0) && (Date.now() - t0 < 3 * 60 * 1000);
}

/** 相对时间（心跳列；越近越「刚刚」） */
function relTime(iso, t) {
  const t0 = new Date(iso).getTime();
  if (!Number.isFinite(t0)) return '—';
  const s = Math.max(0, Math.round((Date.now() - t0) / 1000));
  if (s < 60) return t('hb_just_now');
  if (s < 3600) return t('hb_min_ago', { n: Math.round(s / 60) });
  if (s < 86400) return t('hb_hour_ago', { n: Math.round(s / 3600) });
  return t('hb_day_ago', { n: Math.round(s / 86400) });
}


function totalCount(groups) {
  const n = (groups.tree || []).reduce((s, g) => s + (g.count || 0) + (g.children || []).reduce((x, c) => x + (c.count || 0), 0), 0);
  return n + ((groups.ungrouped && groups.ungrouped.count) || 0);
}
