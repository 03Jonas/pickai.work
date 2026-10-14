/**
 * Skill 挂载选择器（工作流编辑器「挂载 Skill」组专用）
 *
 * 为什么不用一长排 Checkbox：
 *   Skill 仓库可能有几十个，平铺（每项名称 + 描述两行）会变成超长列表，
 *   而且「已挂载的」淹没在未选里 —— 挂了几项、分别是什么，反而看不出来。
 *   单节点还有硬上限（后端 build-orchestrator 的 nodeSkills[k].slice(0, 10)），
 *   平铺 UI 选到第 11 个会被静默截断，用户以为挂上了其实没挂。
 *
 * 交互分层：
 *   ① 搜索框（名称 / 描述 / id 命中即可）
 *   ② 已挂载区 —— 可删 Chip，含「已停用」「已失效」标记，永远可见
 *   ③ 可选区 —— 紧凑单行 + 描述进 tooltip，默认折叠 6 条，搜索时全展开
 *   ④ 达到上限 max 后禁选未挂载项并提示，与后端截断行为对齐
 *
 * 受控组件：value(selected) 为准，onChange 回传**全量新数组**。
 * props: { all, selected, onChange, max }
 */
import React, { useMemo, useState } from 'react';
import {
  Box, Stack, Typography, Chip, Checkbox, TextField, InputAdornment,
  Button, Tooltip, FormControlLabel, Alert,
} from '@mui/material';
import SearchIcon from '@mui/icons-material/Search';
import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined';
import ExpandMoreIcon from '@mui/icons-material/ExpandMore';
import ExpandLessIcon from '@mui/icons-material/ExpandLess';
import { useT } from '../i18n';

const COLLAPSED_COUNT = 6;

