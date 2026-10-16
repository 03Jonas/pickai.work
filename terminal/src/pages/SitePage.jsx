/**
 * pickai.work V2.2 · 终端 · 官网配置页（**平台门面**）
 *
 * 两种视图：
 *   · 列表：**工具行（按钮 + 状态筛选 + 搜索）+ 分页表格** —— 骨架与「终端账号管理」同款
 *   · 编辑器：顶部工具栏（返回 / 设计名 / 启用 / 复制 / 打开官网 / 删除）+ 三栏 `SiteEditor`
 *
 * 数据流：本页持有 config 草稿 → `SiteEditor` 纯受控 → 点保存才落库（**保存不改启用状态**）。
 * ⚠️ 未保存时切换设计会二次确认（避免白改）。
 */
import React, { useState } from 'react';
import {
  Box, Stack, Button, IconButton, TextField, Chip, Typography,
  Alert, Tooltip, Snackbar, useTheme,
  Table, TableHead, TableBody, TableRow, TableCell,
} from '@mui/material';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import AddIcon from '@mui/icons-material/Add';
import ContentCopyOutlinedIcon from '@mui/icons-material/ContentCopyOutlined';
import CheckCircleOutlineIcon from '@mui/icons-material/CheckCircleOutline';
import HomeOutlinedIcon from '@mui/icons-material/HomeOutlined';
import OpenInNewOutlinedIcon from '@mui/icons-material/OpenInNewOutlined';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import { useConfirm } from '@shared/components/ConfirmDialog';
import RowActions from '@shared/components/RowActions';
import FilterChips from '@shared/components/FilterChips';
import { useCrudList } from '@shared/hooks/useCrudList';
import SiteEditor from '@shared/site/SiteEditor';
import { defaultConfig } from '@shared/site/site-schema';
import ListShell from '../components/ListShell';
import { api } from '../api';
import { useT } from '../i18n';

/** 官网地址（构建期注入；未配置则「打开官网」按钮提示） */
const SITE_URL = String(import.meta.env.VITE_SITE_URL || '').trim();

