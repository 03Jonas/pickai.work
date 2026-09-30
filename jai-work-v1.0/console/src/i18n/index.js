/**
 * JAI-work 业务中台 · 多语言（中文/English/ไทย）
 * 机制（订阅 / 回退 / 占位符）在公共层 @shared/i18n；本文件只做「注入本端字典 + 注册实例」。
 * 字典按语言拆分在 ./zh.js ./en.js ./th.js（同目录），三语 key 必须一致——
 * 用 QA/jai-work-v1.0/tools/check-i18n.mjs 校验。
 * 用法：const t = useT();  t('login_btn')  /  t('pager_info', { from: 1, to: 10, n: 50 })
 */
import { createI18n, registerI18n } from '@shared/i18n';
import zh from './zh';
import en from './en';
import th from './th';

const instance = createI18n({
  storageKey: 'jai_console_lang',
  dicts: { zh, en, th },
});

// 注册到公共层单例：shared/ 内的组件（ErrorPage / LangMenu 等）据此拿到 t
registerI18n(instance);

export const { LANGS, getLang, setLang, useLang, useT, tRaw } = instance;
