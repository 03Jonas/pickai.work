import React, { useRef, useState } from 'react';
import {
  Button, Dialog, DialogTitle, DialogContent, DialogActions, Stack, Alert,
  RadioGroup, FormControlLabel, Radio, Typography,
} from '@mui/material';
import ErrorAlert from '@shared/components/ErrorAlert';
import BusyButton from '@shared/components/BusyButton';
import UploadOutlinedIcon from '@mui/icons-material/UploadOutlined';
import DownloadOutlinedIcon from '@mui/icons-material/DownloadOutlined';
import { useT } from '../i18n';

/**
 * 通用导入导出组件（按钮顺序硬规范：导入在左、导出在右）
 *
 * 导入流程：下载模板 → 编辑 → 上传 CSV → 自动查重 → 用户选「覆盖/跳过」→ 导入 → 数量汇总
 *
 * Props:
 * - name          业务名，用于提示文案（如「敏感词」）
 * - fileName      导出与模板的文件名（不含扩展名）
 * - template      { headers: [...], rows: [[...]] } 模板内容（CSV）
 * - parseRows(dataRows)   CSV 数据行（不含表头的二维数组）→ 业务数据数组；校验失败 throw Error(原因)
 * - getDuplicates(data)   可选，Promise<string[]>：返回 data 中与现有记录重复的键列表
 * - doImport(data, mode)  Promise<{inserted, updated, skipped}>：执行导入，mode='overwrite'|'skip'
 * - exportData()          Promise<{ headers, rows }>：导出数据（rows 为二维数组）
 * - onDone()              导入完成后回调（页面刷新列表）
 */
