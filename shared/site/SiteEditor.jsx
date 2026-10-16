/**
 * pickai.work · 公共层 · 官网可视化编辑器（`SiteEditor`）
 *
 * 三栏：**左**页面级配置 + 区块列表 / **中**实时预览 / **右**属性面板。
 *
 * 纪律：
 *  · **纯受控**：config 由调用方（终端 SitePage）持有与保存，本组件只 `onChange` 回传新 config。
 *  · **零拖拽库**：区块排序用「上移 / 下移」按钮（与项目零依赖取向一致）。
 *  · **schema 驱动**：右侧表单由 `BLOCKS[type].fields` / `PAGE_SECTIONS` 自动生成 —— 加字段不加代码。
 *  · 预览**不用 iframe**：`SiteRenderer` 的样式全部 scoped 在 `.jai-site` 下，直接渲染即零污染，
 *    且切换「桌面 / 平板 / 手机」只是改外层容器宽度（配 CSS container query，与线上同构）。
 *
 * props:
 *   config           页面配置（site-schema 的 config）
 *   onChange(next)   配置变更回调
 *   brand            { logo, copyright, icp } 品牌注入（预览用）
 *   primary          主色（默认 #33CCCC = 终端品牌色）
 *   uploadImage      (dataUrl) => Promise<{ url }>
 */
import React, { useMemo, useState } from 'react';
import {
  Box, Stack, Typography, IconButton, Tooltip, Button, Menu, MenuItem,
  Divider, ToggleButtonGroup, ToggleButton, ListItemButton, Chip, Collapse,
} from '@mui/material';
import AddIcon from '@mui/icons-material/Add';
import ArrowUpwardIcon from '@mui/icons-material/ArrowUpward';
import ArrowDownwardIcon from '@mui/icons-material/ArrowDownward';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import VisibilityOutlinedIcon from '@mui/icons-material/VisibilityOutlined';
import VisibilityOffOutlinedIcon from '@mui/icons-material/VisibilityOffOutlined';
import DesktopWindowsOutlinedIcon from '@mui/icons-material/DesktopWindowsOutlined';
import TabletMacOutlinedIcon from '@mui/icons-material/TabletMacOutlined';
import PhoneIphoneOutlinedIcon from '@mui/icons-material/PhoneIphoneOutlined';
import TuneOutlinedIcon from '@mui/icons-material/TuneOutlined';
import { BLOCKS, BLOCK_ORDER, PAGE_SECTIONS, blockOf } from './site-schema';
import FieldRenderer from './FieldRenderer';
import SiteRenderer from './SiteRenderer';
import { useT } from '../i18n';

/** `site_` 开头才翻译 */
const L = (t, s) => (typeof s === 'string' && s.startsWith('site_') ? t(s) : s);

/** 区块在左栏的显示名：优先取区块自身的标题文案，否则用类型名 */
function blockTitle(b, t) {
  const p = b.props || {};
  const raw = String(p.title || p.text || p.question || p.subtitle || p.value || '')
    .replace(/<[^>]+>/g, '').trim();
  if (raw) return raw.length > 18 ? `${raw.slice(0, 18)}…` : raw;
  return L(t, (BLOCKS[b.type] || {}).label || b.type);
}

const WIDTHS = { desktop: '100%', tablet: 780, mobile: 390 };

