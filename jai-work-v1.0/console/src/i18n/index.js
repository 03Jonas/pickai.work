/**
 * JAI-work 业务中台 · 多语言（中文/English/ไทย）
 * 零依赖字典 + useSyncExternalStore 订阅；选择持久化 localStorage（jai_console_lang），默认中文。
 * 用法：const t = useT();  t('login_btn')  /  t('pager_info', { from: 1, to: 10, n: 50 })
 * 字典按语言拆分在 ./zh.js ./en.js ./th.js（同目录），三语 key 必须一致——
 * 用 QA/jai-work-v1.0/tools/check-i18n.mjs 校验。
 */
import { useSyncExternalStore } from 'react';
import zh from './zh';
import en from './en';
import th from './th';

export const LANGS = [
  { code: 'zh', label: '中文' },
  { code: 'en', label: 'English' },
  { code: 'th', label: 'ไทย' },
];

const DICTS = { zh, en, th };

const KEY = 'jai_console_lang';
let current = localStorage.getItem(KEY) || 'zh';
if (!DICTS[current]) current = 'zh';

const subs = new Set();
export function getLang() { return current; }
export function setLang(l) {
  if (!DICTS[l] || l === current) return;
  current = l;
  try { localStorage.setItem(KEY, l); } catch { /* ignore */ }
  subs.forEach((f) => f());
}
function subscribe(fn) { subs.add(fn); return () => subs.delete(fn); }

/** 订阅当前语言（语言切换时触发重渲染） */
export function useLang() { return useSyncExternalStore(subscribe, getLang); }

/** 翻译函数：先当前语言，缺 key 回退中文，再回退 key 本身 */
export function useT() {
  const lang = useLang();
  return (key, vars) => {
    let s = DICTS[lang]?.[key] ?? DICTS.zh[key] ?? key;
    if (vars) Object.keys(vars).forEach((k) => { s = s.replace(`{${k}}`, vars[k]); });
    return s;
  };
}

/** 非 Hook 版翻译（api.js 等非组件场景；无语言订阅，切换语言前已创建的字符串不回溯） */
export function tRaw(key, vars) {
  let s = DICTS[current]?.[key] ?? DICTS.zh[key] ?? key;
  if (vars) Object.keys(vars).forEach((k) => { s = s.replace(`{${k}}`, vars[k]); });
  return s;
}
