/**
 * JAI-work 业务中台 · 工作流编辑器
 * 固定管线的可视化呈现（节点连线，不可增删）；点击节点配置：
 *  - LLM 节点：提示词覆盖（D4：整体替换 system 人设）+ 挂载 skill
 *  - 参数节点：生成方式 / 探测检查项 / 修复上限与兜底（按语义挂到对应节点）
 * 保存即对「下一次构建」生效（进行中任务用开始时快照）。
 */
import React, { useEffect, useMemo, useState } from 'react';
import {
  Box, Paper, Typography, Button, IconButton, Stack, Drawer, TextField,
  Switch, FormControlLabel, Checkbox, Divider, Alert, Chip, Slider,
  Select, MenuItem, CircularProgress, useTheme,
} from '@mui/material';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import SaveOutlinedIcon from '@mui/icons-material/SaveOutlined';
import PlayArrowOutlinedIcon from '@mui/icons-material/PlayArrowOutlined';
import ChatBubbleOutlineIcon from '@mui/icons-material/ChatBubbleOutline';
import DescriptionOutlinedIcon from '@mui/icons-material/DescriptionOutlined';
import HowToRegOutlinedIcon from '@mui/icons-material/HowToRegOutlined';
import AutoAwesomeOutlinedIcon from '@mui/icons-material/AutoAwesomeOutlined';
import FactCheckOutlinedIcon from '@mui/icons-material/FactCheckOutlined';
import BuildOutlinedIcon from '@mui/icons-material/BuildOutlined';
import Inventory2OutlinedIcon from '@mui/icons-material/Inventory2Outlined';
import { api } from '../api';
import { useT } from '../i18n';

const NODE_W = 152;
const NODE_H = 72;
const GAP = 44;

// 节点定义：kind=llm 可配提示词+skill；params 指定该节点承载的参数区块
const NODES = [
  { key: 'chat', labelKey: 'wf_node_chat', kind: 'llm', icon: <ChatBubbleOutlineIcon />, descKey: 'wf_node_chat_desc' },
  { key: 'prd', labelKey: 'wf_node_prd', kind: 'llm', icon: <DescriptionOutlinedIcon />, descKey: 'wf_node_prd_desc' },
  { key: 'confirm', labelKey: 'wf_node_confirm', kind: 'human', icon: <HowToRegOutlinedIcon />, descKey: 'wf_node_confirm_desc' },
  { key: 'generate', labelKey: 'wf_node_generate', kind: 'llm', icon: <AutoAwesomeOutlinedIcon />, descKey: 'wf_node_generate_desc', params: ['generator'] },
  { key: 'probe', labelKey: 'wf_node_probe', kind: 'fixed', icon: <FactCheckOutlinedIcon />, descKey: 'wf_node_probe_desc', params: ['checks'] },
  { key: 'fix', labelKey: 'wf_node_fix', kind: 'llm', icon: <BuildOutlinedIcon />, descKey: 'wf_node_fix_desc', params: ['maxFixAttempts', 'fallback'] },
  { key: 'package', labelKey: 'wf_node_package', kind: 'fixed', icon: <Inventory2OutlinedIcon />, descKey: 'wf_node_package_desc' },
];

const LLM_NODE_KEYS = NODES.filter((n) => n.kind === 'llm').map((n) => n.key);
const CHECK_KEYS = ['content', 'placeholder', 'assets', 'siteName'];

const nodeTone = (kind, dark) => {
  if (kind === 'llm') return { bg: dark ? 'rgba(59,130,246,0.16)' : '#EFF6FF', border: dark ? 'rgba(96,165,250,0.55)' : '#93C5FD', text: dark ? '#BFDBFE' : '#1E40AF' };
  if (kind === 'human') return { bg: dark ? 'rgba(148,163,184,0.14)' : '#F8FAFC', border: dark ? 'rgba(148,163,184,0.45)' : '#CBD5E1', text: dark ? '#CBD5E1' : '#475569' };
  return { bg: dark ? 'rgba(16,185,129,0.14)' : '#F0FDF4', border: dark ? 'rgba(52,211,153,0.5)' : '#86EFAC', text: dark ? '#A7F3D0' : '#166534' };
};

