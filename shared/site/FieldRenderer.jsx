/**
 * pickai.work · 公共层 · 字段渲染器（`FieldRenderer`）
 *
 * **schema 驱动**：根据 `field.type` 渲染对应表单项 —— 新增字段类型只需在此加一个 case，
 * 编辑器（SiteEditor）永远不改。
 *
 * 支持类型：text / textarea / richtext / image / link / select / number / switch / color / list
 *
 * props:
 *   field        schema 字段声明（site-schema 的 fields[] 一项）
 *   value        当前值
 *   onChange     受控回调
 *   uploadImage  (dataUrl) => Promise<{ url }>   图片上传（终端注入 api.uploadSiteImage）
 *   blocks       锚点候选（LinkPicker 用）
 */
import React, { useState } from 'react';
import {
  Stack, TextField, MenuItem, Switch, FormControlLabel, InputAdornment,
  Typography, IconButton, Tooltip, Button, Box, Divider,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import ArrowUpwardIcon from '@mui/icons-material/ArrowUpward';
import ArrowDownwardIcon from '@mui/icons-material/ArrowDownward';
import ClearIcon from '@mui/icons-material/Clear';
import ImageOutlinedIcon from '@mui/icons-material/ImageOutlined';
import RichTextEditor from '../components/RichTextEditor';
import { useImagePicker } from '../hooks/useImagePicker';
import { useT } from '../i18n';
import LinkPicker from './LinkPicker';

/** `site_` 开头的 label 才翻译；其余按字面量（如 '2' / '3'） */
const L = (t, s) => (typeof s === 'string' && s.startsWith('site_') ? t(s) : s);

// ---------------------------------------------------------------------------
// 图片字段：预览 + 上传 + URL 兜底 + 清除
// ---------------------------------------------------------------------------
function ImageField({ field, value, onChange, uploadImage, dense }) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  const picker = useImagePicker({
    maxMB: 5,
    onPick: async (dataUrl) => {
      setErr('');
      // 未注入后端上传（如静态 demo）→ 直接存 dataUrl，本地可见
      if (!uploadImage) { onChange(dataUrl); return; }
      setBusy(true);
      try {
        const r = await uploadImage(dataUrl);
        if (!r || !r.url) throw new Error((r && r.error) || t('site_err_upload'));
        onChange(r.url);
      } catch (e) {
        setErr(String((e && e.message) || e));
      } finally {
        setBusy(false);
      }
    },
    onError: (m) => setErr(String(m || '')),
  });

  return (
    <Stack spacing={1}>
      <Stack direction="row" spacing={1} alignItems="center">
        <Box
          sx={{
            width: 56, height: 56, flexShrink: 0, borderRadius: 1.5, overflow: 'hidden',
            border: '1px solid', borderColor: 'divider', bgcolor: 'action.hover',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
          }}
        >
          {value
            ? <Box component="img" src={value} alt="" sx={{ width: '100%', height: '100%', objectFit: 'cover' }} />
            : <ImageOutlinedIcon sx={{ fontSize: 20, color: 'text.disabled' }} />}
        </Box>
        <Button size="small" variant="outlined" onClick={picker.open} disabled={busy}>
          {busy ? t('site_uploading') : t('site_btn_upload')}
        </Button>
        {value && (
          <Tooltip title={t('site_btn_clear')}>
            <IconButton size="small" onClick={() => onChange('')}><ClearIcon fontSize="small" /></IconButton>
          </Tooltip>
        )}
        <input {...picker.inputProps} />
      </Stack>
      {!dense && (
        <TextField
          size="small" label={t('site_f_image_url')} value={value || ''}
          onChange={(e) => onChange(e.target.value)}
          helperText={err || t('site_hint_image_url')}
          error={!!err}
        />
      )}
    </Stack>
  );
}

// ---------------------------------------------------------------------------
// 颜色字段：原生取色器 + hex 文本
// ---------------------------------------------------------------------------
function ColorField({ value, onChange }) {
  const hex = /^#[0-9a-fA-F]{6}$/.test(String(value || '')) ? value : '#000000';
  return (
    <Stack direction="row" spacing={1} alignItems="center">
      <Box
        component="input" type="color" value={hex}
        onChange={(e) => onChange(e.target.value)}
        sx={{ width: 44, height: 34, p: 0, border: '1px solid', borderColor: 'divider', borderRadius: 1, bgcolor: 'transparent', cursor: 'pointer' }}
      />
      <TextField size="small" value={value || ''} onChange={(e) => onChange(e.target.value)} sx={{ width: 130 }} />
    </Stack>
  );
}

