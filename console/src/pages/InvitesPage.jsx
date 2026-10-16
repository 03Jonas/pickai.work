/**
 * pickai.work 业务中台 · 邀请码管理（独立页面）
 * 批量生成（数量/备注/自定义码/绑定用户分组，弹窗内）+ 状态筛选 + 搜索 + 分页列表；用户注册时消费。
 * 绑定分组：邀请码可绑定一个用户分组，用该码注册的用户自动归入该分组；不绑定 → 归「未分组」。
 */
import React, { useEffect, useMemo, useState } from 'react';
import {
  Button, Chip, IconButton, Tooltip, Alert, Stack, TextField, Table, TableHead,
  TableBody, TableRow, TableCell, MenuItem,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import { api } from '../api';
import CrudPage from '../components/CrudPage';
import StatusChip from '@shared/components/StatusChip';
import RowActions from '@shared/components/RowActions';
import FilterChips from '@shared/components/FilterChips';
import FormDialog from '../components/FormDialog';
import { useCrudList } from '@shared/hooks/useCrudList';
import { useT } from '../i18n';
import { fmtDateTime } from '@shared/utils/format';
import EmptyState from '@shared/components/EmptyState';
import { useConfirm } from '@shared/components/ConfirmDialog';

// 系统兜底组（与 server/db.cjs UNGROUPED_USER_GROUP_ID 对应）：未绑定分组的邀请码，注册后归入此组
const GROUP_NONE = 'ug_uncategorized';

const STATUS_FILTERS = [
  { key: 'all', label: 'invites_filter_all' },
  { key: 'unused', label: 'invites_filter_unused' },
  { key: 'used', label: 'invites_filter_used' },
];

export default function InvitesPage() {
  const t = useT();
  const [notice, setNotice] = useState('');
  // 生成弹窗
  const [genOpen, setGenOpen] = useState(false);
  const [count, setCount] = useState('5');
  const [note, setNote] = useState('');
  const [custom, setCustom] = useState('');
  const [genErr, setGenErr] = useState('');
  const [genning, setGenning] = useState(false);
  const [groupId, setGroupId] = useState(''); // 绑定的用户分组（'' = 不绑定 → 注册后归「未分组」）
  const [groups, setGroups] = useState([]);

  // 用户分组列表（供「绑定分组」下拉）；取不到时下拉只剩「不绑定」，不影响生成
  useEffect(() => {
    api.listUserGroups().then((d) => setGroups(d.groups || [])).catch(() => { /* 静默 */ });
  }, []);
  // 平铺成带层级缩进的下拉项（父在前、子缩进）
  const groupOptions = useMemo(() => {
    const byParent = new Map();
    for (const g of groups) {
      const k = g.parent_id || '';
      if (!byParent.has(k)) byParent.set(k, []);
      byParent.get(k).push(g);
    }
    const out = [];
    const walk = (pid, depth) => {
      for (const g of (byParent.get(pid) || [])) { out.push({ id: g.id, depth, name: g.name }); walk(g.id, depth + 1); }
    };
    walk('', 0);
    return out;
  }, [groups]);

  // 列表状态（拉取 / 状态筛选 / 搜索 / 分页）统一交给公共 hook
  const list = useCrudList({
    fetcher: async () => (await api.listInvites()).invites || [],
    filterFn: (f) => (i) => f === 'all' || i.status === f,
    searchFn: (kw) => (i) => [i.code, i.note, i.used_by].some((s) => String(s || '').toLowerCase().includes(kw)),
  });

  const copyCode = async (code) => {
    try {
      await navigator.clipboard.writeText(code);
      setNotice(t('invites_copied', { code }));
    } catch {
      list.setError(t('invites_err_copy'));
    }
  };

  const gen = async () => {
    setGenErr('');
    const n = parseInt(count, 10) || 1;
    if (n < 1 || n > 50) { setGenErr(t('invites_err_range')); return; }
    if (custom.trim() && n > 1) { setGenErr(t('invites_err_custom')); return; }
    setGenning(true);
    try {
      const r = await api.createInvites({ count: n, note: note.trim(), code: custom.trim(), groupId: groupId || undefined });
      setNotice(t('invites_gen_ok', { n: r.invites.length, codes: r.invites.map((i) => i.code).join('、') }));
      setGenOpen(false);
      setNote('');
      setCustom('');
      list.setFilter('all');
      list.load();
    } catch (err) {
      setGenErr(err.message);
    } finally {
      setGenning(false);
    }
  };

  const [confirmDialog, confirm] = useConfirm();

  const del = async (code) => {
    if (!(await confirm({ title: t('delete'), message: t('invites_del_confirm', { code }), danger: true }))) return;
    try {
      await api.deleteInvite(code);
      list.load();
    } catch (err) {
      list.setError(err.message);
    }
  };

  return (
    <>
      {confirmDialog}
      <CrudPage
      list={list}
      banners={notice
        ? <Alert severity="success" sx={{ mb: 2, flexShrink: 0 }} onClose={() => setNotice('')}>{notice}</Alert>
        : null}
      primary={(
        <Button variant="contained" startIcon={<AddIcon />} onClick={() => { setGenErr(''); setGenOpen(true); }}>
          {t('invites_btn_gen')}
        </Button>
      )}
      filters={(
        <FilterChips
          options={STATUS_FILTERS.map((f) => ({ ...f, label: t(f.label) }))}
          value={list.filter}
          onChange={list.setFilter}
        />
      )}
      searchPlaceholder={t('invites_search_ph')}
      dialogs={(
        <FormDialog
          open={genOpen} onClose={() => setGenOpen(false)}
          title={t('invites_gen_title')}
          busy={genning} error={genErr}
          onSubmit={gen}
        >
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField label={t('invites_f_count')} type="number" size="small" fullWidth
              value={count} onChange={(e) => setCount(e.target.value)}
              InputProps={{ inputProps: { min: 1, max: 50 } }} />
            <TextField label={t('invites_f_note')} size="small" fullWidth
              value={note} onChange={(e) => setNote(e.target.value)} />
            <TextField label={t('invites_f_custom')} size="small" fullWidth
              value={custom} onChange={(e) => setCustom(e.target.value)} />
            {/* 绑定用户分组（可选）：用该码注册的用户自动归入所选分组；不绑定 → 归「未分组」 */}
            <TextField select size="small" fullWidth
              label={t('invites_f_group')}
              value={groupId}
              onChange={(e) => setGroupId(e.target.value)}>
              <MenuItem value="">{t('invites_f_group_none')}</MenuItem>
              {groupOptions.map((g) => (
                <MenuItem key={g.id} value={g.id}>
                  {`${'　'.repeat(g.depth)}${g.id === GROUP_NONE ? t('ugroup_none') : g.name}`}
                </MenuItem>
              ))}
            </TextField>
          </Stack>
        </FormDialog>
      )}
    >
      <Table size="small" stickyHeader>
        <TableHead>
          <TableRow>
            <TableCell sx={{ whiteSpace: 'nowrap' }}>{t('col_op')}</TableCell>
            <TableCell sx={{ width: 56 }}>#</TableCell>
            <TableCell>{t('col_status')}</TableCell>
            <TableCell>{t('invites_col_code')}</TableCell>
            <TableCell>{t('invites_col_note')}</TableCell>
            <TableCell>{t('invites_col_group')}</TableCell>
            <TableCell>{t('invites_col_used_by')}</TableCell>
            <TableCell>{t('invites_col_email')}</TableCell>
            <TableCell>{t('col_created')}</TableCell>
            <TableCell>{t('invites_col_used_at')}</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {list.total === 0 && !list.loading && (
            <EmptyState variant="row" colSpan={9}
              title={list.rows.length === 0 ? t('invites_empty') : t('invites_no_match')} />
          )}
          {list.pagedRows.map((iv, idx) => (
            <TableRow key={iv.code} hover>
              <TableCell sx={{ whiteSpace: 'nowrap' }}>
                {iv.status === 'unused' && (
                  <RowActions actions={[
                    { icon: <ContentCopyIcon fontSize="small" />, title: t('btn_copy'), onClick: () => copyCode(iv.code) },
                    { icon: <DeleteOutlineIcon fontSize="small" />, title: t('btn_del'), onClick: () => del(iv.code), danger: true },
                  ]} />
                )}
              </TableCell>
              <TableCell sx={{ color: 'text.secondary', fontSize: 12 }}>{list.page * list.rowsPerPage + idx + 1}</TableCell>
              <TableCell>
                <StatusChip label={iv.status === 'used' ? t('invites_st_used') : t('invites_st_unused')}
                  color={iv.status === 'used' ? 'default' : 'success'} />
              </TableCell>
              <TableCell sx={{ fontFamily: 'monospace', fontWeight: 700 }}>{iv.code}</TableCell>
              <TableCell sx={{ maxWidth: 200, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{iv.note || '-'}</TableCell>
              <TableCell>{iv.group_name || t('ugroup_none')}</TableCell>
              <TableCell>{iv.used_by || '-'}</TableCell>
              <TableCell sx={{ fontSize: 12, color: 'text.secondary' }}>{iv.used_email || '-'}</TableCell>
              <TableCell sx={{ color: 'text.secondary', fontSize: 12 }}>
                {iv.created_at ? fmtDateTime(iv.created_at) : '-'}
              </TableCell>
              <TableCell sx={{ color: 'text.secondary', fontSize: 12 }}>
                {iv.used_at ? fmtDateTime(iv.used_at) : '-'}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </CrudPage>
    </>
  );
}
