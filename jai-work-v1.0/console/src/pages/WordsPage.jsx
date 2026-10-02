/**
 * JAI-work 业务中台 · 敏感词库（2026-10-02 分组化改造）
 * 左右两栏：左栏分组列表（新建/编辑/删除），右栏当前分组下的词条表。
 * 原「分类」自由文本升级为分组实体（word_groups 表），历史分类由 server 启动时自动迁移。
 */
import React, { useEffect, useState } from 'react';
import {
  Table, TableHead, TableBody, TableRow, TableCell,
  Chip, Button, TextField, Stack, IconButton, Tooltip, MenuItem,
  Paper, List, ListItemButton, ListItemText, Typography, Box,
} from '@mui/material';
import ErrorAlert from '@shared/components/ErrorAlert';
import AddIcon from '@mui/icons-material/Add';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import BlockIcon from '@mui/icons-material/Block';
import WarningAmberIcon from '@mui/icons-material/WarningAmber';
import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined';
import RefreshIcon from '@mui/icons-material/Refresh';
import { api } from '../api';
import PageToolbar from '../components/PageToolbar';
import PagedList from '../components/PagedList';
import ImportExport from '../components/ImportExport';
import FilterChips from '../components/FilterChips';
import FormDialog from '../components/FormDialog';
import { useCrudList } from '@shared/hooks/useCrudList';
import { useT } from '../i18n';

const LEVEL_META = {
  block: { labelKey: 'words_level_block', color: 'error', icon: <BlockIcon fontSize="small" /> },
  warn: { labelKey: 'words_level_warn', color: 'warning', icon: <WarningAmberIcon fontSize="small" /> },
  hint: { labelKey: 'words_level_hint', color: 'info', icon: <InfoOutlinedIcon fontSize="small" /> },
};

// 系统兜底组（与 server/db.cjs UNCATEGORIZED_GROUP_ID 对应）
const GROUP_ALL = 'all';
const GROUP_NONE = 'wg_uncategorized';

