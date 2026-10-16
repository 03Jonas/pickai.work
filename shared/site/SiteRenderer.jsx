/**
 * pickai.work · 公共层 · 官网渲染器（`SiteRenderer`）
 *
 * 把一份 config（`site-schema` 的产物）渲染成完整单页官网：导航 + 区块 + 页脚。
 *
 * 用途（**同一份组件、同一份样式**）：
 *   ① 终端「官网配置」的实时预览（`mode='preview'` → 链接不跳转、点击区块回调选中）；
 *   ② 平台官网静态站 `site/`（`mode='live'` → 正常跳转）。
 *
 * 技术选择（与设计文档 §5 的差异，已在文档 §5 注明）：
 *   · **不用 iframe `srcdoc`**：改用「单 div + 类名前缀 + CSS container query」——
 *     `@container` 让区块按**容器宽度**响应，于是编辑器里的「桌面/手机」切换与线上整页**行为一致**，
 *     且省掉 `react-dom/server` 渲染字符串的额外路径。
 *   · 样式全部挂在 `.jai-site` 下、类名统一 `js-` 前缀 → **零污染**调用方页面。
 *
 * props:
 *   config       页面配置（会被 normalizeConfig 归一化，非法内容自动剥离）
 *   mode         'preview' | 'live'
 *   brand        { logo, title, copyright, icp } —— 品牌注入（logo/版权/备案号）
 *   primary      主色（默认取品牌主色，见决策：默认锁品牌色）
 *   presets      预设入口地址覆盖（如 { login:'https://x.cn/u' }）
 *   onPreset(key)  预设入口点击回调（`key` = 'login' / 'website' / …）；
 *                  返回 `true` = 已接管 → **阻止默认跳转**（官网用它弹「输入实例」弹窗，不跳页）
 *   onSelectBlock(id)  预览态点击区块回调（编辑器选中用；live 不传）
 */
import React, { useMemo } from 'react';
import { normalizeConfig } from './site-schema';
import { SiteCtx, BLOCK_COMPONENTS, A } from './blocks/index.jsx';

