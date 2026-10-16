/**
 * pickai.work · 公共层 · 链接选择器（`LinkPicker`）
 *
 * 区块按钮 / 条目 / 导航 / 页脚共用。
 * 五态：none 纯展示 · url 外链 · anchor 页内区块 · **page 站内页面**（多页官网）· preset 预设入口。
 *
 * ⚠️ 安全：url 仅允许 http/https/mailto/tel（与 schema 的 SAFE_PROTOCOLS 同源），
 *    `javascript:` / `data:` 一律拒绝 —— 归一化时会降级为 none（见 site-schema.normalizeLink）。
 */
import React from 'react';
import { Stack, TextField, MenuItem } from '@mui/material';
import { LINK_TYPES, PRESETS } from './site-schema';
import { useT } from '../i18n';

const L = (t, s) => (typeof s === 'string' && s.startsWith('site_') ? t(s) : s);

export default function LinkPicker({ value, onChange, blocks = [], pages = [], size = 'small' }) {
  const t = useT();
  const link = value && typeof value === 'object' ? value : { type: 'none', value: '', target: '_self' };
  const set = (patch) => onChange({ ...link, ...patch });
  const pageOptions = (pages || []).filter((p) => p && p.id);

  return (
    <Stack spacing={1}>
      <TextField
        select size={size} label={t('site_f_link_type')} value={link.type}
        onChange={(e) => set({ type: e.target.value, value: '' })}
      >
        {LINK_TYPES.map((k) => (
          <MenuItem key={k} value={k}>{t(`site_link_${k}`)}</MenuItem>
        ))}
      </TextField>

      {link.type === 'url' && (
        <TextField
          size={size} label={t('site_f_link_url')} value={link.value}
          placeholder="https://example.com"
          onChange={(e) => set({ value: e.target.value })}
          helperText={t('site_hint_link_url')}
        />
      )}

      {link.type === 'anchor' && (
        <TextField
          select size={size} label={t('site_f_link_anchor')} value={link.value}
          onChange={(e) => set({ value: e.target.value })}
          helperText={t('site_hint_link_anchor')}
        >
          <MenuItem value="">—</MenuItem>
          {blocks.map((b) => (
            <MenuItem key={b.id} value={b.id}>
              {`${t('site_anchor_prefix')}${b.id} · ${L(t, (b.title || '').trim() || t('site_untitled'))}`}
            </MenuItem>
          ))}
        </TextField>
      )}

      {link.type === 'page' && (
        <TextField
          select size={size} label={t('site_f_link_page')} value={link.value}
          onChange={(e) => set({ value: e.target.value })}
          helperText={t('site_hint_link_page')}
        >
          {pageOptions.length === 0 && (
            <MenuItem value="">{t('site_page_none')}</MenuItem>
          )}
          {pageOptions.map((p) => (
            <MenuItem key={p.id} value={p.id}>{p.name}</MenuItem>
          ))}
        </TextField>
      )}

      {link.type === 'preset' && (
        <TextField
          select size={size} label={t('site_f_link_preset')} value={link.value}
          onChange={(e) => set({ value: e.target.value })}
        >
          {PRESETS.map((p) => (
            <MenuItem key={p.value} value={p.value}>{L(t, p.label)}</MenuItem>
          ))}
        </TextField>
      )}

      {link.type !== 'none' && (
        <TextField
          select size={size} label={t('site_f_link_target')} value={link.target}
          onChange={(e) => set({ target: e.target.value })}
        >
          <MenuItem value="_self">{t('site_opt_target_self')}</MenuItem>
          <MenuItem value="_blank">{t('site_opt_target_blank')}</MenuItem>
        </TextField>
      )}
    </Stack>
  );
}
