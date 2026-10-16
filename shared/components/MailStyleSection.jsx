/**
 * pickai.work · 公共层 · 邮件品牌样式区块
 *
 * 内容：站点地址 + 顶部 Banner + 底部 Logo（品牌 / 自定义二选一）+ 保存。
 * 存 `mail_settings`，保存即对**下一次发信**生效。
 *
 * 上提背景（2026-10-14）：中台与终端的 `MailPage` 各写了一份（几乎逐字相同），
 * 差异仅 4 处 —— 「站点占位符」「图片上传写入的字段名」「上传函数」「保存函数」→ 参数化后共用。
 *
 * ⚠️ 上传与保存由调用方注入（两端提交字段与成功回调不同）：
 *    · 中台：`uploadStyleImage(dataUrl, field)` 内 `set(field, url)`；保存 `api.saveMail(form)`
 *    · 终端：同上签名；保存只提交 4 个字段并回写 `r.config`
 * ⚠️ `pickImage` 的错误提示暂为**硬编码中文**（与两端原实现逐字一致），未 i18n 化。
 *
 * 用法：
 *   <MailStyleSection form={form} set={set}
 *     styleMsg={styleMsg} setStyleMsg={setStyleMsg}
 *     saving={styleSaving} onSave={saveStyle} uploadImage={uploadStyleImage}
 *     bannerField="mail_banner_url" logoField="mail_logo_url"
 *     sitePlaceholder="https://your-domain.com" />
 */
import React from 'react';
import {
  Box, Paper, Typography, TextField, Button, Alert, Stack, CircularProgress,
  FormControlLabel, Radio,
} from '@mui/material';
import UploadOutlinedIcon from '@mui/icons-material/UploadOutlined';
import { useT } from '../i18n';

/** 品牌样式上传限制（邮件客户端对大图/罕见格式兼容差，收紧门槛）——单位 KB */
const BANNER_MAX = 300;
const LOGO_MAX = 200;

const pickImage = (file, maxKb, onOk, onErr) => {
  if (!file) return;
  if (!/image\/(png|jpe?g)/i.test(file.type)) { onErr('仅支持 PNG / JPG 格式'); return; }
  if (file.size > maxKb * 1024) { onErr(`图片不能超过 ${maxKb}KB，请压缩后再上传`); return; }
  const reader = new FileReader();
  reader.onload = () => onOk(String(reader.result || ''));
  reader.onerror = () => onErr('读取文件失败');
  reader.readAsDataURL(file);
};

export default function MailStyleSection({
  form, set,
  styleMsg, setStyleMsg,
  saving, onSave,
  uploadImage,
  bannerField = 'mail_banner_url',
  logoField = 'mail_logo_url',
  sitePlaceholder = 'https://your-domain.com',
}) {
  const t = useT();

  const pick = (e, maxKb, field) => {
    pickImage(
      e.target.files?.[0], maxKb,
      (d) => uploadImage(d, field),
      (m) => setStyleMsg({ severity: 'error', text: m }),
    );
    e.target.value = '';
  };

  return (
    <Paper variant="outlined" sx={{ p: 2.5, mt: 2 }}>
      <Typography sx={{ fontWeight: 800, fontSize: 15 }}>{t('mail_style_title')}</Typography>
      <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>{t('mail_style_desc')}</Typography>
      {styleMsg && <Alert severity={styleMsg.severity} sx={{ mb: 2 }} onClose={() => setStyleMsg(null)}>{styleMsg.text}</Alert>}

      <TextField size="small" fullWidth sx={{ mb: 2 }} label={t('mail_style_site')}
        placeholder={sitePlaceholder} value={form.mail_site_url || ''}
        onChange={(e) => set('mail_site_url', e.target.value)}
        helperText={t('mail_style_site_hint')} />

      {/* 顶部 Banner */}
      <Typography sx={{ fontWeight: 700, fontSize: 13.5, mb: 1 }}>{t('mail_style_banner')}</Typography>
      {form.mail_banner_url ? (
        <Box component="img" src={form.mail_banner_url} alt="banner"
          sx={{ display: 'block', width: '100%', maxWidth: 400, mb: 1, borderRadius: '8px', border: '1px solid', borderColor: 'divider' }} />
      ) : (
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1 }}>
          {t('mail_style_banner_none')}
        </Typography>
      )}
      <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 0.5 }}>
        <Button size="small" variant="outlined" component="label" startIcon={<UploadOutlinedIcon />}>
          {form.mail_banner_url ? t('mail_style_replace') : t('mail_style_upload')}
          <input type="file" accept=".png,.jpg,.jpeg" hidden onChange={(e) => pick(e, BANNER_MAX, bannerField)} />
        </Button>
        {form.mail_banner_url && (
          <Button size="small" color="error" onClick={() => set('mail_banner_url', '')}>{t('mail_style_remove')}</Button>
        )}
      </Stack>
      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 2 }}>
        {t('mail_style_banner_hint')}
      </Typography>

      {/* 底部 Logo */}
      <Typography sx={{ fontWeight: 700, fontSize: 13.5, mb: 1 }}>{t('mail_style_logo')}</Typography>
      <FormControlLabel control={<Radio size="small" checked={form.mail_logo_mode !== 'custom'}
        onChange={() => set('mail_logo_mode', 'brand')} />}
        label={<Typography variant="body2">{t('mail_style_logo_brand')}</Typography>} />
      <FormControlLabel control={<Radio size="small" checked={form.mail_logo_mode === 'custom'}
        onChange={() => set('mail_logo_mode', 'custom')} />}
        label={<Typography variant="body2">{t('mail_style_logo_custom')}</Typography>} />
      {form.mail_logo_mode === 'custom' && (
        <Box sx={{ mt: 1 }}>
          {form.mail_logo_url && (
            <Box component="img" src={form.mail_logo_url} alt="logo"
              sx={{ display: 'block', height: 44, mb: 1, borderRadius: '8px', border: '1px solid', borderColor: 'divider', p: 0.5 }} />
          )}
          <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 0.5 }}>
            <Button size="small" variant="outlined" component="label" startIcon={<UploadOutlinedIcon />}>
              {form.mail_logo_url ? t('mail_style_replace') : t('mail_style_upload')}
              <input type="file" accept=".png,.jpg,.jpeg" hidden onChange={(e) => pick(e, LOGO_MAX, logoField)} />
            </Button>
            {form.mail_logo_url && (
              <Button size="small" color="error" onClick={() => set('mail_logo_url', '')}>{t('mail_style_remove')}</Button>
            )}
          </Stack>
        </Box>
      )}
      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 2 }}>
        {t('mail_style_logo_hint')}
      </Typography>

      <Button variant="contained" onClick={onSave} disabled={saving}>
        {saving ? <CircularProgress size={18} color="inherit" /> : t('mail_style_save')}
      </Button>
    </Paper>
  );
}