const CSS = `
.jai-site, .jai-site *, .jai-site *::before, .jai-site *::after { box-sizing: border-box; }
.jai-site {
  --js-max: 1200px; --js-radius: 16px;
  position: relative; min-height: 100%;
  background: #FFFFFF; color: #0F172A;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", "Helvetica Neue", Arial, sans-serif;
  font-size: 16px; line-height: 1.65;
  container-type: inline-size;
  overflow-x: hidden;
}
.jai-site a { color: inherit; text-decoration: none; }
.jai-site img { max-width: 100%; display: block; }
.jai-site h1, .jai-site h2, .jai-site h3, .jai-site p, .jai-site ul, .jai-site ol, .jai-site figure { margin: 0; padding: 0; }
.jai-site ul, .jai-site ol { list-style: none; }
.js-inner { width: 100%; max-width: var(--js-max); margin: 0 auto; padding: 0 24px; }
.js-block { scroll-margin-top: 76px; }
.js-section { padding: 72px 0; }
.js-narrow { max-width: 860px; }
.js-h2 { font-size: 28px; font-weight: 700; letter-spacing: -0.3px; line-height: 1.35; }
.js-head { text-align: center; margin-bottom: 40px; }
.js-sub { margin-top: 10px; color: #64748B; font-size: 16px; }

/* ---- 导航 ---- */
.js-nav { position: relative; z-index: 20; background: rgba(255,255,255,0.92); backdrop-filter: blur(8px); border-bottom: 1px solid #E2E8F0; }
.js-nav-sticky { position: sticky; top: 0; }
.js-nav-body { display: flex; align-items: center; gap: 20px; height: 64px; }
.js-brand { display: flex; align-items: center; gap: 10px; flex-shrink: 0; }
.js-brand-logo { height: 30px; width: auto; }
.js-brand-name { font-size: 17px; font-weight: 700; }
.js-brand-dot { width: 26px; height: 26px; border-radius: 8px; background: var(--js-primary); }
.js-nav-menu { display: flex; gap: 22px; flex: 1; justify-content: center; font-size: 14.5px; color: #334155; }
.js-nav-menu a:hover { color: var(--js-primary); }
.js-nav-login { display: flex; gap: 10px; margin-left: auto; }
.js-login-btn {
  font-size: 13.5px; font-weight: 600; padding: 7px 16px; border-radius: 9px;
  border: 1px solid #CBD5E1; color: #334155; white-space: nowrap;
  transition: all .15s ease;
}
.js-login-btn:hover { border-color: var(--js-primary); color: var(--js-primary); }
.js-login-btn:last-child { background: var(--js-primary); border-color: var(--js-primary); color: #FFFFFF; }
.js-login-btn:last-child:hover { opacity: .88; color: #FFFFFF; }

/* ---- 按钮 ---- */
.js-btns { display: flex; gap: 12px; flex-wrap: wrap; margin-top: 26px; }
.js-btns-center { justify-content: center; }
.js-btn {
  display: inline-block; font-size: 15px; font-weight: 600; padding: 11px 26px;
  border-radius: var(--js-radius); border: 1px solid transparent; transition: all .15s ease;
}
.js-btn-contained { background: var(--js-primary); color: #FFFFFF; }
.js-btn-contained:hover { opacity: .88; }
.js-btn-outlined { border-color: var(--js-primary); color: var(--js-primary); }
.js-btn-outlined:hover { background: rgba(0,0,0,0.03); }
.js-btn-text { color: var(--js-primary); padding-left: 6px; padding-right: 6px; }
.js-btn-text:hover { text-decoration: underline; }

/* ---- 主视觉 ---- */
.js-hero { position: relative; display: flex; align-items: center; overflow: hidden; }
.js-hero-bg { position: absolute; inset: 0; background-size: cover; background-position: center; }
.js-hero-mask { position: absolute; inset: 0; }
.js-hero-body { position: relative; z-index: 2; display: flex; flex-direction: column; padding-top: 64px; padding-bottom: 64px; }
.js-hero-title { font-size: 44px; font-weight: 800; line-height: 1.22; letter-spacing: -0.6px; color: #FFFFFF; max-width: 860px; }
.js-hero-sub { margin-top: 16px; font-size: 17px; color: rgba(255,255,255,0.86); max-width: 720px; }

/* ---- 图文 ---- */
.js-ti-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 48px; align-items: center; }
.js-ti-img { width: 100%; border-radius: var(--js-radius); aspect-ratio: 16 / 11; object-fit: cover; }
.js-ti-text { display: flex; flex-direction: column; }
.js-rich { margin-top: 14px; color: #334155; }
.js-rich p { margin: 0 0 10px; }
.js-rich h1, .js-rich h2, .js-rich h3 { margin: 18px 0 8px; color: #0F172A; }
.js-rich ul, .js-rich ol { list-style: revert; padding-left: 22px; margin: 0 0 10px; }
.js-rich img { border-radius: 12px; margin: 10px 0; }
.js-rich blockquote { border-left: 3px solid var(--js-primary); padding-left: 12px; color: #64748B; margin: 10px 0; }
.js-ti-text .js-rich { margin-top: 14px; }

/* ---- 卡片网格（features / gallery / stats）---- */
.js-grid { display: grid; gap: 22px; grid-template-columns: repeat(var(--js-cols, 3), minmax(0, 1fr)); }
.js-card { display: block; padding: 26px 22px; border: 1px solid #E2E8F0; border-radius: var(--js-radius); background: #FFFFFF; transition: all .18s ease; }
.js-card-link:hover { border-color: var(--js-primary); box-shadow: 0 8px 24px rgba(15,23,42,0.07); transform: translateY(-2px); }
.js-card-icon { width: 40px; height: 40px; border-radius: 10px; object-fit: cover; margin-bottom: 14px; }
.js-card-title { font-size: 17px; font-weight: 700; margin-bottom: 7px; }
.js-card-desc { font-size: 14.5px; color: #64748B; }
.js-img-ph { background: linear-gradient(135deg, #F1F5F9, #E2E8F0); }

/* ---- 列表 ---- */
.js-list { display: flex; flex-direction: column; gap: 16px; max-width: 860px; margin: 0 auto; }
.js-list-item { display: flex; gap: 14px; align-items: flex-start; padding: 18px 20px; border: 1px solid #E2E8F0; border-radius: var(--js-radius); }
.js-list-no { flex-shrink: 0; width: 28px; height: 28px; border-radius: 50%; background: var(--js-primary); color: #FFF; font-size: 14px; font-weight: 700; display: flex; align-items: center; justify-content: center; }
.js-list-dot { flex-shrink: 0; width: 8px; height: 8px; margin-top: 9px; border-radius: 50%; background: var(--js-primary); }
.js-list-icon { flex-shrink: 0; width: 30px; height: 30px; border-radius: 8px; object-fit: cover; }
.js-list-title { font-size: 16px; font-weight: 700; }
.js-list-desc { font-size: 14.5px; color: #64748B; margin-top: 3px; }

/* ---- 步骤 ---- */
.js-steps { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 22px; }
.js-steps-v { grid-template-columns: 1fr; max-width: 640px; margin: 0 auto; }
.js-step { display: flex; gap: 14px; align-items: flex-start; }
.js-step-no { flex-shrink: 0; width: 34px; height: 34px; border-radius: 50%; border: 2px solid var(--js-primary); color: var(--js-primary); font-weight: 700; display: flex; align-items: center; justify-content: center; }
.js-step-title { font-size: 16.5px; font-weight: 700; }
.js-step-desc { font-size: 14.5px; color: #64748B; margin-top: 4px; }

/* ---- 图集 ---- */
.js-gal { display: flex; flex-direction: column; gap: 8px; }
.js-gal-img { width: 100%; aspect-ratio: 4 / 3; object-fit: cover; border-radius: var(--js-radius); }
.js-gal-cap { font-size: 13.5px; color: #64748B; text-align: center; }

/* ---- FAQ ---- */
.js-faq { display: flex; flex-direction: column; gap: 10px; }
.js-faq-item { border: 1px solid #E2E8F0; border-radius: var(--js-radius); padding: 4px 18px; }
.js-faq-q { cursor: pointer; font-size: 16px; font-weight: 600; padding: 14px 0; list-style: none; display: flex; justify-content: space-between; gap: 12px; }
.js-faq-q::-webkit-details-marker { display: none; }
.js-faq-q::after { content: "+"; color: var(--js-primary); font-size: 20px; line-height: 1; }
.js-faq-item[open] .js-faq-q::after { content: "−"; }
.js-faq-a { padding-bottom: 14px; margin-top: 0; font-size: 14.5px; }

/* ---- 指标 ---- */
.js-stat { text-align: center; padding: 20px 12px; }
.js-stat-value { font-size: 38px; font-weight: 800; color: var(--js-primary); line-height: 1.1; letter-spacing: -0.5px; }
.js-stat-unit { font-size: 20px; margin-left: 3px; }
.js-stat-label { margin-top: 6px; font-size: 14.5px; color: #64748B; }

/* ---- CTA ---- */
.js-cta { padding: 60px 0; }
.js-cta-body { display: flex; flex-direction: column; align-items: center; text-align: center; }
.js-cta-sub { margin-top: 12px; font-size: 16px; opacity: .86; }
.js-cta .js-btn-outlined { border-color: currentColor; color: inherit; }
.js-cta .js-btn-text { color: inherit; }

/* ---- 页脚 ---- */
.js-footer { padding: 34px 0; border-top: 1px solid #E2E8F0; background: #F8FAFC; }
.js-footer-body { display: flex; flex-direction: column; align-items: center; gap: 12px; text-align: center; }
.js-footer-links { display: flex; gap: 18px; flex-wrap: wrap; justify-content: center; }
.js-footer-link { font-size: 13.5px; color: #64748B; }
.js-footer-link:hover { color: var(--js-primary); }
.js-footer-text { display: flex; gap: 12px; flex-wrap: wrap; justify-content: center; font-size: 12.5px; color: #94A3B8; }

/* ---- 空态（编辑器里没有任何区块时）---- */
.js-empty { padding: 90px 24px; text-align: center; color: #94A3B8; font-size: 14px; border: 1px dashed #CBD5E1; border-radius: var(--js-radius); margin: 40px auto; max-width: var(--js-max); }

/* ---- 响应式（容器查询：编辑器固定宽度预览与线上整页同构）---- */
@container (max-width: 880px) {
  .js-grid { grid-template-columns: repeat(min(var(--js-cols, 3), 2), minmax(0, 1fr)) !important; }
  .js-ti-grid { grid-template-columns: 1fr !important; gap: 28px; }
  .js-ti-img { order: 0 !important; }
  .js-hero-title { font-size: 34px; }
  .js-nav-menu { display: none; }
}
@container (max-width: 560px) {
  .js-grid { grid-template-columns: 1fr !important; }
  .js-section { padding: 48px 0; }
  .js-hero-title { font-size: 27px; }
  .js-hero-sub { font-size: 15px; }
  .js-h2 { font-size: 22px; }
  .js-nav-body { gap: 10px; }
  .js-login-btn { padding: 6px 11px; font-size: 12.5px; }
  .js-brand-name { display: none; }
}
`;

