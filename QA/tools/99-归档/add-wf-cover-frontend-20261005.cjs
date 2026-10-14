/**
 * 工作流封面图 · 前端（console 弹窗 + app 卡片）
 */
const fs = require('fs');
const path = require('path');
const root = 'D:/Work/WorkBuddy/JAI work/jai-work-v1.0';
const p = (rel) => path.join(root, rel);
let step = 0;
const done = (m) => console.log('  ✓ ' + (++step) + '. ' + m);
function patch(rel, pairs) {
  const f = p(rel);
  let s = fs.readFileSync(f, 'utf8');
  for (const [oldStr, newStr, label] of pairs) {
    if (!s.includes(oldStr)) { console.log('  ✗ 锚点缺失 [' + rel + '] ' + (label || oldStr.slice(0, 60))); process.exit(1); }
    s = s.replace(oldStr, newStr);
  }
  fs.writeFileSync(f, s);
}

// ---------- 1) console WorkflowsPage ----------
patch('console/src/pages/WorkflowsPage.jsx', [
  // import 图标
  [
    "import AutoAwesomeOutlinedIcon from '@mui/icons-material/AutoAwesomeOutlined';",
    "import AutoAwesomeOutlinedIcon from '@mui/icons-material/AutoAwesomeOutlined';\nimport UploadOutlinedIcon from '@mui/icons-material/UploadOutlined';",
    'import UploadOutlinedIcon',
  ],
  // 上传/移除函数（saveMeta 之后）
  [
    "  const move = async (mode, dir) => {",
    [
      '  /** 封面图：上传即落库（独立接口，不与文案保存绑定）；预览与卡片一致用 objectFit:cover 等比裁剪 */',
      '  const doCoverUpload = async (file) => {',
      '    if (!file || !metaEdit) return;',
      "    if (!/^image\\/(png|jpeg|gif|webp)$/.test(file.type)) { crud.setError(t('wf_meta_cover_type')); return; }",
      "    if (file.size > 2 * 1024 * 1024) { crud.setError(t('wf_meta_cover_too_big')); return; }",
      '    setSaving(true);',
      '    try {',
      '      const dataUrl = await new Promise((res, rej) => {',
      '        const fr = new FileReader();',
      '        fr.onload = () => res(String(fr.result));',
      "        fr.onerror = () => rej(new Error('read fail'));",
      '        fr.readAsDataURL(file);',
      '      });',
      '      const r = await api.setWorkflowCover(metaEdit.mode, { dataUrl });',
      '      setMetaEdit((s) => ({ ...s, meta: { ...s.meta, cover: r.cover } }));',
      '      crud.load(); // modeMeta 已带 cover，重拉保证列表数据新鲜',
      '    } catch (e) {',
      '      crud.setError(e.message);',
      '    } finally {',
      '      setSaving(false);',
      '    }',
      '  };',
      '',
      '  const doCoverRemove = async () => {',
      '    if (!metaEdit) return;',
      '    setSaving(true);',
      '    try {',
      "      await api.setWorkflowCover(metaEdit.mode, { cover: '' });",
      '      setMetaEdit((s) => ({ ...s, meta: { ...s.meta, cover: null } }));',
      '      crud.load();',
      '    } catch (e) {',
      '      crud.setError(e.message);',
      '    } finally {',
      '      setSaving(false);',
      '    }',
      '  };',
      '',
      '  const move = async (mode, dir) => {',
    ].join('\n'),
    'doCoverUpload / doCoverRemove',
  ],
  // 弹窗封面区块（desc 之后、sync hint 之前）
  [
    "                  <Alert severity=\"info\" sx={{ py: 0.5 }}>{t('wf_meta_sync_hint')}</Alert>",
    [
      '                  {/* 封面图：用户端「新工作」卡片封面；展示区 68×56（与默认文件夹图同位同尺寸） */}',
      '                  <Box>',
      '                    <Typography sx={{ fontSize: 13, fontWeight: 700, mb: 0.5 }}>{t(\'wf_meta_cover\')}</Typography>',
      '                    <Stack direction="row" spacing={1.5} alignItems="flex-start">',
      '                      {metaEdit.meta.cover ? (',
      '                        <Box component="img" src={metaEdit.meta.cover} alt={t(\'wf_meta_cover\')}',
      '                          sx={{ width: 102, height: 84, objectFit: \'cover\', borderRadius: \'10px\',',
      "                            border: '1px solid', borderColor: 'divider', flexShrink: 0 }} />",
      '                      ) : (',
      '                        <Box sx={{ width: 102, height: 84, borderRadius: \'10px\', border: \'1px dashed\',',
      "                          borderColor: 'divider', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>",
      "                          <Typography variant=\"caption\" color=\"text.secondary\">{t('wf_meta_cover_none')}</Typography>",
      '                        </Box>',
      '                      )}',
      '                      <Stack spacing={0.5} sx={{ minWidth: 0 }}>',
      '                        <Stack direction="row" spacing={1}>',
      '                          <Button size="small" variant="outlined" component="label" startIcon={<UploadOutlinedIcon />} disabled={saving} sx={{ whiteSpace: \'nowrap\' }}>',
      "                            {t('wf_meta_cover_upload')}",
      '                            <input type="file" accept="image/png,image/jpeg,image/gif,image/webp" hidden',
      '                              onChange={(e) => { const f = e.target.files && e.target.files[0]; e.target.value = \'\'; doCoverUpload(f); }} />',
      '                          </Button>',
      '                          {metaEdit.meta.cover && (',
      "                            <Button size=\"small\" color=\"error\" onClick={doCoverRemove} disabled={saving}>{t('wf_meta_cover_remove')}</Button>",
      '                          )}',
      '                        </Stack>',
      "                        <Typography variant=\"caption\" color=\"text.secondary\" sx={{ lineHeight: 1.6 }}>{t('wf_meta_cover_hint')}</Typography>",
      '                      </Stack>',
      '                    </Stack>',
      '                  </Box>',
      '                  <Alert severity="info" sx={{ py: 0.5 }}>{t(\'wf_meta_sync_hint\')}</Alert>',
    ].join('\n'),
    '弹窗封面区块',
  ],
]);
done('console WorkflowsPage：上传/移除 + 弹窗 UI');

