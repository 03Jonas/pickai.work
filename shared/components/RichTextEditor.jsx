/**
 * pickai.work · 公共层 · 富文本编辑器（零依赖）
 *
 * 方案：contenteditable + document.execCommand 工具栏。
 * 为什么不上第三方编辑器（Quill/TipTap）：项目坚持零依赖（连 markdown 都自研），
 * execCommand 虽已标记 deprecated，但主流浏览器行为稳定，对「公告图文排版」这个
 * 场景足够；安全由**服务端白名单清理**兜底（server/rich-text.cjs），编辑器不做信任假设。
 *
 * 图片：走图片选择（useImagePicker）→ 注入的 uploadImage → 插入 <img>。
 *
 * 上提背景（2026-10-14）：原在 `console/src/components/RichTextEditor.jsx`（仅中台公告页使用），
 * 收进公共层供三端复用。⚠️ 依赖的 i18n key 为 `rte_*` / `an_img_fail`，
 *    未使用本组件的端**无需补字典**；若将来某端启用，须补齐这些 key。
 *
 * props: { value, onChange, placeholder, uploadImage }
 * @param {func} uploadImage (dataUrl) => Promise<{ url }>（注入端内 api，如 api.uploadBrandImage）
 */
import React, { useEffect, useRef, useState } from 'react';
import { Box, Stack, IconButton, Tooltip, Divider, Typography } from '@mui/material';
import FormatBoldIcon from '@mui/icons-material/FormatBold';
import FormatItalicIcon from '@mui/icons-material/FormatItalic';
import FormatUnderlinedIcon from '@mui/icons-material/FormatUnderlined';
import LooksTwoIcon from '@mui/icons-material/LooksTwo';
import Looks3Icon from '@mui/icons-material/Looks3';
import FormatListBulletedIcon from '@mui/icons-material/FormatListBulleted';
import FormatListNumberedIcon from '@mui/icons-material/FormatListNumbered';
import FormatQuoteIcon from '@mui/icons-material/FormatQuote';
import LinkIcon from '@mui/icons-material/Link';
import ImageOutlinedIcon from '@mui/icons-material/ImageOutlined';
import FormatClearIcon from '@mui/icons-material/FormatClear';
import { useT } from '../i18n';
import { useImagePicker } from '../hooks/useImagePicker';

export default function RichTextEditor({ value, onChange, placeholder, uploadImage }) {
  const t = useT();
  const ref = useRef(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  // 外部值 → DOM：仅当与当前 DOM 不一致时写入（避免打字时光标跳动）
  useEffect(() => {
    const el = ref.current;
    if (el && (value || '') !== el.innerHTML) el.innerHTML = value || '';
  }, [value]);

  const sync = () => { if (ref.current && onChange) onChange(ref.current.innerHTML); };
  const exec = (cmd, arg) => {
    if (ref.current) ref.current.focus();
    try { document.execCommand(cmd, false, arg); } catch { /* 忽略不支持的命令 */ }
    sync();
  };

  const imagePicker = useImagePicker({
    maxMB: 2,
    onPick: async (dataUrl) => {
      setBusy(true); setErr('');
      try {
        const r = await uploadImage(dataUrl);
        if (!r || !r.url) throw new Error((r && r.error) || t('an_img_fail'));
        exec('insertHTML', `<img src="${r.url}" alt="">`);
      } catch (e) {
        setErr(e.message || t('an_img_fail'));
      } finally {
        setBusy(false);
      }
    },
    onError: (msg) => setErr(msg),
  });

  const addLink = () => {
    const url = window.prompt(t('rte_link_ph'), 'https://');
    if (!url) return;
    exec('createLink', url);
  };

  const Btn = ({ title, onClick, children, disabled }) => (
    <Tooltip title={title}>
      <span>
        <IconButton size="small" onClick={onClick} disabled={disabled || busy}>{children}</IconButton>
      </span>
    </Tooltip>
  );

  return (
    <Box sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 1, overflow: 'hidden' }}>
      <Stack direction="row" alignItems="center" flexWrap="wrap" sx={{ px: 0.5, py: 0.25, bgcolor: 'action.hover' }}>
        <Btn title={t('rte_bold')} onClick={() => exec('bold')}><FormatBoldIcon fontSize="small" /></Btn>
        <Btn title={t('rte_italic')} onClick={() => exec('italic')}><FormatItalicIcon fontSize="small" /></Btn>
        <Btn title={t('rte_underline')} onClick={() => exec('underline')}><FormatUnderlinedIcon fontSize="small" /></Btn>
        <Divider orientation="vertical" flexItem sx={{ mx: 0.5 }} />
        <Btn title={t('rte_h2')} onClick={() => exec('formatBlock', 'h2')}><LooksTwoIcon fontSize="small" /></Btn>
        <Btn title={t('rte_h3')} onClick={() => exec('formatBlock', 'h3')}><Looks3Icon fontSize="small" /></Btn>
        <Btn title={t('rte_quote')} onClick={() => exec('formatBlock', 'blockquote')}><FormatQuoteIcon fontSize="small" /></Btn>
        <Divider orientation="vertical" flexItem sx={{ mx: 0.5 }} />
        <Btn title={t('rte_ul')} onClick={() => exec('insertUnorderedList')}><FormatListBulletedIcon fontSize="small" /></Btn>
        <Btn title={t('rte_ol')} onClick={() => exec('insertOrderedList')}><FormatListNumberedIcon fontSize="small" /></Btn>
        <Divider orientation="vertical" flexItem sx={{ mx: 0.5 }} />
        <Btn title={t('rte_link')} onClick={addLink}><LinkIcon fontSize="small" /></Btn>
        <Btn title={t('rte_image')} onClick={imagePicker.open}><ImageOutlinedIcon fontSize="small" /></Btn>
        <Btn title={t('rte_clear')} onClick={() => exec('removeFormat')}><FormatClearIcon fontSize="small" /></Btn>
        <input {...imagePicker.inputProps} />
      </Stack>
      <Box
        ref={ref}
        contentEditable
        suppressContentEditableWarning
        onInput={sync}
        onBlur={sync}
        data-placeholder={placeholder || t('rte_ph')}
        sx={{
          minHeight: 180, maxHeight: 420, overflowY: 'auto', p: 1.5, fontSize: 14, lineHeight: 1.7,
          outline: 'none',
          '&:empty:before': { content: 'attr(data-placeholder)', color: 'text.disabled' },
          '& img': { maxWidth: '100%', borderRadius: 1 },
          '& blockquote': { borderLeft: '3px solid', borderColor: 'divider', ml: 0, pl: 1.5, color: 'text.secondary' },
        }}
      />
      {!!err && <Typography variant="caption" color="error" sx={{ px: 1.5, pb: 0.5, display: 'block' }}>{err}</Typography>}
    </Box>
  );
}
