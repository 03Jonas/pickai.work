/**
 * JAI-work 业务中台 · Skill 仓库
 * skill = markdown 提示词片段（领域知识包），供工作流 LLM 节点挂载，执行时注入模型。
 * 支持：新建（粘贴文本 / 上传 .md/.txt 文件）、编辑、启停、删除。
 * 列表形态与「模型管理」一致：工具行 + 分页表格（CrudPage / useCrudList）。
 */
import React, { useState } from 'react';
import {
  Table, TableHead, TableBody, TableRow, TableCell,
  Button, Chip, Alert, Dialog, DialogTitle, DialogContent, DialogActions,
  TextField, IconButton, Tooltip, Stack, Typography, InputAdornment, CircularProgress,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import BlockOutlinedIcon from '@mui/icons-material/BlockOutlined';
import PlayCircleOutlineIcon from '@mui/icons-material/PlayCircleOutline';
import UploadOutlinedIcon from '@mui/icons-material/UploadOutlined';
import RefreshIcon from '@mui/icons-material/Refresh';
import LockOutlinedIcon from '@mui/icons-material/LockOutlined';
import LockOpenOutlinedIcon from '@mui/icons-material/LockOpenOutlined';
import AutoAwesomeOutlinedIcon from '@mui/icons-material/AutoAwesomeOutlined';
import AutoGrowTextField from '@shared/components/AutoGrowTextField';
import { fmtDateTime } from '@shared/utils/format';
import { api } from '../api';
import { useT } from '../i18n';
import CrudPage from '../components/CrudPage';
import FilterChips from '@shared/components/FilterChips';
import UnlockDialog from '../components/UnlockDialog';
import { useCrudList } from '@shared/hooks/useCrudList';
import { useFilePicker } from '@shared/hooks/useFilePicker';

const EMPTY = { id: '', name: '', description: '', content: '', enabled: true };
const ellipsis = { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' };

export default function SkillsPage() {
  const t = useT();

  // 列表状态（拉取 / 分页）统一交给公共 hook；本页无筛选与搜索
  const crud = useCrudList({
    fetcher: async () => (await api.listSkills()).skills || [],
    filterFn: (f) => (row) => {
      if (f === 'all') return true;
      if (f === 'enabled') return !!row.enabled;
      return !row.enabled;
    },
    searchFn: (kw) => (row) => [row.name, row.description]
      .some((s) => String(s || '').toLowerCase().includes(kw)),
  });

  const [editing, setEditing] = useState(null); // {id?, name...} | null
  const [saving, setSaving] = useState(false);
  const [confirmDel, setConfirmDel] = useState(null);
  // AI 生成草稿（仅新建；与「新建工作流」同款交互：描述场景 → 兜底模型生成 → 自动填表单）
  const [aiScene, setAiScene] = useState('');
  const [aiBusy, setAiBusy] = useState(false);
  const [aiMsg, setAiMsg] = useState(null); // { type, text }

  const openAdd = () => {
    setEditing({ ...EMPTY });
    setAiScene('');
    setAiMsg(null);
  };

  const doAiDraft = async () => {
    const scene = aiScene.trim();
    if (!scene) return;
    setAiBusy(true);
    setAiMsg(null);
    try {
      const r = await api.draftSkill(scene);
      if (!r.ok) { setAiMsg({ type: 'error', text: r.error || t('sk_ai_fail') }); return; }
      setEditing((s) => ({ ...(s || EMPTY), name: r.draft.name, description: r.draft.description, content: r.draft.content }));
      setAiMsg({ type: 'success', text: t('sk_ai_ok', { model: r.model || '-' }) });
    } catch (e) {
      setAiMsg({ type: 'error', text: e.message });
    } finally {
      setAiBusy(false);
    }
  };

  const save = async () => {
    setSaving(true);
    try {
      await api.saveSkill(editing);
      // 顺序由服务端决定（创建时间倒序）→ 重拉保证与列表一致（编辑旧 Skill 不会错误置顶）
      crud.load();
      setEditing(null);
    } catch (e) {
      crud.setError(e.message);
    } finally {
      setSaving(false);
    }
  };

  const toggle = async (s) => {
    try {
      await api.saveSkill({ ...s, enabled: !s.enabled });
      crud.setRows((l) => l.map((x) => (x.id === s.id ? { ...x, enabled: !x.enabled } : x)));
    } catch (e) {
      crud.setError(e.message);
    }
  };

  /** 锁定 = 自由操作；解锁走 UnlockDialog 双重验证（密码 + 管理员邮箱验证码） */
  const doLock = async (s) => {
    try {
      const r = await api.lockSkill(s.id);
      crud.setRows((l) => l.map((x) => (x.id === s.id ? { ...x, locked: r.skill?.locked } : x)));
    } catch (e) {
      crud.setError(e.message);
    }
  };
  const doUnlock = async (creds) => api.unlockSkill(unlockTarget.id, creds);
  const [unlockTarget, setUnlockTarget] = useState(null);

  const remove = async (id) => {
    try {
      await api.deleteSkill(id);
      crud.setRows((l) => l.filter((x) => x.id !== id));
      setConfirmDel(null);
    } catch (e) {
      crud.setError(e.message);
    }
  };

  // 上传 .md/.txt → 填入编辑器内容（useFilePicker 统一文件选择读取）
  const filePicker = useFilePicker({
    accept: '.md,.markdown,.txt', mode: 'text',
    validate: (f) => (f.size > 64 * 1024 ? t('sk_file_too_big') : undefined),
    onPick: (text, f) => {
      setEditing((s) => ({ ...(s || EMPTY), content: text, name: (s?.name || f.name.replace(/\.(md|txt|markdown)$/i, '')) }));
    },
    onError: (msg) => { crud.setError(msg); },
  });

  return (
    <CrudPage
      list={crud}
      primary={(
        <>
          <Button variant="contained" startIcon={<AddIcon />} onClick={openAdd}>
            {t('sk_new')}
          </Button>
          <Button variant="outlined" startIcon={<UploadOutlinedIcon />} onClick={filePicker.open}>
            {t('sk_upload')}
          </Button>
          <input {...filePicker.inputProps} />
        </>
      )}
      filters={(
        <FilterChips
          options={[
            { key: 'all', label: t('sk_filter_all') },
            { key: 'enabled', label: t('st_active') },
            { key: 'disabled', label: t('sk_disabled') },
          ]}
          value={crud.filter}
          onChange={crud.setFilter}
        />
      )}
      searchPlaceholder={t('sk_search_ph')}
      right={(
        <Tooltip title={t('btn_refresh')}>
          <IconButton size="small" onClick={crud.load}><RefreshIcon fontSize="small" /></IconButton>
        </Tooltip>
      )}
      dialogs={(
        <>
          {/* 新建 / 编辑弹窗 */}
          <Dialog open={!!editing} onClose={() => setEditing(null)} maxWidth="md" fullWidth>
            <DialogTitle sx={{ fontWeight: 700 }}>{editing?.id ? t('sk_edit') : t('sk_new')}</DialogTitle>
            <DialogContent>
              {editing && (
                <Stack spacing={2} sx={{ mt: 1 }}>
                  {/* AI 生成草稿（仅新建）：描述场景 → 平台兜底模型生成 → 自动填入下方表单 */}
                  {!editing.id && (
                    <>
                      <Stack direction="row" spacing={1} alignItems="flex-start">
                        <AutoGrowTextField label={t('sk_ai_scene')} size="small" minRows={2} maxRows={6} fullWidth
                          value={aiScene} placeholder={t('sk_ai_scene_ph')}
                          onChange={(e) => setAiScene(e.target.value)} />
                        <Button variant="outlined" onClick={doAiDraft} disabled={aiBusy || !aiScene.trim()}
                          startIcon={aiBusy ? <CircularProgress size={14} /> : <AutoAwesomeOutlinedIcon />}
                          sx={{ mt: 0.5, whiteSpace: 'nowrap', flexShrink: 0 }}>
                          {aiBusy ? t('sk_ai_generating') : t('sk_ai_btn')}
                        </Button>
                      </Stack>
                      {aiMsg && <Alert severity={aiMsg.type} sx={{ py: 0.25 }}>{aiMsg.text}</Alert>}
                    </>
                  )}
                  <TextField label={t('sk_name')} size="small" value={editing.name} required
                    onChange={(e) => setEditing((s) => ({ ...s, name: e.target.value }))} />
                  <TextField label={t('sk_desc')} size="small" value={editing.description}
                    onChange={(e) => setEditing((s) => ({ ...s, description: e.target.value }))} />
                  <TextField label={t('sk_content')} multiline minRows={10} maxRows={22} value={editing.content} required
                    placeholder={t('sk_content_ph')}
                    onChange={(e) => setEditing((s) => ({ ...s, content: e.target.value }))}
                    InputProps={{
                      endAdornment: (
                        <InputAdornment position="end" sx={{ alignSelf: 'flex-start', mt: 1 }}>
                          <Tooltip title={t('sk_upload')}>
                            <IconButton size="small" onClick={filePicker.open}><UploadOutlinedIcon fontSize="small" /></IconButton>
                          </Tooltip>
                        </InputAdornment>
                      ),
                    }} />
                  <Alert severity="info" sx={{ py: 0.5 }}>{t('sk_content_hint')}</Alert>
                </Stack>
              )}
            </DialogContent>
            <DialogActions>
              <Button onClick={() => setEditing(null)}>{t('btn_cancel')}</Button>
              <Button variant="contained" disabled={saving || !editing?.name?.trim() || !editing?.content?.trim()} onClick={save}>
                {t('save')}
              </Button>
            </DialogActions>
          </Dialog>

          {/* 删除确认 */}
          <Dialog open={!!confirmDel} onClose={() => setConfirmDel(null)}>
            <DialogTitle sx={{ fontWeight: 700 }}>{t('sk_del_title')}</DialogTitle>
            <DialogContent>
              <Typography>{t('sk_del_msg', { name: confirmDel?.name || '' })}</Typography>
            </DialogContent>
            <DialogActions>
              <Button onClick={() => setConfirmDel(null)}>{t('btn_cancel')}</Button>
              <Button color="error" variant="contained" onClick={() => remove(confirmDel.id)}>{t('delete')}</Button>
            </DialogActions>
          </Dialog>

          {/* 解锁双重验证（Skill 锁定后须先解锁） */}
          <UnlockDialog
            open={!!unlockTarget} onClose={() => setUnlockTarget(null)} onUnlocked={crud.load}
            target={unlockTarget?.name || ''}
            unlock={doUnlock}
          />
        </>
      )}
    >
      {/* minWidth：列较多时给表格一个下限宽度，窄屏由外层 TableContainer 横向滚动 */}
      <Table size="small" stickyHeader sx={{ minWidth: 1000 }}>
        <TableHead>
          <TableRow>
            <TableCell sx={{ whiteSpace: 'nowrap' }}>{t('col_op')}</TableCell>
            <TableCell sx={{ width: 56 }}>#</TableCell>
            <TableCell>{t('col_status')}</TableCell>
            <TableCell sx={{ minWidth: 140 }}>{t('sk_name')}</TableCell>
            <TableCell>{t('sk_col_desc')}</TableCell>
            <TableCell sx={{ whiteSpace: 'nowrap' }}>{t('sk_col_size')}</TableCell>
            <TableCell sx={{ whiteSpace: 'nowrap' }}>{t('sk_col_mount')}</TableCell>
            <TableCell sx={{ whiteSpace: 'nowrap' }}>{t('col_created')}</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {crud.rows.length === 0 && !crud.loading && (
            <TableRow><TableCell colSpan={8} align="center" sx={{ py: 4, color: 'text.secondary' }}>
              {t('sk_empty')}
            </TableCell></TableRow>
          )}
          {/* 注意：行变量必须叫 row —— 叫 t 会遮蔽 i18n 的 t 函数（09-30 白屏根因） */}
          {crud.pagedRows.map((row, idx) => {
            return (
              <TableRow key={row.id} hover>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>
                  <Tooltip title={t('edit')}>
                    <IconButton size="small" onClick={() => setEditing({ ...row })}><EditOutlinedIcon fontSize="small" /></IconButton>
                  </Tooltip>
                  <Tooltip title={row.enabled ? t('sk_disable') : t('sk_enable')}>
                    <IconButton size="small" color={row.enabled ? 'warning' : 'success'} onClick={() => toggle(row)}>
                      {row.enabled ? <BlockOutlinedIcon fontSize="small" /> : <PlayCircleOutlineIcon fontSize="small" />}
                    </IconButton>
                  </Tooltip>
                  <Tooltip title={row.locked ? t('sk_unlock') : t('sk_lock')}>
                    <IconButton size="small" color={row.locked ? 'warning' : 'default'}
                      onClick={() => (row.locked ? setUnlockTarget(row) : doLock(row))}>
                      {row.locked ? <LockOutlinedIcon fontSize="small" /> : <LockOpenOutlinedIcon fontSize="small" />}
                    </IconButton>
                  </Tooltip>
                  <Tooltip title={row.locked ? t('sk_locked_delete') : t('delete')}>
                    <IconButton size="small" color="error" disabled={row.locked} onClick={() => setConfirmDel(row)}><DeleteOutlineIcon fontSize="small" /></IconButton>
                  </Tooltip>
                </TableCell>
                <TableCell sx={{ color: 'text.secondary', fontSize: 12 }}>{crud.page * crud.rowsPerPage + idx + 1}</TableCell>
                <TableCell>
                  <Chip size="small" variant="outlined" color={row.enabled ? 'success' : 'default'}
                    label={row.enabled ? t('st_active') : t('sk_disabled')} />
                </TableCell>
                <TableCell sx={{ fontWeight: 600, maxWidth: 280, ...ellipsis }}>
                  <span>{row.name}</span>
                </TableCell>
                <TableCell sx={{ fontSize: 12.5, color: 'text.secondary', maxWidth: 260, ...ellipsis }}>
                  <Tooltip title={row.description || ''}><span>{row.description || '-'}</span></Tooltip>
                </TableCell>
                <TableCell sx={{ whiteSpace: 'nowrap', fontSize: 12, color: 'text.secondary' }}>
                  {t('sk_size', { n: (row.content || '').length })}
                </TableCell>
                {/* 挂载数量：被多少个「工作流节点」挂载（同一工作流挂多节点会算多）；悬停看明细 */}
                <TableCell sx={{ whiteSpace: 'nowrap' }}>
                  {row.mountCount ? (
                    <Tooltip title={(row.mounts || []).map((m) => `${m.name}（${t(`wf_node_${m.node}`)}）`).join('、')}>
                      <Chip size="small" variant="outlined" color="primary"
                        label={t('sk_mount_n', { n: row.mountCount })} />
                    </Tooltip>
                  ) : (
                    <Typography variant="caption" color="text.secondary">{t('sk_mount_none')}</Typography>
                  )}
                </TableCell>
                <TableCell sx={{ whiteSpace: 'nowrap', fontSize: 12.5, color: 'text.secondary' }}>
                  {row.createdAt ? fmtDateTime(row.createdAt) : '-'}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </CrudPage>
  );
}
