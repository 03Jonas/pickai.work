/**
 * 批量建工作流弹窗（2026-10-05）
 *
 * 入口：中台「工作流」页工具行「新建工作流」按钮之后的「批量建工作流」按钮。
 * 流程（三步）：
 *   ① 填写：核心目标 / 主要职责或工作内容 / 要求（三项必填，带标题 + 占位提示 + 校验）
 *   ② 生成：AI 判断需要拆成几个工作流，输出每个的「名称 + 简要说明」→ 以确认列表展示
 *   ③ 确认：勾选 / 取消勾选、改名改说明 → 选可见范围（按分组，必选）→ 批量创建
 * 交互状态：生成中 / 生成失败可重试 / 提交中 / 提交失败可重试 / 成功回调刷新列表。
 *
 * 复用：创建走 api.createModesBatch（服务端逐条复用 createMode，与单个「新建工作流」同一套逻辑）；
 *      AI 拆分走 api.draftWorkflowsBatch（服务端无可用模型时返回模拟清单，mocked:true）。
 */
import React, { useEffect, useMemo, useState } from 'react';
import {
  Dialog, DialogTitle, DialogContent, DialogActions, Button, Stack, TextField,
  Typography, Box, Alert, Checkbox, FormControlLabel, Chip, Divider, CircularProgress,
} from '@mui/material';
import AutoAwesomeOutlinedIcon from '@mui/icons-material/AutoAwesomeOutlined';
import RefreshIcon from '@mui/icons-material/Refresh';
import BusyButton from '@shared/components/BusyButton';
import ErrorAlert from '@shared/components/ErrorAlert';
import { api } from '../api';
import { useT } from '../i18n';

// 「未分组」系统组 id（与 UsersPage / WorkflowEditor 同口径）
const GROUP_NONE = 'ug_uncategorized';

/** 期望数量上限（与 server/admin-api.cjs 的 BATCH_WF_MAX 保持一致） */
const BATCH_WF_MAX = 8;

const EMPTY_FORM = { goal: '', duty: '', requirement: '', count: '' };