export default function SkillPicker({ all = [], selected = [], onChange, max = 10, textPrefix = 'wf_sk' }) {
  const t = useT();
  const [q, setQ] = useState('');
  const [expanded, setExpanded] = useState(false);

  const byId = useMemo(() => new Map(all.map((s) => [s.id, s])), [all]);
  const selectedSet = useMemo(() => new Set(selected), [selected]);
  const full = selected.length >= max;
  const kw = q.trim().toLowerCase();

  // 已挂载：按挂载顺序（= 后端拼接进模型上下文的顺序），带上停用/失效标记
  const mounted = useMemo(() => selected.map((id) => {
    const s = byId.get(id) || null;
    return { id, skill: s, missing: !s, disabled: !!s && !s.enabled };
  }), [selected, byId]);

  // 命中搜索：名称 / 描述 / id
  const hit = (s) => !kw
    || String(s.name || '').toLowerCase().includes(kw)
    || String(s.description || '').toLowerCase().includes(kw)
    || String(s.id || '').toLowerCase().includes(kw);

  const mountedShown = useMemo(
    () => mounted.filter((m) => !kw || hit(m.skill || { id: m.id, name: m.id })),
    [mounted, kw],
  );
  const available = useMemo(
    () => all.filter((s) => s.enabled && !selectedSet.has(s.id) && hit(s)),
    [all, selectedSet, kw],
  );
  const shown = (expanded || kw) ? available : available.slice(0, COLLAPSED_COUNT);
  const restCount = available.length - shown.length;

  const add = (id) => { if (full || selectedSet.has(id)) return; onChange([...selected, id]); };
  const remove = (id) => onChange(selected.filter((x) => x !== id));

  if (!all.length) {
    return <Typography variant="body2" color="text.secondary">{t(`${textPrefix}_empty`)}</Typography>;
  }

  return (
    <Box data-jai-skill-picker>
      {/* 搜索 + 计数 */}
      <TextField
        size="small" fullWidth value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder={t(`${textPrefix}_search_ph`)}
        inputProps={{ 'data-jai-skill-search': '' }}
        InputProps={{
          startAdornment: (
            <InputAdornment position="start">
              <SearchIcon fontSize="small" />
            </InputAdornment>
          ),
        }}
      />
      <Typography variant="caption" sx={{ display: 'block', mt: 0.75, color: full ? 'warning.main' : 'text.secondary', fontWeight: full ? 700 : 400 }}>
        {t(`${textPrefix}_count`, { n: selected.length, max })}
      </Typography>
      {full && (
        <Alert severity="warning" sx={{ py: 0.25, mt: 0.75, '& .MuiAlert-message': { fontSize: 12.5, lineHeight: 1.5 } }}>
          {t(`${textPrefix}_full`, { max })}
        </Alert>
      )}

      {/* 已挂载：Chip 形式，永远置顶可见 */}
      <Typography sx={{ fontSize: 12, fontWeight: 700, color: 'text.secondary', display: 'block', mt: 1.5, mb: 0.75 }}>
        {t(`${textPrefix}_mounted`, { n: mounted.length })}
      </Typography>
      {mounted.length === 0 ? (
        <Typography variant="caption" color="text.disabled" sx={{ display: 'block' }}>
          {t(`${textPrefix}_mounted_empty`)}
        </Typography>
      ) : mountedShown.length === 0 ? (
        <Typography variant="caption" color="text.disabled" sx={{ display: 'block' }}>
          {t(`${textPrefix}_no_match`)}
        </Typography>
      ) : (
        <Stack direction="row" useFlexGap flexWrap="wrap" spacing={0.75} data-jai-skill-mounted>
          {mountedShown.map((m) => {
            const label = m.missing
              ? `${m.id}（${t(`${textPrefix}_gone`)}）`
              : `${m.skill.name || m.id}${m.disabled ? `（${t(`${textPrefix}_off`)}）` : ''}`;
            const tip = m.missing ? t(`${textPrefix}_gone_tip`)
              : (m.disabled ? t(`${textPrefix}_off_tip`) : (m.skill.description || m.skill.name || ' '));
            return (
              <Tooltip key={m.id} title={tip} placement="top">
                <Chip
                  size="small"
                  data-jai-skill-chip={m.id}
                  label={label}
                  color={m.missing ? 'error' : (m.disabled ? 'warning' : 'primary')}
                  variant={m.missing || m.disabled ? 'outlined' : 'filled'}
                  onDelete={() => remove(m.id)}
                  sx={{
                    maxWidth: '100%',
                    '& .MuiChip-label': { overflow: 'hidden', textOverflow: 'ellipsis' },
                  }}
                />
              </Tooltip>
            );
          })}
        </Stack>
      )}

      {/* 可选：紧凑单行，描述收进 tooltip */}
      <Typography sx={{ fontSize: 12, fontWeight: 700, color: 'text.secondary', display: 'block', mt: 1.5, mb: 0.5 }}>
        {t(`${textPrefix}_available`, { n: available.length })}
      </Typography>
      {available.length === 0 ? (
        <Typography variant="caption" color="text.disabled" sx={{ display: 'block' }}>
          {kw ? t(`${textPrefix}_no_match`) : t(`${textPrefix}_all_mounted`)}
        </Typography>
      ) : (
        <>
          {shown.map((s) => (
            <FormControlLabel
              key={s.id}
              data-jai-skill-option={s.id}
              disabled={full}
              sx={{
                display: 'flex', ml: 0, mr: 0, mt: -0.5, py: 0.25,
                '& .MuiFormControlLabel-label': { flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: 0.5 },
              }}
              control={<Checkbox size="small" checked={false} onChange={() => add(s.id)} />}
              label={(
                <>
                  <Typography noWrap sx={{ fontSize: 13.5, flex: 1, minWidth: 0 }}>{s.name || s.id}</Typography>
                  {!!s.builtin && (
                    <Typography component="span" sx={{ fontSize: 10.5, color: 'text.disabled', flexShrink: 0 }}>
                      {t('sk_builtin')}
                    </Typography>
                  )}
                  {!!s.description && (
                    <Tooltip title={s.description} placement="top">
                      <InfoOutlinedIcon sx={{ fontSize: 14, color: 'text.disabled', flexShrink: 0 }} />
                    </Tooltip>
                  )}
                </>
              )}
            />
          ))}
          {restCount > 0 && (
            <Button size="small" sx={{ mt: 0.5 }} startIcon={<ExpandMoreIcon fontSize="small" />}
              onClick={() => setExpanded(true)}>
              {t(`${textPrefix}_more`, { n: restCount })}
            </Button>
          )}
          {expanded && !kw && available.length > COLLAPSED_COUNT && (
            <Button size="small" sx={{ mt: 0.5 }} startIcon={<ExpandLessIcon fontSize="small" />}
              onClick={() => setExpanded(false)}>
              {t(`${textPrefix}_less`)}
            </Button>
          )}
        </>
      )}
    </Box>
  );
}
