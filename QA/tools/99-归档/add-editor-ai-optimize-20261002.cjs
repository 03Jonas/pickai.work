/** WorkflowEditor：AI 优化工作流（按钮 + 弹窗：方向多选 → 生成草稿 → 摘要+新文本预览 → 应用） */
const fs = require('fs');
const p = 'D:/Work/WorkBuddy/JAI work/jai-work-v1.0/console/src/pages/WorkflowEditor.jsx';
let s = fs.readFileSync(p, 'utf8');
if (s.includes('wf_opt_btn')) { console.log('already patched'); process.exit(0); }

// 1) 顶栏按钮：紧跟「工作流设置」之后
const anchorBtn = `        <Button size="small" variant="text" startIcon={<SettingsOutlinedIcon />} onClick={() => setMetaOpen(true)}>
          {t('wf_settings')}
        </Button>`;
if (!s.includes(anchorBtn)) { console.log('ANCHOR BTN MISSING'); process.exit(1); }
s = s.replace(anchorBtn, `${anchorBtn}
        <Button size="small" variant="text" startIcon={<AutoAwesomeOutlinedIcon />} onClick={() => { setOptGoals([]); setOptNote(''); setOptResult(null); setOptErr(''); setOptOpen(true); }}>
          {t('wf_opt_btn')}
        </Button>`);

// 2) state + 逻辑（挂在 save 之后）
const anchorLogic = `  const runCheck = async () => {`;
if (!s.includes(anchorLogic)) { console.log('ANCHOR LOGIC MISSING'); process.exit(1); }
const LOGIC = `  // ---- AI 优化当前工作流（2026-10-02）：读现状 → 生成草稿 → 预览 → 管理员确认应用 ----
  const [optOpen, setOptOpen] = useState(false);
  const [optGoals, setOptGoals] = useState([]);
  const [optNote, setOptNote] = useState('');
  const [optWithSkills, setOptWithSkills] = useState(false); // 一并创建并挂载建议 Skill（默认不勾）
  const [optBusy, setOptBusy] = useState(false);
  const [optResult, setOptResult] = useState(null);
  const [optErr, setOptErr] = useState('');

  const runOptimize = async () => {
    if (!optGoals.length && !optNote.trim()) { setOptErr(t('wf_opt_need_goal')); return; }
    setOptBusy(true); setOptErr(''); setOptResult(null);
    try {
      const r = await api.optimizeWorkflow(mode, optGoals, optNote.trim());
      if (!r.ok) { setOptErr(r.error || t('wf_opt_fail')); return; }
      setOptResult(r);
    } catch (e) {
      setOptErr(e.message);
    } finally {
      setOptBusy(false);
    }
  };

  /** 应用优化结果：写配置（进撤销栈）→ 保存；建议 Skill 按勾选决定是否创建/复用并挂载 */
  const applyOptimize = async () => {
    const r = optResult;
    if (!r) return;
    setOptBusy(true); setOptErr('');
    try {
      const nextSkills = { ...(config.nodeSkills || {}) };
      let created = 0; let reused = 0;
      if (optWithSkills) {
        for (const s of (r.suggestedSkills || [])) {
          let id = (skills.find((x) => x.name === s.name) || {}).id;
          if (id) reused += 1;
          else {
            const rr = await api.saveSkill({ name: s.name, description: s.description, content: s.content });
            id = rr.skill && rr.skill.id;
            if (id) created += 1;
          }
          if (!id) continue;
          for (const k of (s.mounts || [])) {
            const cur2 = Array.isArray(nextSkills[k]) ? nextSkills[k] : [];
            if (!cur2.includes(id) && cur2.length < 10) nextSkills[k] = [...cur2, id];
          }
        }
      }
      const next = {
        ...config,
        nodePrompts: r.optimized.nodePrompts,
        outputs: r.optimized.outputs,
        maxFixAttempts: r.optimized.maxFixAttempts,
        checks: r.optimized.checks,
        nodeSkills: nextSkills,
      };
      const saved = await api.saveMode(mode, { config: next });
      applyConfig(saved.config);
      setOptOpen(false);
      setMsg({
        type: 'success',
        text: t('wf_opt_applied') + (optWithSkills ? t('wf_opt_applied_skills', { created, reused }) : ''),
      });
      if (onSaved) onSaved(saved);
    } catch (e) {
      setOptErr(e.message);
    } finally {
      setOptBusy(false);
    }
  };

`;
s = s.replace(anchorLogic, LOGIC + anchorLogic);

