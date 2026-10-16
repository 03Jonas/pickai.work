/**
 * pickai.work V2.0 终端管理平台 · 多语言
 * 机制（订阅 / 回退 / 占位符 / registerI18n 单例）在公共层 @shared/i18n；
 * 本文件只做「注入本端字典 + 注册实例」。
 *
 * 语言范围：终端平台**只做中/英**（自用管理端，不做 v1.0 那套五语）——
 * 结构保持与 v1.0 一致，将来要加语言只需补字典文件并在 LANGS 里加一项。
 */
import { createI18n, registerI18n } from '@shared/i18n';
import zh from './zh';
import en from './en';

const LANGS = [
  { code: 'zh', label: '中文' },
  { code: 'en', label: 'English' },
];

const instance = createI18n({
  storageKey: 'jai_term_lang',
  dicts: { zh, en },
  langs: LANGS,
});

// 注册到公共层单例：shared/ 内的组件（ConfirmDialog / ErrorPage 等）据此拿到 t
registerI18n(instance);

export const { getLang, setLang, useLang, useT, tRaw } = instance;