export default function WordsPage() {
  const t = useT();
  // 导入模板与级别解析跟随当前语言；同时接受中/英文级别名与 key 本身
  const WORDS_TEMPLATE = {
    headers: [t('words_col_word'), t('words_col_level'), t('words_col_category'), t('words_col_note')],
    rows: [[t('words_tpl_example'), t('words_level_block'), t('words_tpl_cat'), t('words_tpl_note')]],
  };
  const LEVEL_BY_LABEL = {
    block: 'block', warn: 'warn', hint: 'hint',
    [t('words_level_block')]: 'block', [t('words_level_warn')]: 'warn', [t('words_level_hint')]: 'hint',
  };

  // ---- 分组 ----
  const [groups, setGroups] = useState([]);
  const [curGroup, setCurGroup] = useState(GROUP_ALL);   // 左栏当前选中
  const [groupDialog, setGroupDialog] = useState(null);  // { id|null, name }（null id = 新建）
  const [groupError, setGroupError] = useState('');
  const [groupSaving, setGroupSaving] = useState(false);

  const loadGroups = () => {
    api.listWordGroups()
      .then((d) => setGroups(d.groups || []))
      .catch(() => {});
  };

  // 组 id → 组名映射（表格分组列 / 搜索用；系统组显示当前语言文案）
  const groupNameOf = (g) => (g.system ? t('words_group_none') : g.name);
  const groupMap = new Map(groups.map((g) => [g.id, groupNameOf(g)]));
  const groupNameById = (id) => groupMap.get(id || GROUP_NONE) || t('words_group_none');

  // ---- 词条列表（拉取 / 级别筛选 / 分组过滤 / 搜索 / 分页统一走公共 hook）----
  const crud = useCrudList({
    fetcher: async () => (await api.listWords()).words || [],
    filterFn: (f) => (row) => {
      if (f !== 'all' && row.level !== f) return false;
      if (curGroup === GROUP_ALL) return true;
      return (row.group_id || GROUP_NONE) === curGroup;
    },
    searchFn: (kw) => (row) => String(row.word || '').includes(kw)
      || String(groupNameById(row.group_id)).includes(kw),
  });

  useEffect(() => { loadGroups(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // 切分组回到第 1 页（filtered 在渲染期重算，state 变化即时生效）
  useEffect(() => { crud.setPage(0); }, [curGroup]); // eslint-disable-line react-hooks/exhaustive-deps

  const saveGroup = async () => {
    setGroupError('');
    if (!groupDialog.name.trim()) { setGroupError(t('words_group_required')); return; }
    setGroupSaving(true);
    try {
      const r = groupDialog.id
        ? await api.updateWordGroup(groupDialog.id, groupDialog.name)
        : await api.createWordGroup(groupDialog.name);
      if (!r.ok) { setGroupError(r.error || t('words_group_save_fail')); return; }
      setGroupDialog(null);
      loadGroups();
    } catch (err) {
      setGroupError(err.message);
    } finally {
      setGroupSaving(false);
    }
  };

  const delGroup = async (g) => {
    const n = g.count || 0;
    const msg = n > 0
      ? t('words_group_del_confirm', { name: groupNameOf(g), n })
      : t('words_group_del_confirm_empty', { name: groupNameOf(g) });
    if (!window.confirm(msg)) return;
    try {
      await api.deleteWordGroup(g.id);
      if (curGroup === g.id) setCurGroup(GROUP_ALL); else loadGroups();
      crud.load();
      loadGroups();
    } catch (err) { crud.setError(err.message); }
  };

  // ---- 词条弹窗 ----
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(null);    // 编辑中的词条
  const [form, setForm] = useState({ word: '', level: 'block', groupId: GROUP_NONE, note: '' });
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  const openAdd = () => {
    setEditing(null);
    // 默认落当前选中的分组（「全部词条」视图下归未分组）
    setForm({ word: '', level: 'block', groupId: curGroup === GROUP_ALL ? GROUP_NONE : curGroup, note: '' });
    setFormError('');
    setOpen(true);
  };

  const openEdit = (row) => {
    setEditing(row);
    setForm({ word: row.word, level: row.level, groupId: row.group_id || GROUP_NONE, note: row.note || '' });
    setFormError('');
    setOpen(true);
  };

  const save = async () => {
    setFormError('');
    if (!form.word.trim()) { setFormError(t('words_err_word')); return; }
    setSaving(true);
    try {
      if (editing) {
        await api.updateWord(editing.id, form);
      } else {
        await api.createWord(form);
      }
      setOpen(false);
      crud.load();
      loadGroups(); // 分组计数可能变化
    } catch (err) {
      setFormError(err.message);
    } finally {
      setSaving(false);
    }
  };

  const toggleEnabled = async (row) => {
    try {
      await api.updateWord(row.id, { enabled: !row.enabled });
      crud.load();
    } catch (err) { crud.setError(err.message); }
  };

  const del = async (row) => {
    if (!window.confirm(t('words_del_confirm', { word: row.word }))) return;
    try {
      await api.deleteWord(row.id);
      crud.load();
      loadGroups();
    } catch (err) { crud.setError(err.message); }
  };

  // ---- 导入导出（公共组件 ImportExport；分组列按组名匹配，不存在的组自动建）----
  const parseRows = (dataRows) => dataRows.map((r, i) => {
    const word = (r[0] || '').trim();
    if (!word) throw new Error(t('words_err_row_word', { row: i + 2 }));
    const lvRaw = (r[1] || '').trim();
    const level = LEVEL_BY_LABEL[lvRaw] || (LEVEL_META[lvRaw] ? lvRaw : null);
    if (!level) throw new Error(t('words_err_row_level', { row: i + 2, lv: lvRaw || t('words_tpl_empty') }));
    return { word, level, groupName: (r[2] || '').trim(), note: (r[3] || '').trim() };
  });

  const getDuplicates = async (data) => {
    const existing = new Set(crud.rows.map((row) => row.word));
    const seen = new Set(); const dups = [];
    for (const d of data) {
      if (existing.has(d.word) || seen.has(d.word)) dups.push(d.word);
      seen.add(d.word);
    }
    return dups;
  };

  const doImport = (data, mode) => api.importWords(data, mode);

  const exportData = async () => ({
    headers: WORDS_TEMPLATE.headers,
    rows: crud.rows.map((row) => [row.word, t(LEVEL_META[row.level]?.labelKey || row.level), groupNameById(row.group_id), row.note || '']),
  });

  // 左栏分组项：全部词条（虚拟）→ 系统组 → 自定义组
  const groupItems = [
    { id: GROUP_ALL, name: t('words_group_all'), virtual: true, count: crud.rows.length },
    ...groups,
  ];

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      {/* 工具行（与全站列表页一致：主操作在左，筛选+搜索在右） */}
      <PageToolbar
        primary={(
          <>
            <Button variant="contained" startIcon={<AddIcon />} onClick={openAdd}>{t('words_btn_add')}</Button>
            <ImportExport
              name={t('words_name')} fileName="sensitive-words"
              template={WORDS_TEMPLATE} parseRows={parseRows}
              getDuplicates={getDuplicates} doImport={doImport}
              exportData={exportData} onDone={() => { crud.load(); loadGroups(); }}
            />
          </>
        )}
        filters={(
          <FilterChips
            options={['all', 'block', 'warn', 'hint'].map((lv) => ({
              key: lv,
              label: lv === 'all' ? t('words_filter_all') : t(LEVEL_META[lv].labelKey),
              color: lv === 'all' ? undefined : LEVEL_META[lv].color,
            }))}
            value={crud.filter}
            onChange={crud.setFilter}
          />
        )}
        search={{ placeholder: t('words_search_ph'), value: crud.q, onChange: (e) => crud.setQ(e.target.value) }}
        right={(
          <Tooltip title={t('btn_refresh')}>
            <IconButton size="small" onClick={() => { crud.load(); loadGroups(); }}><RefreshIcon fontSize="small" /></IconButton>
          </Tooltip>
        )}
      />
      {crud.error && <ErrorAlert error={crud.error} sx={{ flexShrink: 0 }} onClose={() => crud.setError('')} />}

      {/* 左右两栏：左分组 / 右词条 */}
      <Box sx={{ flex: 1, minHeight: 0, display: 'flex', gap: 2 }}>
        {/* 左栏：分组列表 */}
        <Paper variant="outlined" sx={{ width: 250, flexShrink: 0, p: 1.25, display: 'flex', flexDirection: 'column' }}>
          <Button variant="contained" fullWidth startIcon={<AddIcon />}
            onClick={() => { setGroupDialog({ id: null, name: '' }); setGroupError(''); }}
            sx={{ mb: 1 }}>
            {t('words_group_add')}
          </Button>
          <List dense disablePadding sx={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
            {groupItems.map((g) => (
              <ListItemButton
                key={g.id}
                selected={curGroup === g.id}
                onClick={() => setCurGroup(g.id)}
                sx={{ borderRadius: 1.5, mb: 0.25 }}
              >
                <ListItemText
                  primary={g.virtual || g.system ? (
                    <Stack direction="row" spacing={0.75} alignItems="center">
                      <span>{g.virtual ? g.name : groupNameOf(g)}</span>
                      {!g.virtual && (
                        <Typography component="span" sx={{ fontSize: 10, color: 'text.disabled', border: '1px solid', borderColor: 'divider', borderRadius: 0.5, px: 0.5 }}>
                          {t('words_group_sys')}
                        </Typography>
                      )}
                    </Stack>
                  ) : g.name}
                  sx={{ '& .MuiListItemText-primary': { fontSize: 13.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }}
                />
                {/* 右侧：计数常驻；编辑/删除仅当前选中分组显示（React 条件渲染，无 CSS 隐藏） */}
                <Stack direction="row" spacing={0.25} alignItems="center" sx={{ flexShrink: 0 }}>
                  <Typography sx={{ fontSize: 12, color: 'text.secondary', bgcolor: 'action.hover', borderRadius: 2, px: 1 }}>
                    {g.count || 0}
                  </Typography>
                  {curGroup === g.id && !g.virtual && !g.system && (
                    <>
                      <Tooltip title={t('words_group_rename')}>
                        <IconButton size="small" onClick={(e) => { e.stopPropagation(); setGroupDialog({ id: g.id, name: g.name }); setGroupError(''); }}>
                          <EditOutlinedIcon sx={{ fontSize: 16 }} />
                        </IconButton>
                      </Tooltip>
                      <Tooltip title={t('words_group_del')}>
                        <IconButton size="small" color="error" onClick={(e) => { e.stopPropagation(); delGroup(g); }}>
                          <DeleteOutlineIcon sx={{ fontSize: 16 }} />
                        </IconButton>
                      </Tooltip>
                    </>
                  )}
                </Stack>
              </ListItemButton>
            ))}
          </List>
        </Paper>

        {/* 右栏：当前分组词条表 */}
        <Box sx={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
          <PagedList
            page={crud.page}
            rowsPerPage={crud.rowsPerPage}
            count={crud.total}
            loading={crud.loading}
            onPageChange={crud.setPage}
            onRowsPerPageChange={crud.changeRowsPerPage}
          >
            <Table size="small" stickyHeader>
              <TableHead>
                <TableRow>
                  <TableCell sx={{ whiteSpace: 'nowrap' }}>{t('col_op')}</TableCell>
                  <TableCell sx={{ width: 56 }}>#</TableCell>
                  <TableCell>{t('col_status')}</TableCell>
                  <TableCell>{t('words_col_word')}</TableCell>
                  <TableCell>{t('words_col_level')}</TableCell>
                  <TableCell>{t('words_col_category')}</TableCell>
                  <TableCell>{t('words_col_note')}</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {crud.total === 0 && !crud.loading && (
                  <TableRow><TableCell colSpan={7} align="center" sx={{ py: 4, color: 'text.secondary' }}>
                    {t('words_empty')}
                  </TableCell></TableRow>
                )}
                {crud.pagedRows.map((row, idx) => {
                  const meta = LEVEL_META[row.level] || LEVEL_META.warn;
                  return (
                    <TableRow key={row.id} hover sx={{ opacity: row.enabled ? 1 : 0.5 }}>
                      <TableCell sx={{ whiteSpace: 'nowrap' }}>
                        <Tooltip title={t('btn_edit')}><IconButton size="small" onClick={() => openEdit(row)}><EditOutlinedIcon fontSize="small" /></IconButton></Tooltip>
                        <Tooltip title={t('btn_del')}><IconButton size="small" color="error" onClick={() => del(row)}><DeleteOutlineIcon fontSize="small" /></IconButton></Tooltip>
                      </TableCell>
                      <TableCell sx={{ color: 'text.secondary', fontSize: 12 }}>{crud.page * crud.rowsPerPage + idx + 1}</TableCell>
                      <TableCell>
                        <Chip size="small" label={row.enabled ? t('words_st_enabled') : t('words_st_disabled')}
                          color={row.enabled ? 'success' : 'default'} variant="outlined" onClick={() => toggleEnabled(row)} />
                      </TableCell>
                      <TableCell sx={{ fontWeight: 600 }}>{row.word}</TableCell>
                      <TableCell>
                        <Chip size="small" icon={meta.icon} label={t(meta.labelKey)} color={meta.color} variant="outlined" />
                      </TableCell>
                      <TableCell>{groupNameById(row.group_id)}</TableCell>
                      <TableCell sx={{ fontSize: 12, color: 'text.secondary', maxWidth: 180, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {row.note || '-'}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </PagedList>
        </Box>
      </Box>

      {/* 分组新建/编辑弹窗 */}
      <FormDialog
        open={!!groupDialog}
        onClose={() => setGroupDialog(null)}
        title={groupDialog?.id ? t('words_group_rename') : t('words_group_add')}
        busy={groupSaving} error={groupError}
        submitLabel={t('save')}
        onSubmit={saveGroup}
      >
        <TextField autoFocus size="small" fullWidth sx={{ mt: 1 }}
          label={t('words_group_name')}
          value={groupDialog?.name || ''}
          onChange={(e) => setGroupDialog((s) => ({ ...s, name: e.target.value }))} />
      </FormDialog>

      {/* 词条添加/编辑弹窗 */}
      <FormDialog
        open={open} onClose={() => setOpen(false)}
        title={editing ? t('words_dialog_edit') : t('words_dialog_add')}
        busy={saving} error={formError}
        onSubmit={save}
      >
        <Stack spacing={2} sx={{ mt: 1 }}>
          <TextField label={t('words_f_word')} size="small" fullWidth autoFocus
            value={form.word} disabled={!!editing}
            onChange={(e) => setForm({ ...form, word: e.target.value })} />
          <TextField select label={t('words_f_level')} size="small" fullWidth
            value={form.level} onChange={(e) => setForm({ ...form, level: e.target.value })}>
            {Object.entries(LEVEL_META).map(([lv, m]) => (
              <MenuItem key={lv} value={lv}>{t(m.labelKey)}</MenuItem>
            ))}
          </TextField>
          <TextField select label={t('words_f_category')} size="small" fullWidth
            value={form.groupId} onChange={(e) => setForm({ ...form, groupId: e.target.value })}>
            {groups.map((g) => (
              <MenuItem key={g.id} value={g.id}>{groupNameOf(g)}</MenuItem>
            ))}
          </TextField>
          <TextField label={t('words_f_note2')} size="small" fullWidth multiline minRows={2}
            value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />
        </Stack>
      </FormDialog>
    </Box>
  );
}
