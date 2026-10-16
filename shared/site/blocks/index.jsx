/**
 * pickai.work · 公共层 · 官网区块组件（一期 11 种）
 *
 * 设计纪律：
 *  ① **纯 HTML + 类名**，不引 MUI —— 官网是「前台」，不该背后台的组件包袱；
 *     这样 `site/` 静态站可以零依赖直接用（不需要 MUI / 不需要 i18n 注册）。
 *  ② 样式集中定义在 `SiteRenderer` 输出的 `<style>` 里（类名前缀 `js-`，全部挂在 `.jai-site` 下），
 *     响应式用 **CSS container query**（`@container`）—— 于是「编辑器固定宽度预览」与「线上整页」同构。
 *  ③ 预览态（`mode='preview'`）**所有链接不跳转**（`A` 组件负责）。
 *
 * 新增区块：在 `site-schema.BLOCKS` 注册 + 在此加一个组件 + 在 `BLOCK_COMPONENTS` 登记。
 */
import React, { createContext, useContext } from 'react';
import { hrefOf } from '../site-schema';

export const SiteCtx = createContext({ mode: 'live', presets: null, theme: {}, brand: {}, onPreset: null });
export const useSite = () => useContext(SiteCtx);

/**
 * 通用链接元素。
 * · 无链接（none / 非法）→ 退化为纯文本（不产生空的 <a>）
 * · 预览态 → 不设 href（避免编辑器里误跳走）
 * · 站外 `_blank` → 自动带 `rel="noopener noreferrer"`
 * · **预设入口**（`type: 'preset'`，如用户端 / 中台登录）→ 若调用方提供了 `onPreset`，
 *   先交给它处理；它返回 `true` 表示「已接管」→ 阻止默认跳转（官网用它弹「输入实例」弹窗，不跳页）
 */
export function A({ link, children, style, className }) {
  const { mode, presets, onPreset } = useSite();
  const href = hrefOf(link, presets);
  if (!href) return <span className={className} style={style}>{children}</span>;
  if (mode === 'preview') {
    return <span className={className} style={{ ...style, cursor: 'default' }}>{children}</span>;
  }
  const preset = !!(link && link.type === 'preset' && onPreset);
  const blank = !!(link && link.target === '_blank');
  const absolute = /^[a-z]+:/i.test(href);
  return (
    <a
      className={className} href={href}
      target={blank ? '_blank' : undefined}
      rel={blank && absolute ? 'noopener noreferrer' : undefined}
      style={style}
      onClick={preset ? (e) => { if (onPreset(link.value, e) === true) e.preventDefault(); } : undefined}
    >
      {children}
    </a>
  );
}

/** 按钮（hero / cta / textImage 共用）：三态样式 contained / outlined / text */
function Btn({ btn, tone }) {
  const v = btn.variant || 'contained';
  return (
    <A link={btn.link} className={`js-btn js-btn-${v}`} style={tone ? { borderColor: tone, color: v === 'contained' ? '#fff' : tone, background: v === 'contained' ? tone : 'transparent' } : undefined}>
      {btn.label}
    </A>
  );
}

const IMG = ({ src, alt = '', className, style }) => (src
  ? <img className={className} src={src} alt={alt} style={style} loading="lazy" />
  : <div className={`${className || ''} js-img-ph`} style={style} aria-hidden="true" />);