export default function BatchWorkflowDialog({ open, onClose, onDone }) {
  const t = useT();

  // 阶段：input（填表）→ generating（AI 生成中）→ confirm（确认清单）→ creating（批量创建中）
  const [stage, setStage] = useState('input');
  const [form, setForm] = useState(EMPTY_FORM);
  const [formTouched, setFormTouched] = useState(false);
  const [genError, setGenError] = useState('');
  const [createError, setCreateError] = useState('');
  const [mocked, setMocked] = useState(false);
  const [reason, setReason] = useState('');
  const [genFailed, setGenFailed] = useState([]); // 单条「配置生成」失败明细
  const [autoSkills, setAutoSkills] = useState(true); // 自动创建并挂载所需 Skill（与单个新建一致）
  // 每条含 AI 生成的完整配置：input / outputs / nodePrompts / disabledNodes / suggestedSkills
  const [items, setItems] = useState([]);

  // 可见范围（按分组，必选）
  const [groups, setGroups] = useState([]);
  const [groupIds, setGroupIds] = useState([]);

  // 每次打开重置全部状态（避免上次残留）
  useEffect(() => {
    if (!open) return;
    setStage('input');
    setForm(EMPTY_FORM);
    setFormTouched(false);
    setGenError('');
    setCreateError('');
    setMocked(false);
    setReason('');
    setGenFailed([]);
    setAutoSkills(true);
    setItems([]);
    setGroupIds([]);
  }, [open]);

  // 分组数据源（可见范围勾选）
  useEffect(() => {
    if (!open) return;
    api.listUserGroups().then((d) => setGroups(d.groups || [])).catch(() => {});
  }, [open]);

  // 平铺分组行 → 按层级排序（父在前、子缩进；与 WorkflowEditor 同构）
  const sortedGroups = useMemo(() => {
    const childrenOf = (pid) => groups
      .filter((g) => (g.parent_id || null) === pid)
      .sort((a, b) => (a.sort - b.sort) || String(a.created_at).localeCompare(String(b.created_at)));
    const out = [];
    const walk = (pid, depth) => {
      for (const g of childrenOf(pid)) { out.push({ ...g, depth }); walk(g.id, depth + 1); }
    };
    walk(null, 0);
    return out;
  }, [groups]);

  const missingForm = !form.goal.trim() || !form.duty.trim() || !form.requirement.trim();
  // 期望数量（可选）：留空 = 交给 AI 判断；填了必须是 1~BATCH_WF_MAX 的整数
  const countRaw = String(form.count ?? '').trim();
  const countValid = countRaw === ''
    || (/^\d+$/.test(countRaw) && Number(countRaw) >= 1 && Number(countRaw) <= BATCH_WF_MAX);
  const selected = items.filter((x) => x.checked);
  const noGroup = groupIds.length === 0;

  /** ① 生成清单：三项 → AI 拆分 → 确认列表 */
  const doGenerate = async () => {
    setFormTouched(true);
    setGenError('');
    if (missingForm || !countValid) return;
    setStage('generating');
    try {
      const r = await api.draftWorkflowsBatch({
        goal: form.goal.trim(),
        duty: form.duty.trim(),
        requirement: form.requirement.trim(),
        count: countRaw === '' ? '' : Number(countRaw), // 空 = 由 AI 判断该拆几个
        withSkills: autoSkills,
      });
      // 保留 AI 给的完整配置（提示词 / 产出物 / 建议 Skill…），创建时原样提交
      const list = (r.workflows || []).map((w, i) => ({
        id: `bwf-${Date.now()}-${i}`,
        checked: true,
        name: w.name || '',
        desc: w.desc || '',
        flow: w.flow || 'full',
        input: w.input,
        outputs: w.outputs,
        nodePrompts: w.nodePrompts,
        disabledNodes: w.disabledNodes,
        suggestedSkills: w.suggestedSkills || [],
      }));
      if (!list.length) throw new Error(t('wf_batch_empty'));
      setItems(list);
      setMocked(!!r.mocked);
      setReason(r.reason || '');
      setGenFailed(r.genFailed || []);
      setStage('confirm');
    } catch (e) {
      setGenError(e.message);
      setStage('input'); // 回到表单，按钮变为「重试」
    }
  };

  const patchItem = (id, p) => setItems((list) => list.map((x) => (x.id === id ? { ...x, ...p } : x)));
  const toggleItem = (id) => setItems((list) => list.map((x) => (x.id === id ? { ...x, checked: !x.checked } : x)));
  const allChecked = items.length > 0 && items.every((x) => x.checked);
  const toggleAll = () => {
    const next = !allChecked;
    setItems((list) => list.map((x) => ({ ...x, checked: next })));
  };
  const toggleGroup = (id) => setGroupIds((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));

  /** ③ 批量创建：勾选项 + 可见范围（按分组必选） */
  const doCreate = async () => {
    setCreateError('');
    if (!selected.length) { setCreateError(t('wf_batch_need_select')); return; }
    if (selected.some((x) => !x.name.trim())) { setCreateError(t('wf_batch_need_name')); return; }
    if (noGroup) { setCreateError(t('wf_batch_need_group')); return; } // 双保险（按钮此时已禁用）

    setStage('creating');
    try {
      const r = await api.createModesBatch({
        // 原样带上 AI 生成的完整配置：节点提示词 / 输入方式 / 产出物 / 形态开关
        // suggestedSkills 受「自动创建 Skill」开关控制（关掉则不建、不挂）
        items: selected.map((x) => ({
          name: x.name.trim(),
          desc: x.desc.trim(),
          flow: x.flow,
          input: x.input,
          outputs: x.outputs,
          nodePrompts: x.nodePrompts,
          disabledNodes: x.disabledNodes,
          suggestedSkills: autoSkills ? (x.suggestedSkills || []) : [],
        })),
        audience: { scope: 'group', groupIds },
      });
      // 交给列表页：刷新 + 结果反馈（成功 / 部分失败 / 全失败）
      if (onDone) onDone(r);
      onClose();
    } catch (e) {
      setCreateError(e.message);
      setStage('confirm'); // 回到确认列表，按钮变为「重试创建」
    }
  };

  const view = (stage === 'confirm' || stage === 'creating') ? 'list' : 'form';
  const busy = stage === 'generating' || stage === 'creating';

  return (
    <Dialog open={open} onClose={() => !busy && onClose()} maxWidth="md" fullWidth>
      <DialogTitle sx={{ fontWeight: 700 }}>{t('wf_batch_title')}</DialogTitle>
      <DialogContent>
        {/* ⚠️ DialogTitle 紧邻 DialogContent 会把 paddingTop 归零 → 首元素自带 mt: 1 */}
        {view === 'form' ? (
          <Stack spacing={2} sx={{ mt: 1 }}>
            <Typography variant="body2" color="text.secondary">{t('wf_batch_intro')}</Typography>
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: -1 }}>
              {t('wf_batch_gen_time_hint')}
            </Typography>
            {/* 用 MUI 原生 multiline：随内容自动增高，到 maxRows 后**自动出现纵向滚动条**（长文本可上下滑动） */}
            <TextField
              label={t('wf_batch_goal')} size="small" multiline minRows={3} maxRows={8} fullWidth required
              value={form.goal} placeholder={t('wf_batch_goal_ph')}
              disabled={stage === 'generating'}
              error={formTouched && !form.goal.trim()}
              onChange={(e) => setForm((s) => ({ ...s, goal: e.target.value }))} />
            <TextField
              label={t('wf_batch_duty')} size="small" multiline minRows={4} maxRows={14} fullWidth required
              value={form.duty} placeholder={t('wf_batch_duty_ph')}
              disabled={stage === 'generating'}
              error={formTouched && !form.duty.trim()}
              onChange={(e) => setForm((s) => ({ ...s, duty: e.target.value }))} />
            <TextField
              label={t('wf_batch_requirement')} size="small" multiline minRows={3} maxRows={10} fullWidth required
              value={form.requirement} placeholder={t('wf_batch_requirement_ph')}
              disabled={stage === 'generating'}
              error={formTouched && !form.requirement.trim()}
              onChange={(e) => setForm((s) => ({ ...s, requirement: e.target.value }))} />
            {/* 期望数量（可选）：AI 会把它当参考，但仍以业务场景边界为准（不会为凑数硬拆） */}
            <TextField
              label={t('wf_batch_count')} size="small" type="number" fullWidth
              value={form.count} placeholder={t('wf_batch_count_ph')}
              disabled={stage === 'generating'}
              error={formTouched && !countValid}
              helperText={formTouched && !countValid
                ? t('wf_batch_count_invalid', { max: BATCH_WF_MAX })
                : t('wf_batch_count_hint', { max: BATCH_WF_MAX })}
              onChange={(e) => setForm((s) => ({ ...s, count: e.target.value }))} />
            {formTouched && missingForm && (
              <Typography variant="caption" color="error">{t('wf_batch_required')}</Typography>
            )}
            {/* 生成阶段会为每条工作流补齐节点提示词；勾选则同时产出所需 Skill（同名复用） */}
            <FormControlLabel sx={{ ml: 0, mt: -1 }}
              control={<Checkbox size="small" checked={autoSkills} disabled={stage === 'generating'}
                onChange={(e) => setAutoSkills(e.target.checked)} />}
              label={<Typography sx={{ fontSize: 13.5 }}>{t('wf_batch_autoskills')}</Typography>} />
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: -1.5 }}>
              {t('wf_batch_autoskills_hint')}
            </Typography>
            <ErrorAlert error={genError} />
          </Stack>
        ) : (
          <Stack spacing={2} sx={{ mt: 1 }}>
            {mocked && <Alert severity="warning" sx={{ py: 0.5 }}>{t('wf_batch_mock')}</Alert>}
            {!mocked && reason && (
              <Alert severity="info" sx={{ py: 0.5 }}>{t('wf_batch_reason', { reason })}</Alert>
            )}
            {!mocked && genFailed.length > 0 && (
              <Alert severity="warning" sx={{ py: 0.5 }}>
                {t('wf_batch_gen_failed', { names: genFailed.map((x) => `${x.name}（${x.error}）`).join('、') })}
              </Alert>
            )}

            {/* 确认清单：勾选 / 改名 / 改说明 */}
            <Stack direction="row" alignItems="center" justifyContent="space-between">
              <Typography sx={{ fontSize: 13, fontWeight: 700 }}>{t('wf_batch_list_title')}</Typography>
              <FormControlLabel
                sx={{ mr: 0 }}
                control={<Checkbox size="small" checked={allChecked} indeterminate={!allChecked && selected.length > 0} onChange={toggleAll} />}
                label={<Typography sx={{ fontSize: 13 }}>{t('wf_batch_select_all')}</Typography>} />
            </Stack>

            <Box sx={{ border: '1px solid', borderColor: 'divider', borderRadius: '14px', maxHeight: 320, overflowY: 'auto' }}>
              {items.map((it, idx) => (
                <Box key={it.id} sx={{ p: 1.25, borderTop: idx ? '1px solid' : 'none', borderColor: 'divider', opacity: it.checked ? 1 : 0.55 }}>
                  <Stack direction="row" spacing={1} alignItems="flex-start">
                    <Checkbox size="small" sx={{ mt: 0.25, p: 0.5 }} checked={it.checked} onChange={() => toggleItem(it.id)} />
                    <Stack spacing={1} sx={{ flex: 1, minWidth: 0 }}>
                      <TextField
                        size="small" fullWidth label={t('wf_batch_name')} value={it.name}
                        disabled={stage === 'creating'}
                        onChange={(e) => patchItem(it.id, { name: e.target.value })} />
                      <TextField
                        size="small" fullWidth multiline minRows={1} maxRows={6} label={t('wf_batch_desc')} value={it.desc}
                        disabled={stage === 'creating'}
                        onChange={(e) => patchItem(it.id, { desc: e.target.value })} />
                      <Stack direction="row" spacing={1} alignItems="center" flexWrap="wrap" useFlexGap>
                        <Typography variant="caption" color="text.secondary">{t('wf_batch_flow')}</Typography>
                        <Chip size="small" variant="outlined" label={t(`wf_flow_${it.flow}`)} />
                        {/* 让管理员一眼看到「不是空壳」：已生成几个节点提示词、建议几个 Skill */}
                        {(() => {
                          const np = it.nodePrompts || {};
                          const n = Object.keys(np).filter((k) => String(np[k] || '').trim()).length;
                          const sk = (it.suggestedSkills || []).length;
                          return (
                            <>
                              <Typography variant="caption" color={n ? 'success.main' : 'warning.main'}>
                                {t('wf_batch_prompts_n', { n })}
                              </Typography>
                              {!!sk && (
                                <Typography variant="caption" color="text.secondary">
                                  {t('wf_batch_skills_n', { n: sk })}
                                </Typography>
                              )}
                            </>
                          );
                        })()}
                      </Stack>
                    </Stack>
                  </Stack>
                </Box>
              ))}
            </Box>

            <Divider />

            {/* 可见范围：按分组，必选 */}
            <Box>
              <Typography sx={{ fontSize: 13, fontWeight: 700, mb: 0.5 }}>
                {t('wf_batch_audience')}
              </Typography>
              <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mb: 1, lineHeight: 1.5 }}>
                {t('wf_batch_audience_hint')}
              </Typography>
              <Box sx={{
                border: '1px solid', borderColor: noGroup ? 'error.main' : 'divider',
                borderRadius: '14px', p: 1, maxHeight: 200, overflowY: 'auto',
              }}>
                {sortedGroups.length === 0 && (
                  <Typography variant="caption" color="text.secondary">{t('ugroup_none')}</Typography>
                )}
                {sortedGroups.map((g) => (
                  <FormControlLabel
                    key={g.id}
                    sx={{ display: 'flex', ml: (g.depth || 0) * 3, py: 0 }}
                    control={(
                      <Checkbox size="small" sx={{ py: 0.25 }} disabled={stage === 'creating'}
                        checked={groupIds.includes(g.id)}
                        onChange={() => toggleGroup(g.id)} />
                    )}
                    label={(
                      <Typography sx={{ fontSize: 13 }}>
                        {g.id === GROUP_NONE ? t('ugroup_none') : g.name}
                        <Typography component="span" sx={{ fontSize: 11, color: 'text.secondary', ml: 1 }}>
                          {t('ugroup_count', { n: g.count || 0 })}
                        </Typography>
                      </Typography>
                    )}
                  />
                ))}
              </Box>
              {noGroup && (
                <Typography variant="caption" color="error" sx={{ display: 'block', mt: 0.5 }}>
                  {t('wf_batch_need_group')}
                </Typography>
              )}
            </Box>

            <ErrorAlert error={createError} />
          </Stack>
        )}
      </DialogContent>
      <DialogActions sx={{ px: 3, pb: 2 }}>
        {view === 'form' ? (
          <>
            <Button onClick={onClose} disabled={busy}>{t('btn_cancel')}</Button>
            <Button
              variant="contained" onClick={doGenerate}
              disabled={missingForm || stage === 'generating'}
              startIcon={stage === 'generating'
                ? <CircularProgress size={14} />
                : (genError ? <RefreshIcon /> : <AutoAwesomeOutlinedIcon />)}>
              {stage === 'generating'
                ? t('wf_batch_generating')
                : (genError ? t('wf_batch_retry') : t('wf_batch_generate'))}
            </Button>
          </>
        ) : (
          <>
            <Button onClick={() => { setCreateError(''); setStage('input'); }} disabled={busy}>
              {t('wf_batch_back')}
            </Button>
            <Button
              variant="contained" onClick={doCreate}
              disabled={!selected.length || noGroup || stage === 'creating'}
              startIcon={stage === 'creating'
                ? <CircularProgress size={14} />
                : (createError ? <RefreshIcon /> : undefined)}>
              {stage === 'creating'
                ? t('wf_batch_creating')
                : t('wf_batch_create', { n: selected.length })}
            </Button>
          </>
        )}
      </DialogActions>
    </Dialog>
  );
}
