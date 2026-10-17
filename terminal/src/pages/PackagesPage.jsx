/**
 * 终端管理平台 · 套餐管理（2026-10-14，口径按用户定稿）
 *
 * 套餐 = 对中台功能的细致化配置：
 *   · 菜单：**整个菜单开 / 关**（不细分增删改查）
 *   · 单功能按钮：仅 3 个（工作流「AI 优化工作流」；中台账号页「调整中台菜单」「工单设置」）
 *   · 数量上限：**4 类**（用户账号 / 邀请码 / 工作流 / 中台账号；留空或 0 = 不限）
 *
 * 新建实例时选套餐，配置经心跳下发到实例侧生效。
 * UI 规范同终端其它列表页：操作列最左（仅图标）→ # → 状态 → 其余；弹窗首元素 mt: 1。
 */
import React, { useEffect, useMemo, useState } from 'react';
import {
  Box, Stack, Button, Typography, IconButton, Tooltip, Table, TableHead, TableBody,
  TableRow, TableCell, Chip, TextField, Divider, Alert, CircularProgress, Checkbox,
  FormControlLabel, Paper, Drawer, ButtonBase, Dialog, DialogTitle, DialogContent, DialogActions,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import ArrowUpwardIcon from '@mui/icons-material/ArrowUpward';
import ArrowDownwardIcon from '@mui/icons-material/ArrowDownward';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import BlockOutlinedIcon from '@mui/icons-material/BlockOutlined';
import PlayCircleOutlineIcon from '@mui/icons-material/PlayCircleOutline';
import CloseIcon from '@mui/icons-material/Close';
import { useCrudList } from '@shared/hooks/useCrudList';
import { useConfirm } from '@shared/components/ConfirmDialog';
import FilterChips from '@shared/components/FilterChips';
import ListShell from '../components/ListShell';
import FormShell from '../components/FormShell';
import { STATUS_COLOR } from '../statusStyle';
import RowActions from '@shared/components/RowActions';
import { api } from '../api';
import { useT } from '../i18n';

const QUOTA_MAX = 100000;
const fn = (iso) => (iso ? String(iso).replace('T', ' ').slice(0, 16) : '-');
const quotaText = (n, t) => (Number(n) > 0 ? String(n) : t('pkg_unlimited'));

export default function PackagesPage() {
  const t = useT();
  const [confirmDialog, confirm] = useConfirm();

  const [catalog, setCatalog] = useState([]);      // 15 个菜单
  const [features, setFeatures] = useState({});    // 菜单 → 该菜单的单功能按钮清单
  const [quotaDefs, setQuotaDefs] = useState([]);  // 4 类配额定义（顺序/文案由后端字典给）
  const [dialog, setDialog] = useState(null);      // { mode: 'create'|'edit', pkg? }
  const [form, setForm] = useState(emptyForm());
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState('');
  const [notice, setNotice] = useState('');
  const [instDlg, setInstDlg] = useState(null);    // 占用实例侧拉：{ pkg, data, loading, error }
  // 中台菜单顺序（2026-10-17；全局一套，与套餐无关）
  const [menuDlg, setMenuDlg] = useState(null);    // [{key,label,group}]（打开时按当前生效顺序初始化）
  const [menuBusy, setMenuBusy] = useState(false);
  const [menuError, setMenuError] = useState('');

  const list = useCrudList({
    fetcher: async () => (await api.packages()).packages || [],
    filterFn: (f) => (row) => f === 'all' || row.status === f,
    searchFn: (kw) => (row) => String(row.name || '').toLowerCase().includes(kw),
  });

  function emptyForm() {
    return { id: '', name: '', description: '', note: '', quotas: {}, menus: {} };
  }

  const flash = (msg) => { setNotice(msg); setTimeout(() => setNotice(''), 3000); };

  useEffect(() => {
    api.menuCatalog()
      .then((r) => {
        setCatalog(r.catalog || []);
        setFeatures(r.features || {});
        setQuotaDefs(r.quotas || []);
      })
      .catch(() => {});
  }, []);

  const featsOf = (menuKey) => features[menuKey] || [];

  /**
   * 中台菜单顺序（2026-10-17）。
   * 全局一套配置，随配置下发到**所有实例**；实例中台侧对应入口已设为只读，统一在这里调。
   * 只调**顺序**（上移 / 下移）—— 名称沿用各端 i18n 默认（避免切语言后名不动）。
   */
  const openMenuCfg = async () => {
    setMenuError('');
    setMenuBusy(true);
    try {
      const [cfg, saved] = await Promise.all([api.consoleMenu(), api.menuCatalog()]);
      const cur = (saved && saved.items) || cfg.items || {};
      const items = (cfg.catalog || []).map((m) => ({ ...m }));
      items.sort((a, b) => ((cur[a.key] && cur[a.key].sort) ?? 100 + items.indexOf(a)) - ((cur[b.key] && cur[b.key].sort) ?? 100 + items.indexOf(b)));
      setMenuDlg(items);
    } catch (e) {
      setMenuError(String((e && e.message) || e));
    } finally {
      setMenuBusy(false);
    }
  };

  const moveMenu = (index, dir) => {
    setMenuDlg((items) => {
      const next = [...items];
      const to = index + dir;
      if (to < 0 || to >= next.length) return items;
      [next[index], next[to]] = [next[to], next[index]];
      return next;
    });
  };

  const saveMenuCfg = async () => {
    if (!menuDlg) return;
    setMenuBusy(true);
    setMenuError('');
    try {
      await api.saveConsoleMenu(menuDlg.map((m, i) => ({ key: m.key, sort: i + 1 })));
      setNotice(t('pkg_console_menu_saved'));
      setMenuDlg(null);
    } catch (e) {
      setMenuError(String((e && e.message) || e));
    } finally {
      setMenuBusy(false);
    }
  };

  const openCreate = () => {
    // 配额初始值 = 字典里的出厂默认（用户/邀请码/中台账号不限，工作流 100）
    const q = {};
    for (const d of quotaDefs) q[d.key] = d.dft ? String(d.dft) : '';
    setForm({ ...emptyForm(), quotas: q });
    setFormError('');
    setDialog({ mode: 'create' });
  };

  const openEdit = (pkg) => {
    const menus = {};
    for (const m of pkg.menus || []) menus[m.key] = [...(m.features || [])];
    const q = {};
    for (const d of quotaDefs) {
      const v = pkg[d.key];
      q[d.key] = v ? String(v) : '';
    }
    setForm({
      id: pkg.id,
      name: pkg.name || '',
      description: pkg.description || '',
      note: pkg.note || '',
      quotas: q,
      menus,
    });
    setFormError('');
    setDialog({ mode: 'edit', pkg });
  };

  /** 菜单整体开关（勾上 = 启用该菜单；单功能默认不勾，按需再开） */
  const toggleMenu = (m, checked) => {
    const next = { ...form.menus };
    if (checked) next[m.key] = next[m.key] || [];
    else delete next[m.key];
    setForm({ ...form, menus: next });
  };

  const toggleFeature = (menuKey, featureKey) => {
    const cur = form.menus[menuKey] || [];
    const has = cur.includes(featureKey);
    const val = has ? cur.filter((k) => k !== featureKey) : [...cur, featureKey];
    setForm({ ...form, menus: { ...form.menus, [menuKey]: val } });
  };

  const menuCount = Object.keys(form.menus).length;
  const featureCount = Object.values(form.menus).reduce((n, f) => n + f.length, 0);

  const submit = async () => {
    if (!String(form.name || '').trim()) { setFormError(t('pkg_need_name')); return; }
    if (menuCount === 0) { setFormError(t('pkg_need_menu')); return; }
    setBusy(true);
    setFormError('');
    try {
      const payload = {
        name: form.name.trim(),
        description: form.description.trim(),
        note: form.note.trim(),
        menus: Object.entries(form.menus).map(([key, f]) => ({ key, features: f })),
      };
      for (const d of quotaDefs) {
        const raw = form.quotas[d.key];
        payload[d.key] = (raw === '' || raw == null) ? 0 : Number(raw);
      }
      if (dialog.mode === 'create') await api.createPackage(payload);
      else await api.updatePackage(form.id, payload);
      setDialog(null);
      flash(t(dialog.mode === 'create' ? 'pkg_created_ok' : 'pkg_saved_ok'));
      await list.load();
    } catch (err) {
      setFormError(err.message || String(err));
    } finally {
      setBusy(false);
    }
  };

  const toggleStatus = async (pkg) => {
    try {
      await api.setPackageStatus(pkg.id, pkg.status === 'active' ? 'disabled' : 'active');
      flash(t('pkg_status_ok'));
      await list.load();
    } catch (err) {
      list.setError(err.message || String(err));
    }
  };

  /** 「占用实例」列点击 → 右侧抽屉列出该套餐占用的实例 */
  const openInstances = async (pkg) => {
    setInstDlg({ pkg, data: null, loading: true, error: '' });
    try {
      const r = await api.packageInstances(pkg.id);
      setInstDlg({ pkg, data: r, loading: false, error: '' });
    } catch (err) {
      setInstDlg({ pkg, data: null, loading: false, error: err.message || String(err) });
    }
  };

  const remove = async (pkg) => {
    const okd = await confirm({
      title: t('pkg_del_title'),
      message: t('pkg_del_msg', { name: pkg.name }),
      danger: true,
      confirmLabel: t('btn_delete'),
    });
    if (!okd) return;
    try {
      await api.deletePackage(pkg.id);
      flash(t('pkg_deleted_ok'));
      await list.load();
    } catch (err) {
      list.setError(err.message || String(err));
    }
  };

  // 按 group 分组渲染菜单勾选（运营管理 / 系统管理）
  const groups = useMemo(() => {
    const out = [];
    for (const m of catalog) {
      const g = out.find((x) => x.name === m.group);
      if (g) g.items.push(m);
      else out.push({ name: m.group, items: [m] });
    }
    return out;
  }, [catalog]);

  return (
    <Box sx={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column' }}>
      {!!notice && <Alert severity="success" sx={{ mb: 1.5, flexShrink: 0 }}>{notice}</Alert>}

      <ListShell
        list={list}
        primary={(
          <>
            <Button variant="contained" startIcon={<AddIcon />} onClick={openCreate}>{t('pkg_new')}</Button>
            {/* 中台菜单顺序（全局一套，所有实例共用；与套餐无关） */}
            <Button variant="outlined" startIcon={<ArrowUpwardIcon />} onClick={openMenuCfg}>{t('pkg_console_menu')}</Button>
          </>
        )}
        filters={(
          <FilterChips
            options={[
              { key: 'all', label: t('pkg_filter_all') },
              { key: 'active', label: t('st_normal') },
              { key: 'disabled', label: t('st_disabled') },
            ]}
            value={list.filter}
            onChange={list.setFilter}
          />
        )}
        searchPlaceholder={t('pkg_search_ph')}
      >
        <Table size="small" stickyHeader>
          <TableHead>
            <TableRow>
              <TableCell sx={{ whiteSpace: 'nowrap' }}>{t('col_op')}</TableCell>
              <TableCell sx={{ width: 56 }}>#</TableCell>
              <TableCell>{t('col_status')}</TableCell>
              <TableCell>{t('pkg_col_name')}</TableCell>
              <TableCell sx={{ minWidth: 160 }}>{t('pkg_col_note')}</TableCell>
              <TableCell>{t('pkg_col_menus')}</TableCell>
              <TableCell>{t('pkg_col_users')}</TableCell>
              <TableCell>{t('pkg_col_invites')}</TableCell>
              <TableCell>{t('pkg_col_workflows')}</TableCell>
              <TableCell>{t('pkg_col_accounts')}</TableCell>
              <TableCell>{t('pkg_col_instances')}</TableCell>
              <TableCell>{t('col_created')}</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {list.pagedRows.map((p, idx) => (
              <TableRow key={p.id} hover>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>
                  {/* 有实例占用时不允许停用（后端同样强制）—— 停用后既不能选用又仍挂在存量实例上，语义矛盾 */}
                  <RowActions actions={[
                    { icon: <EditOutlinedIcon sx={{ fontSize: 17 }} />, title: t('pkg_tip_edit'), onClick: () => openEdit(p) },
                    {
                      icon: p.status === 'active' ? <BlockOutlinedIcon sx={{ fontSize: 17 }} /> : <PlayCircleOutlineIcon sx={{ fontSize: 17 }} />,
                      title: p.status === 'active' && p.instanceCount > 0
                        ? t('pkg_tip_disable_blocked', { n: p.instanceCount })
                        : (p.status === 'active' ? t('pkg_tip_disable') : t('pkg_tip_enable')),
                      color: p.status === 'active' ? 'warning' : 'success',
                      disabled: p.status === 'active' && p.instanceCount > 0,
                      onClick: () => toggleStatus(p),
                    },
                  ]} />
                  {!p.isBuiltin && (
                    <Tooltip title={t('pkg_tip_delete')}>
                      <IconButton size="small" color="error" onClick={() => remove(p)}>
                        <DeleteOutlineIcon sx={{ fontSize: 17 }} />
                      </IconButton>
                    </Tooltip>
                  )}
                </TableCell>
                <TableCell sx={{ color: 'text.secondary', fontSize: 12 }}>{list.page * list.rowsPerPage + idx + 1}</TableCell>
                <TableCell>
                  <Chip size="small" variant="outlined" color={p.status === 'active' ? 'success' : 'default'}
                    label={p.status === 'active' ? t('st_normal') : t('st_disabled')} />
                </TableCell>
                <TableCell sx={{ fontWeight: 600 }}>
                  {p.name}
                  {p.isBuiltin && <Chip size="small" label={t('pkg_builtin')} sx={{ ml: 1 }} />}
                </TableCell>
                {/* 备注：长文本单行截断，悬停看全文（Tooltip 里保留换行） */}
                <TableCell sx={{ fontSize: 12, color: 'text.secondary', maxWidth: 220 }}>
                  {p.note ? (
                    <Tooltip title={<Box component="span" sx={{ whiteSpace: 'pre-wrap' }}>{p.note}</Box>}>
                      <Box component="span" sx={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {p.note}
                      </Box>
                    </Tooltip>
                  ) : ''}
                </TableCell>
                <TableCell sx={{ fontSize: 12, color: 'text.secondary' }}>
                  {t('pkg_menu_count', { n: p.menus.length })}
                </TableCell>
                <TableCell sx={{ fontSize: 12 }}>{quotaText(p.maxUsers, t)}</TableCell>
                <TableCell sx={{ fontSize: 12 }}>{quotaText(p.maxInvites, t)}</TableCell>
                <TableCell sx={{ fontSize: 12 }}>{quotaText(p.maxWorkflows, t)}</TableCell>
                <TableCell sx={{ fontSize: 12 }}>{quotaText(p.maxConsoleAccounts, t)}</TableCell>
                <TableCell sx={{ fontSize: 12, color: 'text.secondary' }}>
                  {p.instanceCount > 0 ? (
                    <Tooltip title={t('pkg_inst_view')}>
                      <ButtonBase onClick={() => openInstances(p)}
                        sx={{ fontSize: 12, fontWeight: 600, color: 'primary.main', borderRadius: 1, px: 0.75, py: 0.25 }}>
                        {p.instanceCount}
                      </ButtonBase>
                    </Tooltip>
                  ) : p.instanceCount}
                </TableCell>
                <TableCell sx={{ color: 'text.secondary', fontSize: 12 }}>{fn(p.createdAt)}</TableCell>
              </TableRow>
            ))}
            {!list.loading && list.pagedRows.length === 0 && (
              <TableRow>
                <TableCell colSpan={12} sx={{ py: 5, textAlign: 'center', color: 'text.secondary' }}>{t('pkg_empty')}</TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>
      </ListShell>

      {/* 新增 / 编辑套餐 */}
      <FormShell
        open={!!dialog}
        onClose={() => setDialog(null)}
        title={dialog && dialog.mode === 'create' ? t('pkg_new') : t('pkg_edit')}
        busy={busy}
        error={formError}
        onSubmit={submit}
        submitLabel={t('btn_save')}
        maxWidth="md"
      >
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField autoFocus size="small" fullWidth label={t('pkg_f_name')}
            value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <TextField size="small" fullWidth label={t('pkg_f_desc')} multiline minRows={2}
            value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} />
          {/* 备注：运营内部自由文本，与「说明」分开（不对外展示） */}
          <TextField size="small" fullWidth label={t('pkg_f_note')} multiline minRows={2}
            value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />

          {/* 数量上限：4 类（顺序与文案由后端字典给，避免两端漂移） */}
          <Box>
            <Typography variant="body2" sx={{ fontWeight: 600 }}>{t('pkg_f_quotas')}</Typography>
            <Typography variant="caption" color="text.secondary">{t('pkg_f_quotas_hint')}</Typography>
            <Stack direction="row" spacing={2} sx={{ mt: 1 }} flexWrap="wrap" useFlexGap>
              {quotaDefs.map((d) => (
                <TextField key={d.key} size="small" type="number" sx={{ flex: '1 1 180px', minWidth: 160 }}
                  label={d.label} helperText={d.key === 'maxWorkflows' ? t('pkg_q_wf_hint') : undefined}
                  inputProps={{ min: 0, max: QUOTA_MAX }}
                  value={form.quotas[d.key] ?? ''}
                  onChange={(e) => setForm({ ...form, quotas: { ...form.quotas, [d.key]: e.target.value } })} />
              ))}
            </Stack>
          </Box>

          {/* 菜单（整体开关）+ 该菜单的单功能按钮 */}
          <Box>
            <Stack direction="row" alignItems="baseline" justifyContent="space-between">
              <Box>
                <Typography variant="body2" sx={{ fontWeight: 600 }}>{t('pkg_f_menus')}</Typography>
                <Typography variant="caption" color="text.secondary">{t('pkg_f_menus_hint')}</Typography>
              </Box>
              <Typography variant="caption" color="text.secondary">
                {t('pkg_selected', { m: menuCount, f: featureCount })}
              </Typography>
            </Stack>
            <Divider sx={{ my: 1 }} />
            {catalog.length === 0 ? (
              <Box sx={{ py: 3, textAlign: 'center' }}><CircularProgress size={22} /></Box>
            ) : groups.map((g) => (
              <Box key={g.name} sx={{ mb: 1.5 }}>
                <Typography variant="caption" color="text.disabled" sx={{ fontWeight: 700 }}>{g.name}</Typography>
                {g.items.map((m) => {
                  const on = !!form.menus[m.key];
                  const feats = featsOf(m.key);
                  return (
                    <Paper key={m.key} variant="outlined" sx={{ px: 1.5, py: 0.5, mt: 0.5 }}>
                      <FormControlLabel
                        control={<Checkbox size="small" checked={on} onChange={(e) => toggleMenu(m, e.target.checked)} />}
                        label={<Typography variant="body2" sx={{ fontWeight: on ? 700 : 400 }}>{m.label}</Typography>}
                      />
                      {on && feats.length > 0 && (
                        <Stack direction="row" spacing={0.5} flexWrap="wrap" useFlexGap sx={{ pl: 4, pb: 1 }}>
                          <Typography variant="caption" color="text.secondary" sx={{ mr: 0.5, alignSelf: 'center' }}>
                            {t('pkg_features_label')}
                          </Typography>
                          {feats.map((f) => {
                            const fOn = (form.menus[m.key] || []).includes(f.key);
                            return (
                              <Chip key={f.key} size="small" clickable
                                color={fOn ? 'primary' : 'default'}
                                variant={fOn ? 'filled' : 'outlined'}
                                label={f.label}
                                onClick={() => toggleFeature(m.key, f.key)} />
                            );
                          })}
                        </Stack>
                      )}
                    </Paper>
                  );
                })}
              </Box>
            ))}
          </Box>
        </Stack>
      </FormShell>

      {/* 占用实例侧拉（「占用实例」列点击）：列出该套餐下的实例，状态标签与实例台账同口径 */}
      <Drawer anchor="right" open={!!instDlg} onClose={() => setInstDlg(null)}
        PaperProps={{ sx: { width: 400, maxWidth: '92vw' } }}>
        <Stack sx={{ p: 2.5, height: '100%', minHeight: 0 }}>
          <Stack direction="row" alignItems="center" spacing={1}>
            <Typography sx={{ fontSize: 15, fontWeight: 700 }}>{t('pkg_inst_title')}</Typography>
            <Box sx={{ flex: 1 }} />
            <IconButton size="small" onClick={() => setInstDlg(null)} aria-label={t('btn_close')}>
              <CloseIcon sx={{ fontSize: 18 }} />
            </IconButton>
          </Stack>
          <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
            {instDlg?.pkg?.name || ''}
            {' · '}
            {t('pkg_inst_count', { n: (instDlg?.data?.instances || []).length || instDlg?.pkg?.instanceCount || 0 })}
          </Typography>
          <Divider sx={{ my: 1.5 }} />

          {instDlg?.loading && (
            <Box sx={{ py: 6, textAlign: 'center' }}><CircularProgress size={22} /></Box>
          )}
          {instDlg?.error && <Alert severity="error" sx={{ mt: 1 }}>{instDlg.error}</Alert>}

          {instDlg?.data && (instDlg.data.instances || []).length === 0 && (
            <Box sx={{ py: 6, textAlign: 'center', color: 'text.secondary', fontSize: 13 }}>
              {t('pkg_inst_empty')}
            </Box>
          )}

          {instDlg?.data && (instDlg.data.instances || []).length > 0 && (
            <Box sx={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
              <Stack spacing={1}>
                {instDlg.data.instances.map((it) => (
                  <Paper key={it.id} variant="outlined" sx={{ p: 1.25, borderRadius: 2 }}>
                    <Stack direction="row" alignItems="center" spacing={1}>
                      <Typography sx={{ fontSize: 13, fontWeight: 600, flex: 1, minWidth: 0 }} noWrap>
                        {it.name}
                      </Typography>
                      <Chip size="small" variant="outlined"
                        color={STATUS_COLOR[it.status] || 'default'} label={t(`st_${it.status}`)} />
                    </Stack>
                    <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 0.5 }}>
                      {it.groupName ? `${t('col_group')}：${it.groupName} · ` : ''}
                      {`${t('col_ports')}：${it.appPort || '-'} / ${it.consolePort || '-'} / ${it.serverPort || '-'}`}
                    </Typography>
                    <Typography variant="caption" color="text.disabled" sx={{ display: 'block' }}>
                      {t('col_heartbeat')}{it.lastHeartbeatAt ? String(it.lastHeartbeatAt).replace('T', ' ').slice(0, 16) : '—'}
                    </Typography>
                  </Paper>
                ))}
              </Stack>
            </Box>
          )}
        </Stack>
      </Drawer>

      {confirmDialog}
      {/* 中台菜单顺序（全局一套，所有实例共用；2026-10-17） */}
      <Dialog open={!!menuDlg} onClose={() => setMenuDlg(null)} maxWidth="xs" fullWidth>
        <DialogTitle sx={{ fontWeight: 700 }}>{t('pkg_console_menu')}</DialogTitle>
        <DialogContent>
          <Typography variant="body2" sx={{ mb: 1.5, color: 'text.secondary' }}>
            {t('pkg_console_menu_hint')}
          </Typography>
          {menuError && <Alert severity="error" sx={{ mb: 1.5 }}>{menuError}</Alert>}
          {menuBusy && !menuDlg ? (
            <Box sx={{ py: 4, textAlign: 'center' }}><CircularProgress size={20} /></Box>
          ) : (
            <Stack spacing={0.5}>
              {(menuDlg || []).map((m, i) => (
                <Paper key={m.key} variant="outlined"
                  sx={{ display: 'flex', alignItems: 'center', gap: 1, px: 1.5, py: 0.5 }}>
                  <Typography sx={{ width: 26, color: 'text.disabled', fontSize: 12.5 }}>{i + 1}</Typography>
                  <Typography sx={{ flex: 1, fontSize: 13.5 }}>{m.label}</Typography>
                  <IconButton size="small" disabled={i === 0 || menuBusy} onClick={() => moveMenu(i, -1)}>
                    <ArrowUpwardIcon fontSize="small" />
                  </IconButton>
                  <IconButton size="small" disabled={menuBusy || i === (menuDlg || []).length - 1} onClick={() => moveMenu(i, 1)}>
                    <ArrowDownwardIcon fontSize="small" />
                  </IconButton>
                </Paper>
              ))}
            </Stack>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setMenuDlg(null)}>{t('btn_cancel')}</Button>
          <Button variant="contained" disabled={menuBusy || !menuDlg} onClick={saveMenuCfg}>{t('btn_save')}</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
