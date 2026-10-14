/**
 * 附件选择 + 上传（两端共用）
 *
 * 用途：提工单弹窗、用户端工单回复、中台工单回复 —— 三处同一套交互与校验。
 * 上传走后端 `POST /api/tickets/upload`（服务端签发 /api/uploads/ 地址），组件不关心具体接口。
 *
 * props:
 *   value / onChange  已上传附件数组 [{name,url,size}]
 *   upload            async (name, dataUrl) => { ok, file, error }（由调用方绑定 api）
 *   max / maxMB       数量与单文件体积上限（须与后端 ATT_MAX_COUNT / ATT_MAX_BYTES 一致）
 *   accept            文件类型（默认与后端 ATT_EXTS 白名单一致）
 *   labels            { add, uploading, hint, max, big(fileName), fail }（文案由调用方做 i18n）
 *   dense             紧凑模式（工单回复区用：按钮更小、不显示提示文字）
 *   disabled
 */
import React, { useRef, useState } from 'react';
import { Button, Chip, Stack, Typography, Box } from '@mui/material';
import AttachFileRoundedIcon from '@mui/icons-material/AttachFileRounded';

const DEFAULT_ACCEPT = '.png,.jpg,.jpeg,.gif,.webp,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.md,.csv,.zip';

const readAsDataUrl = (file) => new Promise((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(String(r.result || ''));
  r.onerror = () => reject(new Error('read failed'));
  r.readAsDataURL(file);
});

const humanSize = (n) => (n >= 1024 * 1024
  ? `${(n / 1024 / 1024).toFixed(1)} MB`
  : `${Math.max(1, Math.round(n / 1024))} KB`);

export default function AttachmentPicker({
  value = [], onChange, upload, max = 3, maxMB = 3, accept = DEFAULT_ACCEPT,
  labels = {}, dense = false, disabled = false, sx,
}) {
  const fileRef = useRef(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');

  const pick = async (e) => {
    const picked = Array.from(e.target.files || []);
    e.target.value = ''; // 允许再次选择同一个文件
    if (!picked.length) return;
    if (value.length + picked.length > max) {
      setError(labels.max || '');
      return;
    }
    setUploading(true); setError('');
    try {
      for (const f of picked) {
        if (f.size > maxMB * 1024 * 1024) {
          setError(typeof labels.big === 'function' ? labels.big(f.name) : (labels.big || ''));
          continue;
        }
        const dataUrl = await readAsDataUrl(f);
        const r = await upload(f.name, dataUrl);
        if (r && r.ok) onChange([...value, r.file]);
        else setError((r && r.error) || labels.fail || '');
      }
    } catch {
      setError(labels.fail || '');
    } finally {
      setUploading(false);
    }
  };

  return (
    <Box sx={sx}>
      <input ref={fileRef} type="file" multiple hidden accept={accept} onChange={pick} />
      <Stack direction="row" spacing={1} alignItems="center" useFlexGap flexWrap="wrap">
        <Button
          size={dense ? 'small' : 'small'}
          startIcon={<AttachFileRoundedIcon fontSize={dense ? 'small' : 'small'} />}
          disabled={disabled || uploading || value.length >= max}
          onClick={() => fileRef.current && fileRef.current.click()}
          sx={dense ? { minWidth: 0, px: 1 } : undefined}
        >
          {uploading ? (labels.uploading || '…') : (labels.add || '')}
        </Button>
        {!dense && labels.hint && (
          <Typography variant="caption" color="text.disabled">{labels.hint}</Typography>
        )}
      </Stack>
      {!!error && (
        <Typography variant="caption" color="error.main" sx={{ display: 'block', mt: 0.5 }}>{error}</Typography>
      )}
      {value.length > 0 && (
        <Stack direction="row" spacing={1} useFlexGap flexWrap="wrap" sx={{ mt: 1 }}>
          {value.map((f) => (
            <Chip
              key={f.url}
              size="small"
              variant="outlined"
              label={`${f.name} · ${humanSize(f.size)}`}
              onDelete={disabled ? undefined : () => onChange(value.filter((x) => x.url !== f.url))}
              sx={{ maxWidth: 260 }}
            />
          ))}
        </Stack>
      )}
    </Box>
  );
}