export default function WorkflowEditor({ mode, meta, initialConfig, onBack, onSaved }) {
  const t = useT();
  const theme = useTheme();
  const dark = theme.palette.mode === 'dark';
  const [config, setConfig] = useState(() => JSON.parse(JSON.stringify(initialConfig)));
  const [skills, setSkills] = useState([]);
  const [openNode, setOpenNode] = useState(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const [testBusy, setTestBusy] = useState(false);
  const [testResult, setTestResult] = useState(null);

  useEffect(() => {
    api.listSkills().then((d) => setSkills(d.skills || [])).catch(() => {});
  }, []);

  const patch = (p) => setConfig((c) => ({ ...c, ...p }));
  const patchNodePrompt = (k, v) => setConfig((c) => ({ ...c, nodePrompts: { ...c.nodePrompts, [k]: v } }));
  const toggleNodeSkill = (k, id) => setConfig((c) => {
    const cur = Array.isArray(c.nodeSkills?.[k]) ? c.nodeSkills[k] : [];
    const next = cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id];
    return { ...c, nodeSkills: { ...c.nodeSkills, [k]: next } };
  });
  const patchCheck = (k, v) => setConfig((c) => ({ ...c, checks: { ...c.checks, [k]: v } }));

  const save = async () => {
    setBusy(true); setMsg(null);
    try {
      const r = await api.saveMode(mode, { config });
      setConfig(JSON.parse(JSON.stringify(r.config)));
      setMsg({ type: 'success', text: t('wf_saved') });
      if (onSaved) onSaved(r);
    } catch (e) {
      setMsg({ type: 'error', text: e.message });
    } finally {
      setBusy(false);
    }
  };

  const runTest = async () => {
    setTestBusy(true); setTestResult(null);
    try {
      const r = await api.testWorkflow(mode);
      setTestResult({ ok: true, data: r });
    } catch (e) {
      setTestResult({ ok: false, data: { error: e.message } });
    } finally {
      setTestBusy(false);
    }
  };

  const totalW = NODES.length * NODE_W + (NODES.length - 1) * GAP;
  const nodeIcon = (n) => React.cloneElement(n.icon, { fontSize: 'small' });

  const enabledSkills = useMemo(() => skills.filter((s) => s.enabled), [skills]);

  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      {/* 工具条 */}
      <Stack direction="row" alignItems="center" spacing={1.5} sx={{ mb: 2, flexShrink: 0 }}>
        <IconButton size="small" onClick={onBack}><ArrowBackIcon /></IconButton>
        <Typography sx={{ fontWeight: 800, fontSize: 17 }}>
          {(meta?.emoji || '🧩')} {meta?.name || mode}
        </Typography>
        <Chip size="small" variant="outlined" label={t('wf_fixed_pipeline')} />
        <Box sx={{ flex: 1 }} />
        <Button size="small" variant="outlined" startIcon={testBusy ? <CircularProgress size={14} /> : <PlayArrowOutlinedIcon />}
          onClick={runTest} disabled={testBusy}>
          {testBusy ? t('wf_testing') : t('wf_test')}
        </Button>
        <Button size="small" variant="contained" startIcon={<SaveOutlinedIcon />} onClick={save} disabled={busy}>
          {t('save')}
        </Button>
      </Stack>

      {msg && <Alert severity={msg.type} sx={{ mb: 1.5, flexShrink: 0 }} onClose={() => setMsg(null)}>{msg.text}</Alert>}

      {testResult && (
        <Alert severity={testResult.data.ok ? 'success' : 'error'} sx={{ mb: 1.5, flexShrink: 0 }} onClose={() => setTestResult(null)}>
          {testResult.data.ok
            ? t('wf_test_ok', {
              n: testResult.data.files,
              ms: testResult.data.ms,
              model: testResult.data.model || '-',
              extra: [
                testResult.data.promptOverridden ? t('wf_test_prompt_custom') : '',
                (testResult.data.skills || []).length ? t('wf_test_skills', { n: testResult.data.skills.length }) : '',
              ].filter(Boolean).join('，'),
            })
            : t('wf_test_fail', { err: testResult.data.error || '' })}
        </Alert>
      )}

      {/* 节点连线图（固定拓扑，不可增删） */}
      <Paper variant="outlined" sx={{ p: 2.5, mb: 2, overflowX: 'auto', flexShrink: 0 }}>
        <Box sx={{ position: 'relative', width: totalW, height: NODE_H }}>
          <svg width={totalW} height={NODE_H} style={{ position: 'absolute', left: 0, top: 0, pointerEvents: 'none' }}>
            <defs>
              <marker id="wf-arrow" markerWidth="9" markerHeight="9" refX="7" refY="4.5" orient="auto">
                <path d="M0,0 L9,4.5 L0,9 Z" fill="#94A3B8" />
              </marker>
            </defs>
            {NODES.slice(0, -1).map((n, i) => {
              const x1 = i * (NODE_W + GAP) + NODE_W;
              return (
                <line key={n.key} x1={x1} y1={NODE_H / 2} x2={x1 + GAP - 8} y2={NODE_H / 2}
                  stroke="#94A3B8" strokeWidth="1.6" markerEnd="url(#wf-arrow)" />
              );
            })}
          </svg>
          <Stack direction="row" spacing={`${GAP}px`} sx={{ position: 'relative' }}>
            {NODES.map((n) => {
              const tone = nodeTone(n.kind, dark);
              const hasCfg = n.kind === 'llm'
                ? (String(config.nodePrompts?.[n.key] || '').trim() || (config.nodeSkills?.[n.key] || []).length)
                : (n.params || []).length;
              return (
                <Paper key={n.key} elevation={0} onClick={() => setOpenNode(n.key)}
                  sx={{
                    width: NODE_W, height: NODE_H, bgcolor: tone.bg, border: '1.5px solid', borderColor: tone.border,
                    borderRadius: 2, p: 1, cursor: 'pointer', display: 'flex', flexDirection: 'column', justifyContent: 'center',
                    position: 'relative',
                    '&:hover': { boxShadow: 2 },
                  }}>
                  <Stack direction="row" spacing={0.5} alignItems="center" sx={{ color: tone.text }}>
                    {nodeIcon(n)}
                    <Typography sx={{ fontSize: 13, fontWeight: 700, color: tone.text }}>{t(n.labelKey)}</Typography>
                  </Stack>
                  <Typography sx={{ fontSize: 10.5, color: 'text.secondary', lineHeight: 1.25, mt: 0.3 }}>
                    {n.kind === 'llm' ? (t('wf_kind_llm')) : (t('wf_kind_fixed'))}
                  </Typography>
                  {hasCfg && (
                    <Box sx={{ position: 'absolute', top: 6, right: 6, width: 6, height: 6, borderRadius: '50%', bgcolor: 'primary.main' }} />
                  )}
                </Paper>
              );
            })}
          </Stack>
        </Box>
        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1.5 }}>
          {t('wf_graph_hint')}
        </Typography>
      </Paper>

      {/* 当前生效摘要 */}
      <Stack direction="row" spacing={1} sx={{ flexWrap: 'wrap', gap: 1 }}>
        <Chip size="small" label={`${t('wf_generator')}：${config.generator === 'auto' ? t('wf_gen_auto') : t('wf_gen_template')}`} />
        <Chip size="small" label={`${t('wf_max_fix')}：${config.maxFixAttempts}`} />
        <Chip size="small" label={`${t('wf_fallback')}：${config.fallback ? t('on') : t('off')}`} />
        <Chip size="small" label={`${t('wf_prompts_custom')}：${LLM_NODE_KEYS.filter((k) => String(config.nodePrompts?.[k] || '').trim()).length}/4`} />
        <Chip size="small" label={`${t('wf_skills_mounted')}：${LLM_NODE_KEYS.reduce((a, k) => a + ((config.nodeSkills?.[k] || []).length), 0)}`} />
      </Stack>

      {/* 节点配置抽屉 */}
      <Drawer anchor="right" open={!!openNode} onClose={() => setOpenNode(null)} PaperProps={{ sx: { width: 520 } }}>
        {openNode && (() => {
          const n = NODES.find((x) => x.key === openNode);
          const isLlm = n.kind === 'llm';
          const mounted = config.nodeSkills?.[n.key] || [];
          return (
            <Box sx={{ p: 3 }}>
              <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 0.5 }}>
                {nodeIcon(n)}
                <Typography variant="h6" sx={{ fontWeight: 700 }}>{t(n.labelKey)}</Typography>
                <Chip size="small" variant="outlined" label={isLlm ? t('wf_kind_llm') : (n.kind === 'human' ? t('wf_kind_human') : t('wf_kind_fixed'))} />
              </Stack>
              <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>{t(n.descKey)}</Typography>
              <Divider sx={{ mb: 2 }} />

              {isLlm && (
                <Stack spacing={2.5}>
                  <Box>
                    <Typography sx={{ fontWeight: 600, fontSize: 14, mb: 0.5 }}>{t('wf_prompt')}</Typography>
                    <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1 }}>
                      {t('wf_prompt_hint')}
                    </Typography>
                    <TextField
                      multiline minRows={6} maxRows={14} fullWidth size="small"
                      value={config.nodePrompts?.[n.key] || ''}
                      onChange={(e) => patchNodePrompt(n.key, e.target.value)}
                      placeholder={t('wf_prompt_ph')}
                    />
                    {!!String(config.nodePrompts?.[n.key] || '').trim() && (
                      <Button size="small" sx={{ mt: 0.5 }} onClick={() => patchNodePrompt(n.key, '')}>{t('wf_prompt_reset')}</Button>
                    )}
                  </Box>
                  <Box>
                    <Typography sx={{ fontWeight: 600, fontSize: 14, mb: 0.5 }}>{t('wf_skills')}</Typography>
                    <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1 }}>
                      {t('wf_skills_hint')}
                    </Typography>
                    {enabledSkills.length === 0 && (
                      <Typography variant="body2" color="text.secondary">{t('wf_skills_empty')}</Typography>
                    )}
                    {enabledSkills.map((s) => (
                      <FormControlLabel key={s.id} sx={{ display: 'flex', alignItems: 'flex-start', ml: 0, mb: 0.5 }}
                        control={<Checkbox size="small" checked={mounted.includes(s.id)} onChange={() => toggleNodeSkill(n.key, s.id)} />}
                        label={(
                          <Box>
                            <Typography sx={{ fontSize: 13.5 }}>{s.name}</Typography>
                            {s.description && <Typography variant="caption" color="text.secondary">{s.description}</Typography>}
                          </Box>
                        )} />
                    ))}
                  </Box>
                </Stack>
              )}

              {!isLlm && !(n.params || []).length && (
                <Typography variant="body2" color="text.secondary">{t('wf_no_config')}</Typography>
              )}

              {(n.params || []).includes('generator') && (
                <Box sx={{ mb: 2 }}>
                  <Typography sx={{ fontWeight: 600, fontSize: 14, mb: 0.5 }}>{t('wf_generator')}</Typography>
                  <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1 }}>{t('wf_generator_hint')}</Typography>
                  <Select size="small" fullWidth value={config.generator} onChange={(e) => patch({ generator: e.target.value })}>
                    <MenuItem value="auto">{t('wf_gen_auto')}</MenuItem>
                    <MenuItem value="template">{t('wf_gen_template')}</MenuItem>
                  </Select>
                </Box>
              )}

              {(n.params || []).includes('checks') && (
                <Box>
                  <Typography sx={{ fontWeight: 600, fontSize: 14, mb: 0.5 }}>{t('wf_checks')}</Typography>
                  <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 0.5 }}>{t('wf_checks_hint')}</Typography>
                  {CHECK_KEYS.map((k) => (
                    <FormControlLabel key={k} sx={{ display: 'flex', ml: 0 }}
                      control={<Checkbox size="small" checked={!!config.checks?.[k]} onChange={(e) => patchCheck(k, e.target.checked)} />}
                      label={<Typography sx={{ fontSize: 13.5 }}>{t(`wf_check_${k}`)}</Typography>} />
                  ))}
                  <Typography variant="caption" color="text.secondary">{t('wf_check_200_always')}</Typography>
                </Box>
              )}

              {(n.params || []).includes('maxFixAttempts') && (
                <Box sx={{ mb: 2.5 }}>
                  <Typography sx={{ fontWeight: 600, fontSize: 14, mb: 0.5 }}>{t('wf_max_fix')}</Typography>
                  <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 0.5 }}>{t('wf_max_fix_hint')}</Typography>
                  <Stack direction="row" spacing={2} alignItems="center">
                    <Slider size="small" min={1} max={5} step={1} value={config.maxFixAttempts}
                      onChange={(e, v) => patch({ maxFixAttempts: v })} sx={{ maxWidth: 220 }} />
                    <Typography sx={{ fontWeight: 700 }}>{config.maxFixAttempts}</Typography>
                  </Stack>
                </Box>
              )}

              {(n.params || []).includes('fallback') && (
                <Box>
                  <FormControlLabel
                    control={<Switch size="small" checked={config.fallback} onChange={(e) => patch({ fallback: e.target.checked })} />}
                    label={<Typography sx={{ fontSize: 14, fontWeight: 600 }}>{t('wf_fallback')}</Typography>} />
                  <Typography variant="caption" color="text.secondary" sx={{ display: 'block', ml: 0.2 }}>{t('wf_fallback_hint')}</Typography>
                </Box>
              )}

              <Stack direction="row" justifyContent="flex-end" sx={{ mt: 3 }}>
                <Button onClick={() => setOpenNode(null)}>{t('btn_close')}</Button>
              </Stack>
            </Box>
          );
        })()}
      </Drawer>
    </Box>
  );
}