export default function SiteEditor({ config, onChange, brand = {}, primary = '#33CCCC', uploadImage, pages = [] }) {
  const t = useT();
  const [sel, setSel] = useState(() => ({ kind: 'page', key: 'theme' }));
  const [addEl, setAddEl] = useState(null);
  const [width, setWidth] = useState('desktop');

  const blocks = config?.blocks || [];
  const anchorBlocks = useMemo(
    () => blocks.map((b) => ({ id: b.id, title: blockTitle(b, t) })),
    [blocks, t],
  );

  // ---- 变更原语 ----
  const setBlocks = (next) => onChange({ ...config, blocks: next });
  const patchBlock = (id, patch) => setBlocks(blocks.map((b) => (b.id === id ? { ...b, ...patch } : b)));
  const patchProps = (id, key, val) => {
    const b = blocks.find((x) => x.id === id);
    if (!b) return;
    patchBlock(id, { props: { ...b.props, [key]: val } });
  };
  const patchPage = (secKey, fieldKey, val) => onChange({ ...config, [secKey]: { ...config[secKey], [fieldKey]: val } });

  const addBlock = (type) => {
    const b = blockOf(type);
    if (!b) return;
    setBlocks([...blocks, b]);
    setSel({ kind: 'block', id: b.id });
    setAddEl(null);
  };
  const move = (i, d) => {
    const j = i + d;
    if (j < 0 || j >= blocks.length) return;
    const next = blocks.slice();
    [next[i], next[j]] = [next[j], next[i]];
    setBlocks(next);
  };
  const remove = (id) => {
    setBlocks(blocks.filter((b) => b.id !== id));
    if (sel.kind === 'block' && sel.id === id) setSel({ kind: 'page', key: 'theme' });
  };

  // ---- 右侧面板内容 ----
  let panel = null;
  if (sel.kind === 'page') {
    const sec = PAGE_SECTIONS.find((s) => s.key === sel.key) || PAGE_SECTIONS[0];
    panel = (
      <Stack spacing={2}>
        <Typography sx={{ fontSize: 13, fontWeight: 700 }}>{L(t, sec.label)}</Typography>
        {sec.key === 'theme' && (
          <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>
            {t('site_theme_locked')}
          </Typography>
        )}
        {sec.fields.map((f) => (
          <FieldRenderer
            key={f.key} field={f} blocks={anchorBlocks} uploadImage={uploadImage} pages={pages}
            value={config?.[sec.key]?.[f.key]}
            onChange={(v) => patchPage(sec.key, f.key, v)}
          />
        ))}
      </Stack>
    );
  } else {
    const b = blocks.find((x) => x.id === sel.id);
    if (!b) panel = <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>{t('site_pick_block')}</Typography>;
    else {
      const def = BLOCKS[b.type];
      panel = (
        <Stack spacing={2}>
          <Stack direction="row" alignItems="center" spacing={1}>
            <Typography sx={{ fontSize: 13, fontWeight: 700, flex: 1 }}>{L(t, def.label)}</Typography>
            <Chip size="small" label={b.type} sx={{ fontSize: 11 }} />
          </Stack>
          <Divider />
          {def.fields.map((f) => (
            <FieldRenderer
              key={f.key} field={f} blocks={anchorBlocks} uploadImage={uploadImage} pages={pages}
              value={b.props[f.key]}
              onChange={(v) => patchProps(b.id, f.key, v)}
            />
          ))}
        </Stack>
      );
    }
  }

  return (
    <Box sx={{ display: 'flex', gap: 1.5, height: '100%', minHeight: 0 }}>
      {/* ---------------- 左栏 ---------------- */}
      <Box sx={{ width: 240, flexShrink: 0, overflowY: 'auto', pr: 0.5 }}>
        <Typography sx={{ fontSize: 12, fontWeight: 700, color: 'text.secondary', px: 1, mb: 0.5, display: 'flex', alignItems: 'center', gap: 0.5 }}>
          <TuneOutlinedIcon sx={{ fontSize: 14 }} />{t('site_page_settings')}
        </Typography>
        {PAGE_SECTIONS.map((s) => (
          <ListItemButton
            key={s.key} dense selected={sel.kind === 'page' && sel.key === s.key}
            onClick={() => setSel({ kind: 'page', key: s.key })}
            sx={{ borderRadius: 1.5, mb: 0.25 }}
          >
            <Typography sx={{ fontSize: 13 }}>{L(t, s.label)}</Typography>
          </ListItemButton>
        ))}

        <Divider sx={{ my: 1.25 }} />

        <Typography sx={{ fontSize: 12, fontWeight: 700, color: 'text.secondary', px: 1, mb: 0.5 }}>
          {t('site_blocks')}
        </Typography>
        <Collapse in>
          {blocks.map((b, i) => (
            <Box
              key={b.id}
              sx={{
                display: 'flex', alignItems: 'center', gap: 0.25, px: 1, py: 0.5, borderRadius: 1.5, mb: 0.25,
                bgcolor: sel.kind === 'block' && sel.id === b.id ? 'action.selected' : 'transparent',
                '&:hover': { bgcolor: 'action.hover' },
                cursor: 'pointer',
              }}
              onClick={() => setSel({ kind: 'block', id: b.id })}
            >
              <Typography sx={{ fontSize: 13, flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', opacity: b.enabled ? 1 : 0.45 }}>
                {blockTitle(b, t)}
              </Typography>
              <Tooltip title={b.enabled ? t('site_hide') : t('site_show')}>
                <IconButton size="small" onClick={(e) => { e.stopPropagation(); patchBlock(b.id, { enabled: !b.enabled }); }}>
                  {b.enabled ? <VisibilityOutlinedIcon sx={{ fontSize: 15 }} /> : <VisibilityOffOutlinedIcon sx={{ fontSize: 15 }} />}
                </IconButton>
              </Tooltip>
              <Tooltip title={t('site_move_up')}>
                <span><IconButton size="small" disabled={i === 0} onClick={(e) => { e.stopPropagation(); move(i, -1); }}>
                  <ArrowUpwardIcon sx={{ fontSize: 15 }} />
                </IconButton></span>
              </Tooltip>
              <Tooltip title={t('site_move_down')}>
                <span><IconButton size="small" disabled={i === blocks.length - 1} onClick={(e) => { e.stopPropagation(); move(i, 1); }}>
                  <ArrowDownwardIcon sx={{ fontSize: 15 }} />
                </IconButton></span>
              </Tooltip>
              <Tooltip title={t('btn_delete')}>
                <IconButton size="small" onClick={(e) => { e.stopPropagation(); remove(b.id); }}>
                  <DeleteOutlineIcon sx={{ fontSize: 15 }} />
                </IconButton>
              </Tooltip>
            </Box>
          ))}
        </Collapse>

        <Button
          size="small" startIcon={<AddIcon />} fullWidth
          onClick={(e) => setAddEl(e.currentTarget)}
          sx={{ mt: 0.75 }}
        >
          {t('site_add_block')}
        </Button>
        <Menu anchorEl={addEl} open={!!addEl} onClose={() => setAddEl(null)}>
          {BLOCK_ORDER.map((type) => (
            <MenuItem key={type} dense onClick={() => addBlock(type)}>
              <Typography sx={{ fontSize: 13 }}>{L(t, BLOCKS[type].label)}</Typography>
            </MenuItem>
          ))}
        </Menu>
      </Box>

      {/* ---------------- 中栏：预览 ---------------- */}
      <Box sx={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 1 }}>
        <Stack direction="row" justifyContent="center">
          <ToggleButtonGroup
            size="small" exclusive value={width}
            onChange={(_, v) => v && setWidth(v)}
          >
            <ToggleButton value="desktop" sx={{ px: 1.5 }}><Tooltip title={t('site_w_desktop')}><DesktopWindowsOutlinedIcon sx={{ fontSize: 16 }} /></Tooltip></ToggleButton>
            <ToggleButton value="tablet" sx={{ px: 1.5 }}><Tooltip title={t('site_w_tablet')}><TabletMacOutlinedIcon sx={{ fontSize: 16 }} /></Tooltip></ToggleButton>
            <ToggleButton value="mobile" sx={{ px: 1.5 }}><Tooltip title={t('site_w_mobile')}><PhoneIphoneOutlinedIcon sx={{ fontSize: 16 }} /></Tooltip></ToggleButton>
          </ToggleButtonGroup>
        </Stack>
        <Box
          sx={{
            flex: 1, minHeight: 0, overflow: 'auto', bgcolor: 'action.hover',
            borderRadius: 2, p: 1.5,
          }}
        >
          <Box
            sx={{
              maxWidth: WIDTHS[width], mx: 'auto', bgcolor: '#fff',
              borderRadius: 1.5, overflow: 'hidden', boxShadow: '0 2px 12px rgba(15,23,42,0.08)',
              transition: 'max-width .2s ease',
            }}
          >
            <SiteRenderer
              config={config} mode="preview" brand={brand} primary={primary}
              onSelectBlock={(id) => setSel({ kind: 'block', id })}
            />
          </Box>
        </Box>
      </Box>

      {/* ---------------- 右栏：属性 ---------------- */}
      <Box sx={{ width: 320, flexShrink: 0, overflowY: 'auto', pl: 0.5 }}>
        {panel}
      </Box>
    </Box>
  );
}