// ---------------------------------------------------------------------------
// 1. 主视觉
// ---------------------------------------------------------------------------
export function Hero({ id, props: p }) {
  const align = p.align || 'center';
  const justify = align === 'left' ? 'flex-start' : align === 'right' ? 'flex-end' : 'center';
  return (
    <section id={id} className="js-block js-hero" style={{ minHeight: p.height || 480 }}>
      <div className="js-hero-bg" style={p.bgImage ? { backgroundImage: `url("${p.bgImage}")` } : undefined} />
      <div className="js-hero-mask" style={{ background: `rgba(15,23,42,${(Number(p.overlay) || 0) / 100})` }} />
      <div className="js-inner js-hero-body" style={{ alignItems: justify === 'center' ? 'center' : justify === 'flex-end' ? 'flex-end' : 'flex-start', textAlign: align }}>
        {p.title && <h1 className="js-hero-title">{p.title}</h1>}
        {p.subtitle && <p className="js-hero-sub">{p.subtitle}</p>}
        {(p.buttons || []).length > 0 && (
          <div className="js-btns" style={{ justifyContent: justify }}>
            {(p.buttons || []).map((b, i) => <Btn key={i} btn={b} />)}
          </div>
        )}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// 2. 图文区
// ---------------------------------------------------------------------------
export function TextImage({ id, props: p }) {
  const right = p.imagePosition === 'right';
  return (
    <section id={id} className="js-block js-textimage">
      <div className="js-inner js-ti-grid">
        <IMG src={p.image} className="js-ti-img" style={{ order: right ? 2 : 0 }} />
        <div className="js-ti-text" style={{ order: right ? 1 : 0 }}>
          {p.title && <h2 className="js-h2">{p.title}</h2>}
          {p.body && <div className="js-rich" dangerouslySetInnerHTML={{ __html: p.body }} />}
          {(p.buttons || []).length > 0 && (
            <div className="js-btns">
              {(p.buttons || []).map((b, i) => <Btn key={i} btn={b} />)}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// 3. 功能卡片
// ---------------------------------------------------------------------------
export function Features({ id, props: p }) {
  const cols = Number(p.columns) || 3;
  return (
    <section id={id} className="js-block js-section">
      <div className="js-inner">
        <Header title={p.title} subtitle={p.subtitle} />
        <div className="js-grid" style={{ '--js-cols': cols }}>
          {(p.items || []).map((it, i) => (
            <A key={i} link={it.link} className="js-card js-card-link">
              {it.image && <IMG src={it.image} className="js-card-icon" />}
              {it.title && <h3 className="js-card-title">{it.title}</h3>}
              {it.desc && <p className="js-card-desc">{it.desc}</p>}
            </A>
          ))}
        </div>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// 4. 列表
// ---------------------------------------------------------------------------
export function List({ id, props: p }) {
  const style = p.style || 'number';
  return (
    <section id={id} className="js-block js-section">
      <div className="js-inner">
        <Header title={p.title} />
        <ul className="js-list">
          {(p.items || []).map((it, i) => (
            <li key={i} className="js-list-item">
              {style === 'number' && <span className="js-list-no">{i + 1}</span>}
              {style === 'dot' && <span className="js-list-dot" />}
              {style === 'icon' && (it.image ? <IMG src={it.image} className="js-list-icon" /> : <span className="js-list-dot" />)}
              <div className="js-list-body">
                {it.title && <div className="js-list-title">{it.title}</div>}
                {it.desc && <div className="js-list-desc">{it.desc}</div>}
              </div>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// 5. 步骤流程
// ---------------------------------------------------------------------------
export function Steps({ id, props: p }) {
  const vertical = p.direction === 'vertical';
  return (
    <section id={id} className="js-block js-section">
      <div className="js-inner">
        <Header title={p.title} />
        <ol className={`js-steps${vertical ? ' js-steps-v' : ''}`}>
          {(p.items || []).map((it, i) => (
            <li key={i} className="js-step">
              <span className="js-step-no">{i + 1}</span>
              <div>
                {it.title && <div className="js-step-title">{it.title}</div>}
                {it.desc && <div className="js-step-desc">{it.desc}</div>}
              </div>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// 6. 图集
// ---------------------------------------------------------------------------
export function Gallery({ id, props: p }) {
  const cols = Number(p.columns) || 3;
  return (
    <section id={id} className="js-block js-section">
      <div className="js-inner">
        <Header title={p.title} />
        <div className="js-grid" style={{ '--js-cols': cols }}>
          {(p.items || []).map((it, i) => (
            <figure key={i} className="js-gal">
              <A link={it.link}>
                <IMG src={it.image} className="js-gal-img" alt={it.caption || ''} />
              </A>
              {it.caption && <figcaption className="js-gal-cap">{it.caption}</figcaption>}
            </figure>
          ))}
        </div>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// 7. 常见问题（原生 <details> —— 零 JS 折叠）
// ---------------------------------------------------------------------------
export function Faq({ id, props: p }) {
  const openIdx = Number(p.defaultOpen);
  return (
    <section id={id} className="js-block js-section">
      <div className="js-inner js-narrow">
        <Header title={p.title} />
        <div className="js-faq">
          {(p.items || []).map((it, i) => (
            <details key={i} className="js-faq-item" open={openIdx === i}>
              <summary className="js-faq-q">{it.question}</summary>
              <div className="js-rich js-faq-a" dangerouslySetInnerHTML={{ __html: it.answer || '' }} />
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// 8. 数据指标
// ---------------------------------------------------------------------------
export function Stats({ id, props: p }) {
  const cols = Number(p.columns) || 3;
  return (
    <section id={id} className="js-block js-section">
      <div className="js-inner">
        <Header title={p.title} />
        <div className="js-grid" style={{ '--js-cols': cols }}>
          {(p.items || []).map((it, i) => (
            <div key={i} className="js-stat">
              <div className="js-stat-value">
                {it.value}<span className="js-stat-unit">{it.unit}</span>
              </div>
              <div className="js-stat-label">{it.label}</div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// 9. 行动号召
// ---------------------------------------------------------------------------
export function Cta({ id, props: p }) {
  return (
    <section id={id} className="js-block js-cta" style={{ background: p.bgColor || '#1F2937', color: p.textColor || '#FFFFFF' }}>
      <div className="js-inner js-cta-body">
        {p.title && <h2 className="js-h2">{p.title}</h2>}
        {p.subtitle && <p className="js-cta-sub">{p.subtitle}</p>}
        {(p.buttons || []).length > 0 && (
          <div className="js-btns js-btns-center">
            {(p.buttons || []).map((b, i) => <Btn key={i} btn={b} tone={p.textColor || '#FFFFFF'} />)}
          </div>
        )}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// 10. 富文本
// ---------------------------------------------------------------------------
export function RichText({ id, props: p }) {
  const align = p.align || 'left';
  return (
    <section id={id} className="js-block js-section">
      <div className="js-inner">
        <div
          className="js-rich"
          style={{ maxWidth: p.maxWidth || 900, margin: align === 'center' ? '0 auto' : align === 'right' ? '0 0 0 auto' : '0', textAlign: align }}
          dangerouslySetInnerHTML={{ __html: p.body || '' }}
        />
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// 11. 页脚
// ---------------------------------------------------------------------------
export function Footer({ id, props: p }) {
  const { brand } = useSite();
  const b = brand || {};
  const lines = [];
  if (p.autoBrand) {
    if (b.copyright) lines.push(b.copyright);
    if (b.icp) lines.push(b.icp);
  }
  return (
    <footer id={id} className="js-block js-footer">
      <div className="js-inner js-footer-body">
        {(p.links || []).length > 0 && (
          <nav className="js-footer-links">
            {(p.links || []).map((l, i) => <A key={i} link={l.link} className="js-footer-link">{l.label}</A>)}
          </nav>
        )}
        {(p.text || lines.length > 0) && (
          <div className="js-footer-text">
            {p.text && <span>{p.text}</span>}
            {lines.map((s, i) => <span key={i} className="js-footer-brand">{s}</span>)}
          </div>
        )}
      </div>
    </footer>
  );
}

// ---------------------------------------------------------------------------
// 区块标题（features / list / steps / gallery / faq / stats 共用）
// ---------------------------------------------------------------------------
function Header({ title, subtitle }) {
  if (!title && !subtitle) return null;
  return (
    <div className="js-head">
      {title && <h2 className="js-h2">{title}</h2>}
      {subtitle && <p className="js-sub">{subtitle}</p>}
    </div>
  );
}

/** 类型 → 组件（新增区块在此登记） */
export const BLOCK_COMPONENTS = {
  hero: Hero,
  textImage: TextImage,
  features: Features,
  list: List,
  steps: Steps,
  gallery: Gallery,
  faq: Faq,
  stats: Stats,
  cta: Cta,
  richText: RichText,
  footer: Footer,
};
