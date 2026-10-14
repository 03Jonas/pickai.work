/**
 * JAI-work 业务中台 · 知识库（B13）
 *
 * 定位：工作流可挂载的**业务资料集** —— 与 Skill 并列但职责不同：
 *   Skill 教 AI「怎么做」（方法/规范），知识库给 AI「依据什么」（事实/素材）。
 *
 * 形态：库列表（分页）→ 库详情（条目列表，同样分页）→ 条目录入（手写 / 粘贴 / 上传 .md）
 * 上传**只收 .md**，严格按制作规范解析（`##` 为条目边界），入库前先给解析预览。
 * 设计见 docs/jai-work-v1.0/14-知识库功能设计/。
 */
import React, { useState } from 'react';
import {
  Table, TableHead, TableBody, TableRow, TableCell, Button, IconButton, Typography,
  Stack, TextField, Dialog, DialogTitle, DialogContent, DialogActions, Chip, Alert,
  Tooltip, Box, Divider, Checkbox,
} from '@mui/material';
import ErrorAlert from '@shared/components/ErrorAlert';
import { fmtDateTime } from '@shared/utils/format';
import AddIcon from '@mui/icons-material/Add';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import DeleteSweepOutlinedIcon from '@mui/icons-material/DeleteSweepOutlined';
import BlockOutlinedIcon from '@mui/icons-material/BlockOutlined';
import PlayCircleOutlineIcon from '@mui/icons-material/PlayCircleOutline';
import UploadOutlinedIcon from '@mui/icons-material/UploadOutlined';
import RefreshIcon from '@mui/icons-material/Refresh';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import MenuBookOutlinedIcon from '@mui/icons-material/MenuBookOutlined';
import HelpOutlineIcon from '@mui/icons-material/HelpOutline';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import { api } from '../api';
import { useT } from '../i18n';
import CrudPage from '../components/CrudPage';
import FilterChips from '@shared/components/FilterChips';
import FormDialog from '../components/FormDialog';
import { useCrudList } from '@shared/hooks/useCrudList';
import { useFilePicker } from '@shared/hooks/useFilePicker';
import { useConfirm } from '@shared/components/ConfirmDialog';

