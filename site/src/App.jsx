/**
 * pickai.work 平台官网（`pickai.work`）· 入口
 *
 * 取数（**运行时**，改内容不用重新构建）：
 *   · GET /api/term/site/public   → 终端里「已启用」的那套官网配置
 *   · GET /api/term/brand/public  → 终端品牌公开子集（logo / 版权 / 备案号）
 *
 * 渲染复用 `@shared/site/SiteRenderer`（与终端配置页的预览**同一个组件、同一份 CSS**）
 * → 所见即所得：后台怎么排，线上就怎么显示。
 *
 * 未配置时（终端里还没有启用的设计）→ 显示极简兜底页（品牌 + 两个登录入口），**不留白屏**。
 */
import React, { useEffect, useState } from 'react';
import SiteRenderer from '@shared/site/SiteRenderer';
import ResolveDialog, { paramKey } from './ResolveDialog';

/** 预设入口 → 弹窗目标：`login` = 用户端（**初值**，弹窗内可随时切到中台） */
const PRESET_TARGET = { login: 'app' };

/**
 * 路径分流（**不引路由库** —— 官网就三个页面，产物越小越好）：
 *   `/u`      → 官网首页 + **自动弹出「输入实例」弹窗**（目标 = 用户端）
 *   `/admin`  → 同上（目标 = 中台）
 *   其余      → 官网首页（含 `/`）
 * 由 nginx `try_files … /index.html` 回退到这个 SPA，再由这里分流。
 *
 * ⚠️ `/u`、`/admin` 仍**保留**：既是无 JS / 中键打开的兜底（`<a href>` 原样可用），
 *    也是 `?k=<slug>` 便捷入口的落点。只是**不再渲染整页** —— 改为「首页 + 弹窗」。
 */
function routeOf() {
  const p = String(window.location.pathname || '/').replace(/\/+$/, '').toLowerCase() || '/';
  if (p === '/u') return 'app';
  if (p === '/admin') return 'console';
  return 'home';
}

function setMeta(name, content) {
  if (!content) return;
  let el = document.querySelector(`meta[name="${name}"]`);
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute('name', name);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
}

function setFavicon(href) {
  if (!href) return;
  let el = document.querySelector('link[rel="icon"]');
  if (!el) {
    el = document.createElement('link');
    el.setAttribute('rel', 'icon');
    document.head.appendChild(el);
  }
  el.setAttribute('href', href);
}

/** 兜底页：终端还没启用任何官网设计时的最小呈现 */
function Fallback({ brand, onLogin }) {
  const name = brand.terminal_page_title || 'pickai.work';
  const slogan = brand.terminal_slogan || '中文对话 → 需求定稿 → 自动开发 → 私有化交付';
  const primary = '#33CCCC';
  const btn = { border: 'none', cursor: 'pointer', fontFamily: 'inherit', borderRadius: 12, fontWeight: 600, fontSize: 15 };
  return (
    <div style={{
      minHeight: '100vh', display: 'flex', flexDirection: 'column', alignItems: 'center',
      justifyContent: 'center', gap: 18, background: '#fff', color: '#0F172A', textAlign: 'center', padding: 24,
      fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", Arial, sans-serif',
    }}>
      {brand.terminal_logo
        ? <img src={brand.terminal_logo} alt="" style={{ height: 40 }} />
        : <div style={{ width: 40, height: 40, borderRadius: 12, background: primary }} />}
      <h1 style={{ margin: 0, fontSize: 30, fontWeight: 800 }}>{name}</h1>
      <p style={{ margin: 0, color: '#64748B', fontSize: 15 }}>{slogan}</p>
      <div style={{ display: 'flex', gap: 12, marginTop: 8, flexWrap: 'wrap', justifyContent: 'center' }}>
        <button type="button" onClick={() => onLogin('app')}
          style={{ ...btn, background: primary, color: '#fff', padding: '12px 26px' }}>
          用户端登录
        </button>
        <button type="button" onClick={() => onLogin('console')}
          style={{ ...btn, background: '#fff', border: '1px solid #CBD5E1', color: '#334155', padding: '11px 24px' }}>
          中台登录
        </button>
      </div>
      {(brand.terminal_copyright || brand.terminal_icp) && (
        <div style={{ marginTop: 26, fontSize: 12.5, color: '#94A3B8', display: 'flex', gap: 12, flexWrap: 'wrap', justifyContent: 'center' }}>
          {brand.terminal_copyright && <span>{brand.terminal_copyright}</span>}
          {brand.terminal_icp && <span>{brand.terminal_icp}</span>}
        </div>
      )}
    </div>
  );
}