// ---------- 2) app WizardPage 卡片封面 ----------
patch('app/src/pages/WizardPage.jsx', [
  [
    "                {/* 大文件夹图标（双色拟物） */}\n                <Box\n                  className=\"folder-big\"\n                  component=\"svg\"\n                  viewBox=\"0 0 64 52\"\n                  sx={{ width: 68, height: 56, transition: 'transform 0.2s ease' }}\n                >",
    [
      '                {/* 封面：工作流配了封面图 → 用图（objectFit:cover 等比裁剪，同位同尺寸保持卡片节奏）；否则默认双色文件夹 */}',
      '                {tp.cover ? (',
      '                  <Box',
      '                    className="folder-big"',
      '                    component="img"',
      '                    src={tp.cover}',
      '                    alt={tp.name}',
      "                    sx={{ width: 68, height: 56, objectFit: 'cover', borderRadius: '10px', transition: 'transform 0.2s ease' }}",
      '                  />',
      '                ) : (',
      '                <Box',
      '                  className="folder-big"',
      '                  component="svg"',
      '                  viewBox="0 0 64 52"',
      "                  sx={{ width: 68, height: 56, transition: 'transform 0.2s ease' }}",
      '                >',
    ].join('\n'),
    '卡片封面条件渲染（开头）',
  ],
  [
    "                    fill={dark ? '#FF7A3D' : '#FFC46B'}\n                  />\n                </Box>\n                <Typography variant=\"h6\" sx={{ mt: 2, fontWeight: 700, fontSize: 16 }}>",
    [
      "                    fill={dark ? '#FF7A3D' : '#FFC46B'}",
      '                  />',
      '                </Box>',
      '                )}',
      '                <Typography variant="h6" sx={{ mt: 2, fontWeight: 700, fontSize: 16 }}>',
    ].join('\n'),
    '卡片封面条件渲染（闭合）',
  ],
]);
done('app WizardPage：封面条件渲染');

console.log('\n前端补丁完成');