// 3) 弹窗：插在「工作流设置」弹窗之前（FormDialog 群末尾）——用 anchor 找 UnlockDialog 前的最后一个 </Dialog> 不好定位，改插在 {checkWarns && (...)} 之后的 JSX 内不合适（不在 Dialog 上下文）。
//    改为插在 {/* 节点配置面板 */} 之前无必要 —— 直接追加到组件 return 的根 Box 内末尾（dialogs 都在根 Box 里）。
const anchorRoot = '    </Box>\n  );\n}';
if (!s.includes(anchorRoot)) { console.log('ANCHOR ROOT MISSING'); process.exit(1); }
const DIALOG = `
      {/* ---- AI 优化当前工作流 ---- */}
      <Dialog open={optOpen} onClose={() => !optBusy && setOptOpen(false)} maxWidth="md" fullWidth>
        <DialogTitle sx={{ fontWeight: 700 }}>{t('wf_opt_title')}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <Typography variant="body2" color="text.secondary">{t('wf_opt_desc')}</Typography>
            <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
              {OPT_GOALS.map((g) => (
                <Chip
                  key={g.key}
                  label={t(g.labelKey)}
                  clickable
                  onClick={() => setOptGoals((xs) => (xs.includes(g.key) ? xs.filter((y) => y !== g.key) : [...xs, g.key]))}
                  color={optGoals.includes(g.key) ? 'primary' : 'default'}
                  variant={optGoals.includes(g.key) ? 'filled' : 'outlined'}
                  size="small"
                />
              ))}
            </Stack>
            <AutoGrowTextField
              label={t('wf_opt_note')}
              size="small"
              minRows={2}
              maxRows={6}
              fullWidth
              value={optNote}
              placeholder={t('wf_opt_note_ph')}
              onChange={(e) => setOptNote(e.target.value)}
            />
            {!!(optResult && optResult.suggestedSkills && optResult.suggestedSkills.length) && (
              <FormControlLabel
                control={<Checkbox size="small" checked={optWithSkills} onChange={(e) => setOptWithSkills(e.target.checked)} />}
                label={<Typography sx={{ fontSize: 13.5 }}>{t('wf_opt_with_skills')}</Typography>}
              />
            )}
            {optErr && <Alert severity="error" sx={{ py: 0.5 }}>{optErr}</Alert>}

            {optResult && (
              <Box sx={{ border: '1px solid', borderColor: 'divider', borderRadius: 1.5, p: 2 }}>
                <Typography sx={{ fontWeight: 700, fontSize: 13.5, mb: 1 }}>{t('wf_opt_changes')}</Typography>
                {(optResult.changes || []).length ? (
                  <Stack spacing={0.5} sx={{ mb: 1.5 }}>
                    {optResult.changes.map((c, i) => (
                      <Typography key={i} variant="body2" sx={{ lineHeight: 1.7 }}>
                        · <b>{c.field}</b>：{c.why}
                      </Typography>
                    ))}
                  </Stack>
                ) : (
                  <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>{t('wf_opt_no_change')}</Typography>
                )}
                <Typography sx={{ fontWeight: 700, fontSize: 13.5, mb: 1 }}>{t('wf_opt_new_text')}</Typography>
                {NODES.filter((n) => n.kind === 'llm').map((n) => {
                  const v = (optResult.optimized.nodePrompts || {})[n.key] || '';
                  if (!v.trim()) return null;
                  return (
                    <Box key={n.key} sx={{ mb: 1.5 }}>
                      <Typography sx={{ fontSize: 12, color: 'text.secondary', mb: 0.5 }}>{t(n.labelKey)}</Typography>
                      <Box component="pre" sx={{
                        m: 0, p: 1.25, maxHeight: 220, overflow: 'auto', whiteSpace: 'pre-wrap', fontSize: 12,
                        lineHeight: 1.7, bgcolor: 'action.hover', borderRadius: 1, fontFamily: MONO,
                      }}>
                        {v}
                      </Box>
                    </Box>
                  );
                })}
                {!!(optResult.suggestedSkills || []).length && (
                  <>
                    <Typography sx={{ fontWeight: 700, fontSize: 13.5, mb: 1 }}>{t('wf_opt_skills_title')}</Typography>
                    {optResult.suggestedSkills.map((s, i) => (
                      <Typography key={i} variant="body2" sx={{ lineHeight: 1.7 }}>
                        · {s.name}（{t('wf_opt_skill_mounts')}: {(s.mounts || []).map((k) => t(OPT_GOAL_NODE_LABEL[k] || k)).join('、')}）
                        {s.exists ? t('wf_opt_skill_exists') : ''}
                      </Typography>
                    ))}
                  </>
                )}
              </Box>
            )}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setOptOpen(false)} disabled={optBusy}>{t('btn_cancel')}</Button>
          {optResult ? (
            <Button variant="contained" onClick={applyOptimize} disabled={optBusy} startIcon={optBusy ? <CircularProgress size={14} color="inherit" /> : null}>
              {t('wf_opt_apply')}
            </Button>
          ) : (
            <Button variant="contained" onClick={runOptimize} disabled={optBusy} startIcon={optBusy ? <CircularProgress size={14} color="inherit" /> : <AutoAwesomeOutlinedIcon />}>
              {optBusy ? t('wf_opt_generating') : t('wf_opt_generate')}
            </Button>
          )}
        </DialogActions>
      </Dialog>
`;
s = s.replace(anchorRoot, DIALOG + anchorRoot);

// 4) 常量：优化方向 + 节点 label 映射
const anchorConst = 'const CHECK_KEYS = ';
if (!s.includes(anchorConst)) { console.log('ANCHOR CONST MISSING'); process.exit(1); }
s = s.replace(anchorConst, `const OPT_GOALS = [
  { key: 'prompt_pro', labelKey: 'wf_opt_goal_pro' },
  { key: 'prompt_lean', labelKey: 'wf_opt_goal_lean' },
  { key: 'add_skills', labelKey: 'wf_opt_goal_skills' },
  { key: 'outputs_fix', labelKey: 'wf_opt_goal_outputs' },
];
const OPT_GOAL_NODE_LABEL = { chat: 'wf_node_chat', prd: 'wf_node_prd', generate: 'wf_node_generate', fix: 'wf_node_fix' };
` + anchorConst);

// 5) import AutoGrowTextField
s = s.replace("import SkillPicker from '../components/SkillPicker';", "import SkillPicker from '../components/SkillPicker';\nimport AutoGrowTextField from '../components/AutoGrowTextField';");

fs.writeFileSync(p, s);
console.log('WorkflowEditor patched');