export default function ImportExport({
  name = 'data', fileName = 'export', template, parseRows,
  getDuplicates, doImport, exportData, onDone,
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [stage, setStage] = useState('pick');    // pick / confirm / done
  const [error, setError] = useState('');
  const [data, setData] = useState(null);        // 解析后的业务数据
  const [dupCount, setDupCount] = useState(0);
  const [mode, setMode] = useState('skip');      // overwrite / skip
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const fileRef = useRef(null);

  // ---- CSV 生成与下载（带 BOM，Excel 直接打开不乱码） ----
  const csvEscape = (v) => {
    const s = v == null ? '' : String(v);
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const toCsv = ({ headers, rows }) =>
    '\ufeff' + [headers, ...rows].map((r) => r.map(csvEscape).join(',')).join('\r\n');
  const download = (csv, filename) => {
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url; a.download = filename; a.click();
    URL.revokeObjectURL(url);
  };

  const downloadTemplate = () => {
    download(toCsv(template), `${fileName}-${t('ie_tpl_file')}.csv`);
  };

  const handleExport = async () => {
    try {
      setBusy(true);
      download(toCsv(await exportData()), `${fileName}-${new Date().toISOString().slice(0, 10)}.csv`);
    } catch (err) {
      setError(t('ie_err_export', { msg: err.message }));
    } finally {
      setBusy(false);
    }
  };

  // ---- 导入：解析 + 查重 ----
  const openImport = () => {
    setStage('pick'); setError(''); setData(null); setResult(null); setDupCount(0);
    setOpen(true);
  };

  const parseCsv = (text) => {
    text = text.replace(/^\ufeff/, '');
    const rows = []; let row = []; let field = ''; let inQ = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (inQ) {
        if (c === '"') {
          if (text[i + 1] === '"') { field += '"'; i++; } else inQ = false;
        } else field += c;
      } else if (c === '"') inQ = true;
      else if (c === ',') { row.push(field); field = ''; }
      else if (c === '\n' || c === '\r') {
        if (c === '\r' && text[i + 1] === '\n') i++;
        row.push(field); field = '';
        if (row.some((f) => f !== '')) rows.push(row);
        row = [];
      } else field += c;
    }
    if (field !== '' || row.length) {
      row.push(field);
      if (row.some((f) => f !== '')) rows.push(row);
    }
    return rows;
  };

  const onFile = async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = ''; // 允许重复选择同一文件
    if (!file) return;
    setError('');
    try {
      const parsed = parseCsv(await file.text());
      if (parsed.length < 2) throw new Error(t('ie_err_norows'));
      const rows = parseRows(parsed.slice(1));
      if (!rows.length) throw new Error(t('ie_err_novalid'));
      const dups = getDuplicates ? (await getDuplicates(rows)) : [];
      setData(rows);
      setDupCount(Array.isArray(dups) ? dups.length : 0);
      setStage('confirm');
    } catch (err) {
      setError(t('ie_err_parse', { msg: err.message }));
      setStage('pick');
    }
  };

  const confirmImport = async () => {
    setBusy(true); setError('');
    try {
      const r = await doImport(data, mode);
      setResult(r);
      setStage('done');
      if (onDone) onDone();
    } catch (err) {
      setError(t('ie_err_import', { msg: err.message }));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {/* 按钮顺序硬规范：导入在左、导出在右；outlined 线框（与页面「添加」实心主按钮形成主/次层级） */}
      <Stack direction="row" spacing={1}>
        <Button variant="outlined" startIcon={<UploadOutlinedIcon />} onClick={openImport} disabled={busy}>{t('ie_import')}</Button>
        <Button variant="outlined" startIcon={<DownloadOutlinedIcon />} onClick={handleExport} disabled={busy}>{t('ie_export')}</Button>
      </Stack>

      <Dialog open={open} onClose={() => !busy && setOpen(false)} maxWidth="xs" fullWidth>
        <DialogTitle sx={{ fontWeight: 700 }}>{t('ie_dialog_title', { name })}</DialogTitle>
        <DialogContent>
          {error && <ErrorAlert error={error} />}

          {stage === 'pick' && (
            <Stack spacing={2} sx={{ mt: 1 }}>
              <Typography variant="body2" color="text.secondary" sx={{ whiteSpace: 'pre-line' }}>
                {t('ie_step_hint')}
              </Typography>
              <Stack direction="row" spacing={1}>
                <Button variant="outlined" startIcon={<DownloadOutlinedIcon />} onClick={downloadTemplate}>
                  {t('ie_btn_tpl')}
                </Button>
                <Button variant="contained" startIcon={<UploadOutlinedIcon />} onClick={() => fileRef.current && fileRef.current.click()}>
                  {t('ie_btn_pick')}
                </Button>
                <input ref={fileRef} type="file" accept=".csv,text/csv" hidden onChange={onFile} />
              </Stack>
            </Stack>
          )}

          {stage === 'confirm' && data && (
            <Stack spacing={2} sx={{ mt: 1 }}>
              <Alert severity={dupCount > 0 ? 'warning' : 'success'}>
                {t('ie_parsed', { n: data.length })}{dupCount > 0 ? t('ie_dup', { n: dupCount }) : t('ie_no_dup')}
              </Alert>
              {dupCount > 0 && (
                <RadioGroup value={mode} onChange={(e) => setMode(e.target.value)}>
                  <FormControlLabel value="overwrite" control={<Radio />} label={t('ie_overwrite')} />
                  <FormControlLabel value="skip" control={<Radio />} label={t('ie_skip')} />
                </RadioGroup>
              )}
            </Stack>
          )}

          {stage === 'done' && result && (
            <Alert severity="success" sx={{ mt: 1 }}>
              {t('ie_done', { ins: result.inserted || 0, upd: result.updated || 0, skip: result.skipped || 0 })}
              {result.invalid ? t('ie_done_invalid', { n: result.invalid }) : ''}
            </Alert>
          )}
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          {stage === 'confirm' && <Button onClick={() => setStage('pick')}>{t('ie_repick')}</Button>}
          <Button onClick={() => setOpen(false)} disabled={busy}>{t('btn_cancel')}</Button>
          {stage === 'confirm' && (
            <BusyButton variant="contained" busy={busy} onClick={confirmImport}>
              {t('ie_confirm')}
            </BusyButton>
          )}
          {stage === 'done' && (
            <Button variant="contained" onClick={() => setOpen(false)}>{t('ie_done_btn')}</Button>
          )}
        </DialogActions>
      </Dialog>
    </>
  );
}