export default function App() {
  const [state, setState] = useState({ loading: true, site: null, brand: {} });
  // 路径分流只在挂载时算一次：`/u`、`/admin` → **首页 + 自动弹出登录弹窗**（不再是独立页）
  const [entry] = useState(() => {
    const r = routeOf();
    let pid = '';
    try { pid = new URLSearchParams(window.location.search).get('p') || ''; } catch { pid = ''; }
    return { target: r === 'home' ? null : r, key: r === 'home' ? '' : paramKey(), pageId: pid };
  });
  const [dlg, setDlg] = useState(entry.target);

  useEffect(() => {
    let alive = true;
    (async () => {
      // 一套设计 = 官网的一个单页：`?p=<设计id>` → 那一页；否则首页（is_active = 1 那一套）
      const pageUrl = entry.pageId
        ? `/api/term/site/page/${encodeURIComponent(entry.pageId)}`
        : '/api/term/site/public';
      const [site, brand] = await Promise.all([
        fetch(pageUrl, { headers: { accept: 'application/json' } }).then((r) => r.json()).catch(() => null),
        fetch('/api/term/brand/public', { headers: { accept: 'application/json' } }).then((r) => r.json()).catch(() => null),
      ]);
      if (!alive) return;
      setState({
        loading: false,
        site: site && site.config ? site : null,
        brand: (brand && brand.brand) || {},
      });
    })();
    return () => { alive = false; };
  }, []);

  const cfg = state.site ? state.site.config : null;
  const brand = state.brand || {};

  // SEO：按 config.seo 覆盖 title / description / favicon（无静态快照 —— 决策）
  useEffect(() => {
    if (state.loading) return;
    document.title = (cfg && cfg.seo && cfg.seo.title)
      || (state.site && state.site.name)
      || brand.terminal_page_title
      || 'pickai.work';
    if (cfg && cfg.seo) {
      setMeta('description', cfg.seo.description);
      setFavicon(cfg.seo.favicon);
    }
  }, [state.loading, state.site, brand, cfg]);

  if (state.loading) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#fff' }}>
        <div style={{ width: 30, height: 30, borderRadius: 10, background: '#33CCCC' }} />
      </div>
    );
  }

  /**
   * 预设入口（用户端 / 中台登录）→ **开弹窗，不跳页**（返回 true = 已接管，阻止默认跳转）。
   * 其它预设（联系邮箱 / 电话等）→ 返回 false，走原来的默认跳转。
   */
  const onPreset = (key) => {
    const tgt = PRESET_TARGET[key];
    if (!tgt) return false;
    setDlg(tgt);
    return true;
  };

  return (
    <>
      {cfg
        ? (
          <SiteRenderer
            config={cfg}
            mode="live"
            onPreset={onPreset}
            brand={{
              logo: brand.terminal_logo,
              copyright: brand.terminal_copyright,
              icp: brand.terminal_icp,
            }}
          />
        )
        : <Fallback brand={brand} onLogin={setDlg} />}

      {/* 「输入实例」弹窗：只负责找实例，**认证在实例自己的域上完成**（凭证永不跨域）。
          `autoKey` 仅在「由 /u、/admin 路径进入」时给 → 带 `?k=` 即自动进入 */}
      <ResolveDialog
        open={!!dlg}
        target={dlg || 'app'}
        brand={brand}
        autoKey={entry.target === dlg ? entry.key : ''}
        onClose={() => setDlg(null)}
      />
    </>
  );
}