// ---------------------------------------------------------------------------
// 列表字段：可重复子项（增删 + 上移/下移，⚠️ 不引拖拽库）
// ---------------------------------------------------------------------------
function ListField({ field, value, onChange, uploadImage, blocks, pages }) {
  const t = useT();
  const items = Array.isArray(value) ? value : [];
  const max = field.max || 30;

  const setItem = (i, patch) => onChange(items.map((it, k) => (k === i ? { ...it, ...patch } : it)));
  const add = () => {
    const blank = {};
    (field.fields || []).forEach((sf) => { blank[sf.key] = sf.type === 'link' ? { type: 'none', value: '', target: '_self' } : (sf.default ?? ''); });
    onChange([...items, blank]);
  };
  const move = (i, d) => {
    const j = i + d;
    if (j < 0 || j >= items.length) return;
    const next = items.slice();
    [next[i], next[j]] = [next[j], next[i]];
    onChange(next);
  };

  return (
    <Stack spacing={1}>
      {items.map((it, i) => (
        <Box key={i} sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 1.5, p: 1.25 }}>
          <Stack direction="row" alignItems="center" spacing={0.5} sx={{ mb: 1 }}>
            <Typography sx={{ fontSize: 12, fontWeight: 600, flex: 1, color: 'text.secondary' }}>
              {L(t, field.itemLabel || 'site_f_item')} {i + 1}
            </Typography>
            <Tooltip title={t('site_move_up')}>
              <span><IconButton size="small" disabled={i === 0} onClick={() => move(i, -1)}><ArrowUpwardIcon sx={{ fontSize: 16 }} /></IconButton></span>
            </Tooltip>
            <Tooltip title={t('site_move_down')}>
              <span><IconButton size="small" disabled={i === items.length - 1} onClick={() => move(i, 1)}><ArrowDownwardIcon sx={{ fontSize: 16 }} /></IconButton></span>
            </Tooltip>
            <Tooltip title={t('btn_delete')}>
              <IconButton size="small" onClick={() => onChange(items.filter((_, k) => k !== i))}>
                <DeleteOutlineIcon sx={{ fontSize: 16 }} />
              </IconButton>
            </Tooltip>
          </Stack>
          <Stack spacing={1.25}>
            {(field.fields || []).map((sf) => (
              <FieldRenderer
                key={sf.key} field={sf} value={it[sf.key]}
                onChange={(v) => setItem(i, { [sf.key]: v })}
                uploadImage={uploadImage} blocks={blocks} pages={pages}
              />
            ))}
          </Stack>
        </Box>
      ))}
      <Button size="small" startIcon={<AddIcon />} onClick={add} disabled={items.length >= max} sx={{ alignSelf: 'flex-start' }}>
        {L(t, field.itemLabel || 'site_f_item')}
      </Button>
    </Stack>
  );
}

// ---------------------------------------------------------------------------
// 主入口
// ---------------------------------------------------------------------------
export default function FieldRenderer({ field, value, onChange, uploadImage, blocks, pages }) {
  const t = useT();
  if (!field) return null;
  const label = L(t, field.label);
  const hint = field.hint ? L(t, field.hint) : undefined;

  switch (field.type) {
    case 'text':
      return (
        <TextField
          size="small" fullWidth label={label} value={value ?? ''}
          inputProps={{ maxLength: field.max || 200 }}
          helperText={hint}
          onChange={(e) => onChange(e.target.value)}
        />
      );

    case 'textarea':
      return (
        <TextField
          size="small" fullWidth multiline minRows={2} maxRows={6} label={label} value={value ?? ''}
          inputProps={{ maxLength: field.max || 1000 }}
          helperText={hint}
          onChange={(e) => onChange(e.target.value)}
        />
      );

    case 'richtext':
      return (
        <Box>
          <Typography sx={{ fontSize: 12, color: 'text.secondary', mb: 0.5 }}>{label}</Typography>
          <RichTextEditor value={value || ''} onChange={onChange} uploadImage={uploadImage} />
        </Box>
      );

    case 'image':
      return (
        <Box>
          <Typography sx={{ fontSize: 12, color: 'text.secondary', mb: 0.5 }}>{label}</Typography>
          <ImageField field={field} value={value} onChange={onChange} uploadImage={uploadImage} />
        </Box>
      );

    case 'link':
      return (
        <Box>
          <Typography sx={{ fontSize: 12, color: 'text.secondary', mb: 0.5 }}>{label}</Typography>
          <LinkPicker value={value} onChange={onChange} blocks={blocks} pages={pages} />
        </Box>
      );

    case 'color':
      return (
        <Box>
          <Typography sx={{ fontSize: 12, color: 'text.secondary', mb: 0.5 }}>{label}</Typography>
          <ColorField value={value} onChange={onChange} />
        </Box>
      );

    case 'number':
      return (
        <TextField
          size="small" fullWidth type="number" label={label} value={value ?? ''}
          inputProps={{ min: field.min, max: field.max, step: field.step || 1 }}
          helperText={hint}
          onChange={(e) => onChange(e.target.value === '' ? '' : Number(e.target.value))}
        />
      );

    case 'switch':
      return (
        <FormControlLabel
          control={<Switch size="small" checked={!!value} onChange={(e) => onChange(e.target.checked)} />}
          label={<Typography sx={{ fontSize: 13 }}>{label}</Typography>}
        />
      );

    case 'select':
      return (
        <TextField
          select size="small" fullWidth label={label} value={String(value ?? '')}
          helperText={hint}
          onChange={(e) => onChange(e.target.value)}
        >
          {(field.options || []).map((o) => (
            <MenuItem key={String(o.value)} value={String(o.value)}>{L(t, o.label)}</MenuItem>
          ))}
        </TextField>
      );

    case 'list':
      return (
        <Box>
          <Typography sx={{ fontSize: 12, color: 'text.secondary', mb: 0.5 }}>{label}</Typography>
          {hint && <Typography sx={{ fontSize: 11.5, color: 'text.disabled', mb: 0.75 }}>{hint}</Typography>}
          <Divider sx={{ mb: 1 }} />
          <ListField field={field} value={value} onChange={onChange} uploadImage={uploadImage} blocks={blocks} />
        </Box>
      );

    default:
      return null;
  }
}