const fmtTime = (s) => {
  if (!s) return '';
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return s;
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

export default function SitePage({ brand }) {
  const t = useT();
  const mui = useTheme();
  const primary = mui.palette.primary.main;
  const [confirmDialog, confirm] = useConfirm();

  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [snack, setSnack] = useState('');

  // 编辑态
  const [cur, setCur] = useState(null);      // { id, name, isActive, slug }
  const [draft, setDraft] = useState(null);  // config
  const [name, setName] = useState('');
  const [dirty, setDirty] = useState(false);

  const notify = (m) => { setSnack(m); window.setTimeout(() => setSnack(''), 2400); };

  // 列表：**工具行 + 分页表格**（骨架与「终端账号管理」同款）
  // ⚠️ useCrudList 必须在组件顶层无条件调用 → 故与「编辑器视图」共存于同一组件
  const list = useCrudList({
    fetcher: async () => (await api.siteList()).sites || [],
    filterFn: (f) => (row) => {
      if (f === 'all') return true;
      return f === 'home' ? !!row.isActive : !row.isActive;   // isActive = 是否为首页
    },
    searchFn: (kw) => (row) => String(row.name || '').toLowerCase().includes(kw),
  });
  const load = list.load;   // 保存 / 启用 / 复制 / 删除后刷新

  // ---- 打开某套设计 ----
  const openSite = async (id) => {
    setBusy(true);
    setErr('');
    try {
      const r = await api.siteGet(id);
      const s = r.site;
      setCur({ id: s.id, name: s.name, isActive: s.isActive });
      setName(s.name);
      setDraft(s.config || defaultConfig());
      setDirty(false);
    } catch (e) {
      setErr(String((e && e.message) || e));
    } finally {
      setBusy(false);
    }
  };

  // ---- 新建（**先不落库**，首次保存才创建）----
  const createNew = () => {
    setCur({ id: '', name: '', isActive: false });
    setName(t('site_new_name'));
    setDraft(defaultConfig());
    setDirty(true);
  };

  const back = async () => {
    if (dirty) {
      const ok = await confirm({ message: t('site_confirm_discard'), danger: true });
      if (!ok) return;
    }
    setCur(null); setDraft(null); setName(''); setDirty(false);
    load();
  };

  // ---- 保存 ----
  const save = async () => {
    if (!name.trim()) { setErr(t('site_name_label')); return; }
    setBusy(true);
    setErr('');
    try {
      const r = await api.siteSave({ id: cur.id || undefined, name: name.trim(), config: draft });
      setCur({ id: r.site.id, name: r.site.name, isActive: r.site.isActive });
      setName(r.site.name);
      setDirty(false);
      notify(t('site_saved'));
    } catch (e) {
      setErr(String((e && e.message) || e));
    } finally {
      setBusy(false);
    }
  };

  // 设为**首页**（V2.2 起 is_active 的语义；后端事务保证全局唯一）
  const setHome = async (id) => {
    setBusy(true);
    setErr('');
    try {
      await api.siteActivate(id);
      if (cur && cur.id === id) setCur({ ...cur, isActive: true });
      notify(t('site_home_set'));
      load();
    } catch (e) {
      setErr(String((e && e.message) || e));
    } finally {
      setBusy(false);
    }
  };

  const duplicate = async (id) => {
    setBusy(true);
    setErr('');
    try {
      const r = await api.siteDuplicate(id);
      notify(t('site_duplicated'));
      load();
      if (!cur) return;
      // 在编辑器里复制 → 直接切到副本
      if (cur.id === id) {
        setCur({ id: r.site.id, name: r.site.name, isActive: false });
        setName(r.site.name);
        setDraft(r.site.config || defaultConfig());
        setDirty(false);
      }
    } catch (e) {
      setErr(String((e && e.message) || e));
    } finally {
      setBusy(false);
    }
  };

  const remove = async (id, isActive) => {
    if (isActive) { setErr(t('site_delete_home')); return; }
    const ok = await confirm({ message: t('site_confirm_delete'), danger: true });
    if (!ok) return;
    setBusy(true);
    setErr('');
    try {
      await api.siteDelete(id);
      notify(t('site_deleted'));
      if (cur && cur.id === id) { setCur(null); setDraft(null); setName(''); setDirty(false); }
      load();
    } catch (e) {
      setErr(String((e && e.message) || e));
    } finally {
      setBusy(false);
    }
  };

  const openPreview = () => {
    if (!SITE_URL) { notify(t('site_preview_off')); return; }
    window.open(SITE_URL, '_blank', 'noopener');
  };

  // ==========================================================================
  // 列表视图
  // ==========================================================================
  if (!cur) {
    return (
      <>
        <ListShell
          list={list}
          banners={err ? <Alert severity="error" onClose={() => setErr('')}>{err}</Alert> : null}
          primary={(
            <>
              <Button variant="contained" startIcon={<AddIcon />} onClick={createNew}>{t('site_new')}</Button>
              <Button variant="outlined" startIcon={<OpenInNewOutlinedIcon />} onClick={openPreview}>{t('site_preview')}</Button>
            </>
          )}
          filters={(
            <FilterChips
              options={[
                { key: 'all', label: t('site_filter_all') },
                { key: 'home', label: t('site_filter_home') },
                { key: 'page', label: t('site_filter_page') },
              ]}
              value={list.filter}
              onChange={list.setFilter}
            />
          )}
          searchPlaceholder={t('site_search_ph')}
        >
          <Table size="small" stickyHeader>
            <TableHead>
              <TableRow>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>{t('col_op')}</TableCell>
                <TableCell sx={{ width: 56 }}>#</TableCell>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>{t('site_home')}</TableCell>
                <TableCell sx={{ minWidth: 220 }}>{t('site_name_label')}</TableCell>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>{t('site_col_blocks')}</TableCell>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>{t('site_col_updated')}</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {list.rows.length === 0 && !list.loading && (
                <TableRow>
                  <TableCell colSpan={7} align="center" sx={{ py: 4, color: 'text.secondary' }}>
                    {t('site_empty')}
                  </TableCell>
                </TableRow>
              )}
              {/* ⚠️ 行变量必须叫 row —— 叫 t 会遮蔽 i18n 的 t 函数（09-30 白屏根因） */}
              {list.pagedRows.map((row, idx) => (
                <TableRow key={row.id} hover>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>
                    <RowActions actions={[
                      { icon: <EditOutlinedIcon fontSize="small" />, title: t('btn_edit'), onClick: () => openSite(row.id) },
                      // 设为首页：仅非首页显示（已是首页的不需要再设）
                      ...(row.isActive ? [] : [{
                        icon: <HomeOutlinedIcon fontSize="small" />,
                        title: t('site_set_home'),
                        color: 'success',
                        disabled: busy,
                        onClick: () => setHome(row.id),
                      }]),
                      {
                        icon: <ContentCopyOutlinedIcon fontSize="small" />,
                        title: t('site_dup'),
                        disabled: busy,
                        onClick: () => duplicate(row.id),
                      },
                      {
                        icon: <DeleteOutlineIcon fontSize="small" />,
                        title: row.isActive ? t('site_delete_home') : t('btn_delete'),
                        danger: true,
                        disabled: busy || row.isActive,
                        onClick: () => remove(row.id, row.isActive),
                      },
                    ]} />
                  </TableCell>
                  <TableCell sx={{ color: 'text.secondary', fontSize: 12 }}>
                    {list.page * list.rowsPerPage + idx + 1}
                  </TableCell>
                  {/* 首页徽标（is_active 在 V2.2 起 = 是否为首页；后端事务保证全局唯一） */}
                  <TableCell>
                    {row.isActive
                      ? <Chip size="small" color="primary" label={t('site_home')} />
                      : <Typography sx={{ fontSize: 12, color: 'text.disabled' }}>—</Typography>}
                  </TableCell>
                  <TableCell sx={{ fontWeight: 600 }}>
                    <Box
                      component="span"
                      sx={{ cursor: 'pointer', '&:hover': { color: 'primary.main' } }}
                      onClick={() => openSite(row.id)}
                    >
                      {row.name}
                    </Box>
                  </TableCell>
                  <TableCell sx={{ fontSize: 12.5, color: 'text.secondary' }}>{row.blockCount || 0}</TableCell>
                  <TableCell sx={{ fontSize: 12.5, color: 'text.secondary', whiteSpace: 'nowrap' }}>{fmtTime(row.updatedAt)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </ListShell>

        {confirmDialog}
        <Snackbar open={!!snack} message={snack} anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }} />
      </>
    );
  }

  // ==========================================================================
  // 编辑器视图
  // ==========================================================================
  return (
    <Stack sx={{ flex: 1, minHeight: 0 }}>
      {err && <Alert severity="error" sx={{ mb: 1 }} onClose={() => setErr('')}>{err}</Alert>}

      <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1.25, flexWrap: 'wrap', rowGap: 1 }}>
        <Tooltip title={t('site_back')}>
          <IconButton size="small" onClick={back}><ArrowBackIcon sx={{ fontSize: 19 }} /></IconButton>
        </Tooltip>
        <TextField
          size="small" value={name} onChange={(e) => { setName(e.target.value); setDirty(true); }}
          sx={{ width: 220 }} label={t('site_name_label')}
        />
        {cur.isActive
          ? <Chip size="small" color="primary" label={t('site_home')} />
          : <Chip size="small" variant="outlined" label={t('site_filter_page')} />}
        {dirty && <Chip size="small" color="warning" label={t('site_unsaved')} />}
        <Box sx={{ flex: 1 }} />
        <Button variant="contained" disabled={busy || !dirty} onClick={save}>{t('btn_save')}</Button>
        {!cur.isActive && (
          <Button
            variant="outlined" disabled={busy || dirty || !cur.id}
            onClick={() => setHome(cur.id)}
          >
            {t('site_set_home')}
          </Button>
        )}
        <Button variant="outlined" disabled={busy || !cur.id} onClick={() => duplicate(cur.id)}>{t('site_dup')}</Button>
        <Button variant="outlined" startIcon={<OpenInNewOutlinedIcon />} onClick={openPreview}>{t('site_preview')}</Button>
        <Tooltip title={cur.isActive ? t('site_delete_home') : t('btn_delete')}>
          <span>
            <Button color="error" disabled={busy || cur.isActive || !cur.id} onClick={() => remove(cur.id, cur.isActive)}>
              {t('btn_delete')}
            </Button>
          </span>
        </Tooltip>
      </Stack>

      <Box sx={{ flex: 1, minHeight: 0 }}>
        <SiteEditor
          pages={list.rows}
          config={draft}
          onChange={(c) => { setDraft(c); setDirty(true); }}
          brand={{ logo: brand?.terminal_logo, copyright: brand?.terminal_copyright, icp: brand?.terminal_icp }}
          primary={primary}
          uploadImage={api.uploadSiteImage}
        />
      </Box>

      {confirmDialog}
      <Snackbar open={!!snack} message={snack} anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }} />
    </Stack>
  );
}