const EMPTY_KB = { id: '', name: '', description: '', enabled: true };
const EMPTY_DOC = { id: '', kb_id: '', title: '', content: '' };
const ellipsis = { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' };

/** md 制作规范示例（与设计 §2.6 一致；同时用于「下载模板」） */
const MD_SPEC_SAMPLE = [
  '# 知识库名称',
  '',
  '## 第一条知识点标题',
  '这里写这条知识的具体内容。',
  '',
  '## 第二条知识点标题',
  '- 可以用列表',
  '- 每条聚焦一个知识点',
  '',
  '### 子标题会归入所属条目',
  '不会被切成单独条目。',
].join('\n');

export default function KnowledgePage() {
  const t = useT();
  const [current, setCurrent] = useState(null);   // 非空 = 进入该库的详情

  if (current) return <KnowledgeDetail kb={current} onBack={() => setCurrent(null)} />;
  return <KnowledgeList onOpen={setCurrent} />;
}

// ---------------- 列表视图 ----------------

function KnowledgeList({ onOpen }) {
  const t = useT();
  const crud = useCrudList({
    fetcher: async () => (await api.listKnowledge()).bases || [],
    filterFn: (f) => (row) => {
      if (f === 'all') return true;
      if (f === 'enabled') return !!row.enabled;
      return !row.enabled;
    },
    searchFn: (kw) => (row) => [row.name, row.description]
      .some((s) => String(s || '').toLowerCase().includes(kw)),
  });

  const [editing, setEditing] = useState(null);
  const [saving, setSaving] = useState(false);
  const [confirmDel, setConfirmDel] = useState(null);
  const [specOpen, setSpecOpen] = useState(false);

  const save = async () => {
    setSaving(true);
    try {
      const r = await api.saveKnowledgeBase(editing);
      crud.setRows((l) => [r.base, ...l.filter((x) => x.id !== r.base.id)]);
      setEditing(null);
    } catch (e) {
      crud.setError(e.message);
    } finally {
      setSaving(false);
    }
  };

  const toggle = async (kb) => {
    try {
      const r = await api.saveKnowledgeBase({ ...kb, enabled: !kb.enabled });
      crud.setRows((l) => l.map((x) => (x.id === kb.id ? { ...x, enabled: r.base.enabled } : x)));
    } catch (e) {
      crud.setError(e.message);
    }
  };

  const doDelete = async () => {
    try {
      await api.deleteKnowledgeBase(confirmDel.id);
      crud.setRows((l) => l.filter((x) => x.id !== confirmDel.id));
      setConfirmDel(null);
    } catch (e) {
      crud.setError(e.message);
      setConfirmDel(null);
    }
  };

  return (
    <CrudPage
      list={crud}
      primary={(
        <>
          <Button variant="contained" startIcon={<AddIcon />} onClick={() => setEditing({ ...EMPTY_KB })}>
            {t('kb_new')}
          </Button>
          <Button variant="text" size="small" startIcon={<HelpOutlineIcon />} onClick={() => setSpecOpen(true)}>
            {t('kb_spec_btn')}
          </Button>
        </>
      )}
      filters={(
        <FilterChips
          options={[
            { key: 'all', label: t('kb_filter_all') },
            { key: 'enabled', label: t('st_normal') },
            { key: 'disabled', label: t('st_disabled') },
          ]}
          value={crud.filter}
          onChange={crud.setFilter}
        />
      )}
      searchPlaceholder={t('kb_search_ph')}
      right={(
        <Tooltip title={t('btn_refresh')}>
          <IconButton size="small" onClick={crud.load}><RefreshIcon fontSize="small" /></IconButton>
        </Tooltip>
      )}
      dialogs={(
        <>
          {/* 新建 / 编辑库 */}
          <FormDialog
            open={!!editing} onClose={() => setEditing(null)} maxWidth="xs"
            title={editing?.id ? t('kb_edit') : t('kb_new')}
            busy={saving} submitLabel={t('save')} onSubmit={save}
          >
            <Stack spacing={2} sx={{ mt: 1 }}>
              <TextField label={t('kb_name')} size="small" fullWidth required
                value={editing?.name || ''} onChange={(e) => setEditing((s) => ({ ...s, name: e.target.value }))} />
              <TextField label={t('kb_desc')} size="small" fullWidth
                value={editing?.description || ''} onChange={(e) => setEditing((s) => ({ ...s, description: e.target.value }))} />
            </Stack>
          </FormDialog>

          {/* 删除确认 */}
          <Dialog open={!!confirmDel} onClose={() => setConfirmDel(null)} maxWidth="xs">
            <DialogTitle sx={{ fontWeight: 700 }}>{t('kb_del_title')}</DialogTitle>
            <DialogContent>
              <Typography variant="body2">
                {t('kb_del_confirm', { name: confirmDel?.name || '', n: confirmDel?.docCount || 0 })}
              </Typography>
              {confirmDel?.usage?.length > 0 && (
                <Alert severity="warning" sx={{ mt: 2 }}>
                  {t('kb_del_in_use', { n: confirmDel.usage.length })}
                </Alert>
              )}
            </DialogContent>
            <DialogActions>
              <Button onClick={() => setConfirmDel(null)}>{t('btn_cancel')}</Button>
              <Button color="error" variant="contained" onClick={doDelete}>{t('delete')}</Button>
            </DialogActions>
          </Dialog>

          {/* md 制作规范 */}
          <MdSpecDialog open={specOpen} onClose={() => setSpecOpen(false)} />
        </>
      )}
    >
      <Table stickyHeader size="small">
        <TableHead>
          <TableRow>
            <TableCell sx={{ whiteSpace: 'nowrap' }}>{t('col_op')}</TableCell>
            <TableCell sx={{ width: 56 }}>#</TableCell>
            <TableCell>{t('col_status')}</TableCell>
            <TableCell>{t('kb_col_name')}</TableCell>
            <TableCell>{t('kb_col_desc')}</TableCell>
            <TableCell align="center">{t('kb_col_docs')}</TableCell>
            <TableCell>{t('kb_col_usage')}</TableCell>
            <TableCell sx={{ whiteSpace: 'nowrap' }}>{t('col_created')}</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {crud.total === 0 && !crud.loading && (
            <TableRow><TableCell colSpan={8} align="center" sx={{ py: 5, color: 'text.secondary' }}>
              {t('kb_empty_hint')}
            </TableCell></TableRow>
          )}
          {crud.pagedRows.map((row, idx) => (
            <TableRow key={row.id} hover sx={{ opacity: row.enabled ? 1 : 0.5 }}>
              <TableCell sx={{ whiteSpace: 'nowrap' }}>
                <Tooltip title={t('kb_manage_docs')}>
                  <IconButton size="small" color="primary" onClick={() => onOpen(row)}>
                    <MenuBookOutlinedIcon fontSize="small" />
                  </IconButton>
                </Tooltip>
                <Tooltip title={t('btn_edit')}>
                  <IconButton size="small" onClick={() => setEditing({ ...row })}>
                    <EditOutlinedIcon fontSize="small" />
                  </IconButton>
                </Tooltip>
                <Tooltip title={row.enabled ? t('kb_disable') : t('kb_enable')}>
                  <IconButton size="small" color={row.enabled ? 'warning' : 'success'} onClick={() => toggle(row)}>
                    {row.enabled ? <BlockOutlinedIcon fontSize="small" /> : <PlayCircleOutlineIcon fontSize="small" />}
                  </IconButton>
                </Tooltip>
                <Tooltip title={t('btn_del')}>
                  <IconButton size="small" color="error" onClick={() => setConfirmDel(row)}>
                    <DeleteOutlineIcon fontSize="small" />
                  </IconButton>
                </Tooltip>
              </TableCell>
              <TableCell sx={{ color: 'text.secondary', fontSize: 12 }}>{crud.page * crud.rowsPerPage + idx + 1}</TableCell>
              <TableCell>
                <Chip size="small" label={row.enabled ? t('st_normal') : t('st_disabled')}
                  color={row.enabled ? 'success' : 'default'} variant="outlined" onClick={() => toggle(row)} />
              </TableCell>
              <TableCell sx={{ fontWeight: 600, maxWidth: 200, ...ellipsis }}>{row.name}</TableCell>
              <TableCell sx={{ maxWidth: 260, ...ellipsis, color: 'text.secondary' }}>
                {row.description || '-'}
              </TableCell>
              <TableCell align="center">{row.docCount}</TableCell>
              <TableCell sx={{ color: 'text.secondary', fontSize: 12 }}>
                {row.usage?.length ? t('kb_usage_n', { n: row.usage.length }) : t('kb_usage_none')}
              </TableCell>
              <TableCell sx={{ whiteSpace: 'nowrap', fontSize: 12.5, color: 'text.secondary' }}>
                {row.created_at ? fmtDateTime(row.created_at) : '-'}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </CrudPage>
  );
}

// ---------------- 详情视图（库内条目） ----------------

function KnowledgeDetail({ kb, onBack }) {
  const t = useT();
  const crud = useCrudList({
    fetcher: async () => (await api.listKnowledgeDocs(kb.id)).docs || [],
    searchFn: (kw) => (row) => [row.title, row.content]
      .some((s) => String(s || '').toLowerCase().includes(kw)),
  });

  const [editing, setEditing] = useState(null);
  const [saving, setSaving] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [specOpen, setSpecOpen] = useState(false);
  const [confirmDel, setConfirmDel] = useState(null);

  // ---- 批量删除（UsersPage 范式：工具行进按钮 → 列表勾选 → 确认弹窗一次删）----
  const [batchMode, setBatchMode] = useState(false);
  const [selected, setSelected] = useState(() => new Set());
  const [confirmBatch, setConfirmBatch] = useState(false);
  const [batchBusy, setBatchBusy] = useState(false);
  const [confirmDialog, confirm] = useConfirm();

  const toggleRow = (id) => setSelected((s) => {
    const n = new Set(s);
    if (n.has(id)) n.delete(id); else n.add(id);
    return n;
  });
  const allChecked = crud.rows.length > 0 && crud.rows.every((d) => selected.has(d.id));
  const someChecked = crud.rows.some((d) => selected.has(d.id));
  const toggleAll = () => setSelected((s) => {
    const n = new Set(s);
    if (allChecked) crud.rows.forEach((d) => n.delete(d.id));
    else crud.rows.forEach((d) => n.add(d.id));
    return n;
  });
  const exitBatch = () => { setBatchMode(false); setSelected(new Set()); };

  const doBatchDelete = async () => {
    setBatchBusy(true);
    try {
      await api.batchDeleteKnowledgeDocs(kb.id, [...selected]);
      crud.load(); // 删除后数据收缩，页码钳位交给 safePage
      setConfirmBatch(false);
      exitBatch();
    } catch (e) {
      crud.setError(e.message);
      setConfirmBatch(false);
    } finally {
      setBatchBusy(false);
    }
  };

  const askBatchDelete = async () => {
    const okGo = await confirm({
      title: t('kb_batch_del'),
      message: t('kb_batch_del_confirm', { n: selected.size }),
      danger: true,
      confirmLabel: t('delete'),
    });
    if (okGo) doBatchDelete();
  };

  const save = async () => {
    setSaving(true);
    try {
      const r = await api.saveKnowledgeDoc({ ...editing, kb_id: kb.id });
      crud.setRows((l) => [r.doc, ...l.filter((x) => x.id !== r.doc.id)]);
      setEditing(null);
    } catch (e) {
      crud.setError(e.message);
    } finally {
      setSaving(false);
    }
  };

  const doDelete = async () => {
    try {
      await api.deleteKnowledgeDoc(confirmDel.id);
      crud.setRows((l) => l.filter((x) => x.id !== confirmDel.id));
      setConfirmDel(null);
    } catch (e) {
      crud.setError(e.message);
      setConfirmDel(null);
    }
  };

  return (
    <>
      {confirmDialog}
      <CrudPage
      list={crud}
      primary={(
        <>
          <Button variant="outlined" startIcon={<ArrowBackIcon />} onClick={onBack}>
            {t('kb_back')}
          </Button>
          {batchMode ? (
            <>
              <Button variant="contained" color="error" startIcon={<DeleteOutlineIcon />}
                disabled={batchBusy || selected.size === 0} onClick={askBatchDelete}>
                {t('kb_batch_del')}
              </Button>
              <Button variant="text" onClick={exitBatch} disabled={batchBusy}>{t('btn_cancel')}</Button>
            </>
          ) : (
            <>
              <Button variant="contained" startIcon={<AddIcon />}
                onClick={() => setEditing({ ...EMPTY_DOC, kb_id: kb.id })}>
                {t('kb_doc_new')}
              </Button>
              <Button variant="outlined" startIcon={<UploadOutlinedIcon />} onClick={() => setImportOpen(true)}>
                {t('kb_import_md')}
              </Button>
              <Button variant="outlined" color="error" startIcon={<DeleteSweepOutlinedIcon />}
                disabled={crud.rows.length === 0}
                onClick={() => { setBatchMode(true); setSelected(new Set()); }}>
                {t('kb_batch_del')}
              </Button>
              <Button variant="text" size="small" startIcon={<HelpOutlineIcon />} onClick={() => setSpecOpen(true)}>
                {t('kb_spec_btn')}
              </Button>
            </>
          )}
        </>
      )}
      banners={batchMode ? (
        <Alert severity="info" sx={{ mb: 2, flexShrink: 0 }}>{t('kb_batch_selected', { n: selected.size })}</Alert>
      ) : null}
      searchPlaceholder={t('kb_doc_search_ph')}
      right={(
        <Tooltip title={t('btn_refresh')}>
          <IconButton size="small" onClick={crud.load}><RefreshIcon fontSize="small" /></IconButton>
        </Tooltip>
      )}
      dialogs={(
        <>
          {/* 条目编辑 */}
          <FormDialog
            open={!!editing} onClose={() => setEditing(null)} maxWidth="md"
            title={editing?.id ? t('kb_doc_edit') : t('kb_doc_new')}
            busy={saving} submitLabel={t('save')} onSubmit={save}
          >
            <Stack spacing={2} sx={{ mt: 1 }}>
              <TextField label={t('kb_doc_title')} size="small" fullWidth required
                value={editing?.title || ''} onChange={(e) => setEditing((s) => ({ ...s, title: e.target.value }))} />
              <TextField label={t('kb_doc_content')} multiline minRows={10} maxRows={22} fullWidth required
                value={editing?.content || ''} onChange={(e) => setEditing((s) => ({ ...s, content: e.target.value }))} />
            </Stack>
          </FormDialog>

          {/* md 导入（先预览再入库） */}
          <MdImportDialog
            open={importOpen} kb={kb} onClose={() => setImportOpen(false)}
            onDone={(docs) => { crud.setRows((l) => [...docs, ...l]); setImportOpen(false); }}
          />

          <MdSpecDialog open={specOpen} onClose={() => setSpecOpen(false)} />

          <Dialog open={!!confirmDel} onClose={() => setConfirmDel(null)} maxWidth="xs">
            <DialogTitle sx={{ fontWeight: 700 }}>{t('kb_doc_del_title')}</DialogTitle>
            <DialogContent>
              <Typography variant="body2">{t('kb_doc_del_confirm', { name: confirmDel?.title || '' })}</Typography>
            </DialogContent>
            <DialogActions>
              <Button onClick={() => setConfirmDel(null)}>{t('btn_cancel')}</Button>
              <Button color="error" variant="contained" onClick={doDelete}>{t('delete')}</Button>
            </DialogActions>
          </Dialog>
        </>
      )}
    >
      <Table stickyHeader size="small">
        <TableHead>
          <TableRow>
            <TableCell sx={{ whiteSpace: 'nowrap' }}>
              {batchMode ? (
                <Checkbox
                  size="small" sx={{ p: 0 }}
                  checked={allChecked}
                  indeterminate={!allChecked && someChecked}
                  onChange={toggleAll}
                />
              ) : t('col_op')}
            </TableCell>
            <TableCell sx={{ width: 56 }}>#</TableCell>
            <TableCell>{t('kb_doc_title')}</TableCell>
            <TableCell sx={{ width: 90 }} align="center">{t('kb_col_chars')}</TableCell>
            <TableCell>{t('kb_col_preview')}</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {crud.total === 0 && !crud.loading && (
            <TableRow><TableCell colSpan={5} align="center" sx={{ py: 5, color: 'text.secondary' }}>
              {t('kb_doc_empty')}
            </TableCell></TableRow>
          )}
          {crud.pagedRows.map((row, idx) => (
            <TableRow key={row.id} hover>
              <TableCell sx={{ whiteSpace: 'nowrap' }}>
                {batchMode ? (
                  <Checkbox
                    size="small" sx={{ p: 0.5 }}
                    checked={selected.has(row.id)}
                    onChange={() => toggleRow(row.id)}
                  />
                ) : (
                  <>
                    <Tooltip title={t('btn_edit')}>
                      <IconButton size="small" onClick={() => setEditing({ ...row })}>
                        <EditOutlinedIcon fontSize="small" />
                      </IconButton>
                    </Tooltip>
                    <Tooltip title={t('btn_del')}>
                      <IconButton size="small" color="error" onClick={() => setConfirmDel(row)}>
                        <DeleteOutlineIcon fontSize="small" />
                      </IconButton>
                    </Tooltip>
                  </>
                )}
              </TableCell>
              <TableCell sx={{ color: 'text.secondary', fontSize: 12 }}>{crud.page * crud.rowsPerPage + idx + 1}</TableCell>
              <TableCell sx={{ fontWeight: 600, maxWidth: 220, ...ellipsis }}>{row.title}</TableCell>
              <TableCell align="center" sx={{ color: 'text.secondary' }}>{String(row.content || '').length}</TableCell>
              <TableCell sx={{ maxWidth: 420, ...ellipsis, color: 'text.secondary' }}>
                {String(row.content || '').replace(/\s+/g, ' ')}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </CrudPage>
    </>
  );
}

// ---------------- md 导入弹窗（上传 → 预览 → 入库） ----------------

function MdImportDialog({ open, kb, onClose, onDone }) {
  const t = useT();
  const [fileName, setFileName] = useState('');
  const [items, setItems] = useState(null);   // 解析预览
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [text, setText] = useState('');

  const reset = () => { setFileName(''); setItems(null); setError(''); setText(''); };

  /** 只收 .md：非 md 直接拒绝（用户决策，不做额外引导）—— useFilePicker 统一文件选择读取 */
  const mdPicker = useFilePicker({
    accept: '.md,.markdown', mode: 'text', maxMB: 2,
    validate: (f) => {
      if (!/\.md$/i.test(f.name) && !/\.markdown$/i.test(f.name)) return t('kb_only_md');
      if (f.size > 2 * 1024 * 1024) return t('kb_file_too_big');
      return undefined;
    },
    onPick: async (content, file) => {
      setError('');
      setFileName(file.name);
      setText(content);
      setBusy(true);
      try {
        const r = await api.importKnowledgeMd({ kb_id: kb.id, text: content, preview: true });
        if (!r.ok) { setError(r.error || t('kb_parse_fail')); return; }
        setItems(r.items || []);
      } catch (e) {
        setError(e.message);
      } finally {
        setBusy(false);
      }
    },
    onError: (msg) => setError(msg),
  });

  const confirmImport = async () => {
    setBusy(true);
    try {
      const r = await api.importKnowledgeMd({ kb_id: kb.id, text });
      if (!r.ok) { setError(r.error || t('kb_parse_fail')); return; }
      onDone(r.docs || []);
      reset();
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onClose={() => { reset(); onClose(); }} maxWidth="md" fullWidth>
      <DialogTitle sx={{ fontWeight: 700 }}>{t('kb_import_md')}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ mt: 1 }}>
          <Alert severity="info" sx={{ fontSize: 13 }}>{t('kb_import_hint')}</Alert>
          <Stack direction="row" spacing={1} alignItems="center">
            <Button variant="outlined" component="label" startIcon={<UploadOutlinedIcon />}>
              {t('kb_pick_md')}
              <input {...mdPicker.inputProps} />
            </Button>
            {fileName && <Chip size="small" label={fileName} onDelete={() => reset()} />}
          </Stack>
          {error && <ErrorAlert error={error} sx={{ mb: 0 }} />}
          {busy && <Typography variant="body2" color="text.secondary">{t('kb_parsing')}</Typography>}
          {items && (
            <>
              <Divider />
              <Typography variant="body2" sx={{ fontWeight: 600 }}>
                {t('kb_preview_title', { n: items.length })}
              </Typography>
              <Box sx={{ maxHeight: 260, overflowY: 'auto', border: '1px solid', borderColor: 'divider', borderRadius: '8px', p: 1.5 }}>
                {items.map((it, i) => (
                  <Box key={i} sx={{ mb: 1 }}>
                    <Typography variant="body2" sx={{ fontWeight: 600 }}>
                      {i + 1}. {it.title}
                      <Typography component="span" variant="caption" color="text.secondary" sx={{ ml: 1 }}>
                        {t('kb_chars', { n: it.chars })}{it.tooLong ? ` · ${t('kb_too_long')}` : ''}
                      </Typography>
                    </Typography>
                    <Typography variant="caption" color="text.secondary"
                      sx={{ display: 'block', ...ellipsis, maxWidth: '100%' }}>
                      {String(it.content || '').replace(/\s+/g, ' ').slice(0, 120)}
                    </Typography>
                  </Box>
                ))}
              </Box>
            </>
          )}
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={() => { reset(); onClose(); }}>{t('btn_cancel')}</Button>
        <Button variant="contained" disabled={!items || !items.length || busy} onClick={confirmImport}>
          {t('kb_import_confirm', { n: items?.length || 0 })}
        </Button>
      </DialogActions>
    </Dialog>
  );
}

// ---------------- md 制作规范弹窗 ----------------

/** AI 整理提示词：用户复制到任意 AI 工具，把原始资料整理成可直接导入的 md（与解析规则一致） */
const KB_AI_PROMPT = [
  '请把我提供的资料整理成知识库条目，输出 Markdown，规则如下：',
  '1. 每个条目用「## 条目标题」开头，标题概括该条知识点；',
  '2. 每条只聚焦一个知识点，内容保持原文口径，不改写事实；',
  '3. 单条正文不超过 2000 字，超长就拆成多条；',
  '4. 条目内部的细节归类用「### 子标题」，子标题不会单独成条；',
  '5. 只输出整理后的 Markdown 正文，不要解释、不要加分割线。',
  '',
  '资料如下：',
  '（把你的原始资料粘贴在这里）',
].join('\n');

function MdSpecDialog({ open, onClose }) {
  const t = useT();
  const [copied, setCopied] = useState(false);
  const download = () => {
    const blob = new Blob([MD_SPEC_SAMPLE], { type: 'text/markdown;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'knowledge-template.md';
    a.click();
    URL.revokeObjectURL(a.href);
  };
  const copyPrompt = async () => {
    try {
      await navigator.clipboard.writeText(KB_AI_PROMPT);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch { /* 剪贴板不可用（http 环境等）时静默 */ }
  };
  return (
    <Dialog open={open} onClose={onClose} maxWidth="sm" fullWidth>
      <DialogTitle sx={{ fontWeight: 700 }}>{t('kb_spec_btn')}</DialogTitle>
      <DialogContent>
        <Stack spacing={1.5} sx={{ mt: 1 }}>
          <Typography variant="body2">{t('kb_spec_intro')}</Typography>
          <Box component="ul" sx={{ pl: 2.5, m: 0, fontSize: 13, lineHeight: 1.9 }}>
            <li>{t('kb_spec_r1')}</li>
            <li>{t('kb_spec_r2')}</li>
            <li>{t('kb_spec_r3')}</li>
          </Box>
          <Box component="pre" sx={{
            m: 0, p: 1.5, bgcolor: 'action.hover', borderRadius: '8px',
            fontSize: 12, lineHeight: 1.7, overflowX: 'auto', whiteSpace: 'pre-wrap',
          }}>
            {MD_SPEC_SAMPLE}
          </Box>
          {/* AI 整理提示词：复制到任意 AI 工具，把原始资料整理成可导入的 md */}
          <Typography variant="body2" sx={{ fontWeight: 600, mt: 1 }}>{t('kb_spec_ai_title')}</Typography>
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block' }}>
            {t('kb_spec_ai_hint')}
          </Typography>
          <Box component="pre" sx={{
            m: 0, p: 1.5, bgcolor: 'action.hover', borderRadius: '8px',
            fontSize: 12, lineHeight: 1.7, overflowX: 'auto', whiteSpace: 'pre-wrap',
          }}>
            {KB_AI_PROMPT}
          </Box>
          <Typography variant="caption" color="text.secondary">{t('kb_spec_fallback')}</Typography>
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={download} startIcon={<UploadOutlinedIcon sx={{ transform: 'rotate(180deg)' }} />}>
          {t('kb_spec_download')}
        </Button>
        <Button onClick={copyPrompt} startIcon={<ContentCopyIcon fontSize="small" />}>
          {copied ? t('kb_spec_copied') : t('kb_spec_copy_ai')}
        </Button>
        <Button variant="contained" onClick={onClose}>{t('btn_close')}</Button>
      </DialogActions>
    </Dialog>
  );
}
