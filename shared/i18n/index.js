/**
 * pickai.work · 公共层 · i18n 工厂（用户端 / 业务中台共用）
 *
 * 为什么拆成「工厂 + 注册」两段：
 *   字典（zh/en/th/ms/fr）各端自己的，但「当前语言订阅、缺 key 回退、占位符替换」这套机制两端完全一样。
 *   createI18n 产出实例；registerI18n 把实例挂到本模块的单例上 ——
 *   这样 shared/ 里的公共组件（ErrorPage / LangMenu）无需知道自己在哪一端，也能拿到 t。
 *
 * 用法（各端 src/i18n/index.js）：
 *   import { createI18n, registerI18n } from '@shared/i18n';
 *   import zh from './zh'; import en from './en'; import th from './th';
 *   import ms from './ms'; import fr from './fr';
 *   const inst = createI18n({ storageKey: 'jai_app_lang', dicts: { zh, en, th, ms, fr } });
 *   registerI18n(inst);
 *   export const { LANGS, getLang, setLang, useLang, useT, tRaw } = inst;
 *
 * 注意：两端各自打包一份本模块，单例互不干扰（app 里注册的是 app 实例，console 是 console 实例）。
 */
import { useSyncExternalStore } from 'react';

const DEFAULT_LANGS = [
  { code: 'zh', label: '中文' },
  { code: 'en', label: 'English' },
  { code: 'th', label: 'ไทย' },
  { code: 'ms', label: 'Bahasa Melayu' },
  { code: 'fr', label: 'Français' },
];

/**
 * 建 i18n 实例。
 * @param {string} storageKey 语言持久化的 localStorage key（两端不同，如 jai_app_lang）
 * @param {object} dicts      { zh, en, th, ms, fr } 字典
 * @param {Array}  langs      语言清单（默认中/英/泰/马来/法）
 * @param {string} fallback   兜底语言（默认 zh）
 */
export function createI18n({ storageKey, dicts, langs = DEFAULT_LANGS, fallback = 'zh' }) {
  if (!storageKey) throw new Error('[shared/i18n] 缺少 storageKey');
  if (!dicts || !dicts[fallback]) throw new Error(`[shared/i18n] dicts 缺少兜底语言 "${fallback}"`);

  let current = (() => {
    try { return localStorage.getItem(storageKey); } catch { return null; }
  })() || fallback;
  if (!dicts[current]) current = fallback;

  const subs = new Set();
  const getLang = () => current;
  const setLang = (l) => {
    if (!dicts[l] || l === current) return;
    current = l;
    try { localStorage.setItem(storageKey, l); } catch { /* ignore */ }
    subs.forEach((f) => f());
  };
  const subscribe = (fn) => { subs.add(fn); return () => subs.delete(fn); };

  // 翻译：先当前语言，缺 key 回退兜底语言，再回退 key 本身
  const translate = (lang, key, vars) => {
    let s = dicts[lang]?.[key] ?? dicts[fallback][key] ?? key;
    if (vars) Object.keys(vars).forEach((k) => { s = s.replace(`{${k}}`, vars[k]); });
    return s;
  };

  /** 订阅当前语言（语言切换时触发重渲染） */
  const useLang = () => useSyncExternalStore(subscribe, getLang);

  /** 翻译函数 hook */
  const useT = () => {
    const lang = useLang();
    return (key, vars) => translate(lang, key, vars);
  };

  /** 非 Hook 版翻译（api.js / 错误边界等非组件场景；无语言订阅） */
  const tRaw = (key, vars) => translate(current, key, vars);

  return { LANGS: langs, getLang, setLang, useLang, useT, tRaw, dicts, storageKey };
}

// ---- 模块级注册：供 shared/ 内部组件使用 ----
let CURRENT = null;

/** 各端建实例后立刻调用，之后 shared/ 内的组件即可用 useT() */
export function registerI18n(instance) {
  CURRENT = instance;
  return instance;
}

export function getI18n() { return CURRENT; }

export function useT() {
  if (!CURRENT) throw new Error('[shared/i18n] 尚未注册 i18n 实例，请先在 src/i18n/index.js 调用 registerI18n()');
  return CURRENT.useT();
}

export function useLang() {
  if (!CURRENT) throw new Error('[shared/i18n] 尚未注册 i18n 实例');
  return CURRENT.useLang();
}

export function tRaw(key, vars) {
  if (!CURRENT) return key;
  return CURRENT.tRaw(key, vars);
}

// ---- 实例信息访问器（供 LangMenu 等公共组件渲染语言清单）----
export function getLangs() { return CURRENT ? CURRENT.LANGS : []; }
export function getLang() { return CURRENT ? CURRENT.getLang() : 'zh'; }
export function setLang(code) { if (CURRENT) CURRENT.setLang(code); }