export default function SiteRenderer({
  config, mode = 'live', brand = {}, primary, presets, onPreset, onSelectBlock, style,
}) {
  const cfg = useMemo(() => normalizeConfig(config), [config]);
  const { theme, nav, blocks } = cfg;
  const main = primary || '#33CCCC';

  const logo = nav.logoSource === 'brand' ? (brand.logo || '') : (nav.logoUrl || '');

  const ctx = useMemo(() => ({ mode, presets, theme, brand, onPreset }), [mode, presets, theme, brand, onPreset]);

  const visible = (blocks || []).filter((b) => b && b.enabled && BLOCK_COMPONENTS[b.type]);

  return (
    <SiteCtx.Provider value={ctx}>
      <div
        className="jai-site"
        style={{
          '--js-primary': main,
          '--js-radius': `${theme.radius}px`,
          '--js-max': `${theme.maxWidth}px`,
          background: theme.bg,
          fontSize: `${16 * (theme.fontScale || 1)}px`,
          ...style,
        }}
      >
        <style dangerouslySetInnerHTML={{ __html: CSS }} />

        {/* 导航（右上角两个登录入口由 nav.loginLinks 驱动） */}
        <nav className={`js-nav${nav.sticky ? ' js-nav-sticky' : ''}`}>
          <div className="js-inner js-nav-body">
            <A link={{ type: 'preset', value: 'website', target: '_self' }} className="js-brand">
              {logo
                ? <img className="js-brand-logo" src={logo} alt="" />
                : <span className="js-brand-dot" />}
              <span className="js-brand-name">{nav.title}</span>
            </A>
            <div className="js-nav-menu">
              {(nav.menu || []).map((m, i) => <A key={i} link={m.link}>{m.label}</A>)}
            </div>
            <div className="js-nav-login">
              {(nav.loginLinks || []).map((l, i) => <A key={i} link={l.link} className="js-login-btn">{l.label}</A>)}
            </div>
          </div>
        </nav>

        {/* 区块 */}
        {visible.length === 0
          ? <div className="js-empty">{mode === 'preview' ? '（还没有区块 —— 从左侧「添加区块」开始）' : ''}</div>
          : visible.map((b) => {
            const Comp = BLOCK_COMPONENTS[b.type];
            return (
              <div key={b.id} data-blk={b.id} onClick={onSelectBlock ? () => onSelectBlock(b.id) : undefined}>
                <Comp id={b.id} props={b.props} />
              </div>
            );
          })}
      </div>
    </SiteCtx.Provider>
  );
}
