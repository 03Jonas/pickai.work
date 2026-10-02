/**
 * JAI-work 用户端 · 多语言（中文 / English / ไทย / Bahasa Melayu / Français）
 * 机制（订阅 / 回退 / 占位符）在公共层 @shared/i18n；本文件只做「注入本端字典 + 注册实例」。
 * 字典按语言拆分在 ./zh.js ./en.js ./th.js ./ms.js ./fr.js，各语 key 必须一致——
 * 用 QA/jai-work-v1.0/tools/check-i18n.mjs 校验。
 * 用法：const t = useT();  t('login_btn')  /  t('side_min_ago', { n: 5 })
 */
import { createI18n, registerI18n } from '@shared/i18n';
import zh from './zh';
import en from './en';
import th from './th';
import ms from './ms';
import fr from './fr';

const instance = createI18n({
  storageKey: 'jai_app_lang',
  dicts: { zh, en, th, ms, fr },
});

// 注册到公共层单例：shared/ 内的组件（ErrorPage / LangMenu 等）据此拿到 t
registerI18n(instance);

export const { LANGS, getLang, setLang, useLang, useT, tRaw } = instance;
