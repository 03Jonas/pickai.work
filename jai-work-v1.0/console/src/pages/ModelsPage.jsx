import React, { useState } from 'react';
import {
  Table, TableHead, TableBody, TableRow, TableCell,
  Chip, Button, TextField, Stack, IconButton, Tooltip,
  MenuItem, InputAdornment,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import BlockOutlinedIcon from '@mui/icons-material/BlockOutlined';
import PlayCircleOutlineIcon from '@mui/icons-material/PlayCircleOutline';
import Visibility from '@mui/icons-material/Visibility';
import VisibilityOff from '@mui/icons-material/VisibilityOff';
import { api } from '../api';
import CrudPage from '../components/CrudPage';
import FormDialog from '../components/FormDialog';
import { useCrudList } from '@shared/hooks/useCrudList';
import { useT } from '../i18n';
import { useConfirm } from '@shared/components/ConfirmDialog';

// 与 server/byok.cjs 的 PROVIDERS 单一数据源对齐（用户端 BYOK 同款）：
// 选服务商 → 自动带出默认模型名；只有「自定义」才需要填 API 地址。
const PROVIDERS = [
  { value: 'deepseek', label: 'DeepSeek', model: 'deepseek-chat' },
  { value: 'openai', label: 'OpenAI', model: 'gpt-4o-mini' },
  { value: 'moonshot', labelKey: 'models_provider_moonshot', model: 'moonshot-v1-8k' },
  { value: 'custom', labelKey: 'models_provider_custom', model: '' },
];

const EMPTY_FORM = {
  provider: 'deepseek', model: 'deepseek-chat', display_name: '',
  api_base: '', api_key: '', note: '',
};

export default function ModelsPage() {
  const t = useT();

  // 列表状态（拉取 / 分页）统一交给公共 hook；本页无筛选与搜索
  const list = useCrudList({
    fetcher: async () => (await api.listModels()).models || [],
  });

  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [showKey, setShowKey] = useState(false); // API Key 显隐（与用户端 BYOK 一致）
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  const openAdd = () => {
    setForm({ ...EMPTY_FORM });
    setShowKey(false);
    setFormError('');
    setOpen(true);
  };

  const openEdit = (m) => {
    setForm({
      id: m.id,
      provider: m.provider || 'custom',
      model: m.model,
      display_name: m.display_name || '',
      api_base: m.api_base || '',
      api_key: '', // 留空 = 服务端沿用已存 Key（编辑时后端会用存量 Key 重新验证）
      note: m.note || '',
    });
    setShowKey(false);
    setFormError('');
    setOpen(true);
  };

  /** 切换服务商：带出该服务商的默认模型名；非自定义清空 API 地址（与用户端 BYOK 同规则） */
  const pickProvider = (v) => {
    setForm((f) => ({
      ...f,
      provider: v,
      model: PROVIDERS.find((p) => p.value === v)?.model || f.model,
      api_base: v === 'custom' ? f.api_base : '',
    }));
  };

  const save = async () => {
    setFormError('');
    if (!form.model.trim()) { setFormError(t('models_err_model')); return; }
    if (form.provider === 'custom' && !form.api_base.trim()) { setFormError(t('models_f_apibase_custom')); return; }
    setSaving(true);
    try {
      // 对齐用户端 BYOK：先真调一次模型接口验证，通过才落库（编辑时 Key 留空由服务端沿用已存 Key 验证）
      const v = await api.verifyModel(form);
      if (!v.ok) { setFormError(v.error || t('models_verify_fail')); return; }
      await api.saveModel(form);
      setOpen(false);
      list.load();
    } catch (err) {
      setFormError(err.message);
    } finally {
      setSaving(false);
    }
  };

  /**
   * 启停：单活跃不变式 —— 服务端保证「启用一个即自动停用其余」，
   * 这里只发目标状态，刷新后即可看到旧的变「已停用」。
   */
  const toggle = async (m) => {
    try {
      await api.toggleModel(m.id, m.status === 'active' ? 'disabled' : 'active');
      list.load();
    } catch (err) { alert(err.message); }
  };

  const [confirmDialog, confirm] = useConfirm();

  const del = async (m) => {
    if (!(await confirm({ title: t('delete'), message: t('models_del_confirm', { model: `${m.provider}/${m.model}` }), danger: true }))) return;
    try {
      await api.deleteModel(m.id);
      list.load();
    } catch (err) { alert(err.message); }
  };

  return (
    <>
      {confirmDialog}
      <CrudPage
      list={list}
      primary={(
        <Button variant="contained" startIcon={<AddIcon />} onClick={openAdd}>{t('models_btn_add')}</Button>
      )}
      dialogs={(
        /* 添加/编辑弹窗（字段与交互对齐用户端 BYOK：服务商下拉 + 自动带默认模型 + 自定义才填 API 地址 + Key 可显隐；
           保存 = 先真调验证再落库，见 save） */
        <FormDialog
          open={open} onClose={() => setOpen(false)} maxWidth="sm"
          title={form.id ? t('models_dialog_edit') : t('models_dialog_add')}
          busy={saving} error={formError}
          submitLabel={t('models_verify_save')}
          onSubmit={save}
        >
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField select label={t('models_f_provider')} size="small"
              value={form.provider} onChange={(e) => pickProvider(e.target.value)}>
              {PROVIDERS.map((p) => (
                <MenuItem key={p.value} value={p.value}>{p.labelKey ? t(p.labelKey) : p.label}</MenuItem>
              ))}
              {/* 存量模型若是已下线的服务商（如 zhipu/qwen），保底显示当前值，避免编辑时选择框空白 */}
              {!!form.provider && !PROVIDERS.some((p) => p.value === form.provider) && (
                <MenuItem value={form.provider}>{form.provider}</MenuItem>
              )}
            </TextField>
            <TextField label={t('models_f_model')} size="small" placeholder={t('models_f_model_ph')}
              value={form.model} onChange={(e) => setForm({ ...form, model: e.target.value })} />
            <TextField label={t('models_f_display')} size="small"
              value={form.display_name} onChange={(e) => setForm({ ...form, display_name: e.target.value })} />
            {/* 只有自定义服务商需要填 API 地址（官方服务商走内置地址） */}
            {form.provider === 'custom' && (
              <TextField label={t('models_f_apibase_custom')} size="small"
                name="model_api_base" autoComplete="off" placeholder="https://your-gateway.com/v1"
                value={form.api_base} onChange={(e) => setForm({ ...form, api_base: e.target.value })} />
            )}
            {/* autoComplete：服务商 api_key 非站点账号密码，显式声明防浏览器密码管理器误填 */}
            <TextField label={form.id ? t('models_f_apikey_edit') : t('models_f_apikey_add')} size="small"
              type={showKey ? 'text' : 'password'}
              name="model_api_key" autoComplete="new-password"
              value={form.api_key} onChange={(e) => setForm({ ...form, api_key: e.target.value })}
              InputProps={{
                endAdornment: (
                  <InputAdornment position="end">
                    <IconButton size="small" onClick={() => setShowKey((s) => !s)} edge="end">
                      {showKey ? <VisibilityOff fontSize="small" /> : <Visibility fontSize="small" />}
                    </IconButton>
                  </InputAdornment>
                ),
              }} />
            <TextField label={t('models_f_note')} size="small"
              value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} />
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
            <TableCell>{t('models_f_provider')}</TableCell>
            <TableCell>{t('models_col_model')}</TableCell>
            <TableCell>{t('models_col_apibase')}</TableCell>
            <TableCell>{t('models_col_apikey')}</TableCell>
            <TableCell>{t('models_col_note')}</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {list.rows.length === 0 && !list.loading && (
            <TableRow><TableCell colSpan={9} align="center" sx={{ py: 4, color: 'text.secondary' }}>
              {t('models_empty')}
            </TableCell></TableRow>
          )}
          {list.pagedRows.map((m, idx) => (
            <TableRow key={m.id} hover>
              <TableCell sx={{ whiteSpace: 'nowrap' }}>
                <Tooltip title={t('btn_edit')}>
                  <IconButton size="small" onClick={() => openEdit(m)}><EditOutlinedIcon fontSize="small" /></IconButton>
                </Tooltip>
                <Tooltip title={m.status === 'active' ? t('st_disabled') : t('models_enable_exclusive')}>
                  <IconButton size="small" color={m.status === 'active' ? 'warning' : 'success'} onClick={() => toggle(m)}>
                    {m.status === 'active' ? <BlockOutlinedIcon fontSize="small" /> : <PlayCircleOutlineIcon fontSize="small" />}
                  </IconButton>
                </Tooltip>
                <Tooltip title={t('btn_del')}><IconButton size="small" color="error" onClick={() => del(m)}><DeleteOutlineIcon fontSize="small" /></IconButton></Tooltip>
              </TableCell>
              <TableCell sx={{ color: 'text.secondary', fontSize: 12 }}>{list.page * list.rowsPerPage + idx + 1}</TableCell>
              <TableCell>
                <Chip size="small" label={m.status === 'active' ? t('st_active') : t('st_disabled')}
                  color={m.status === 'active' ? 'success' : 'default'} variant="outlined" />
              </TableCell>
              <TableCell sx={{ fontSize: 12, color: 'text.secondary' }}>{m.provider || '-'}</TableCell>
              <TableCell sx={{ fontWeight: 600 }}>{m.model}</TableCell>
              <TableCell sx={{ fontSize: 12, color: 'text.secondary' }}>{m.api_base || '-'}</TableCell>
              <TableCell sx={{ fontSize: 12 }}>{m.api_key || t('models_no_key')}</TableCell>
              <TableCell sx={{ fontSize: 12, color: 'text.secondary', maxWidth: 160, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{m.note || '-'}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </CrudPage>
    </>
  );
}
