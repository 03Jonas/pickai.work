/**
 * JAI-work 业务中台 · 多语言（中文/English/ไทย）
 * 零依赖字典 + useSyncExternalStore 订阅；选择持久化 localStorage（jai_console_lang），默认中文。
 * 用法：const t = useT();  t('login_btn')
 */
import { useSyncExternalStore } from 'react';

const KEY = 'jai_console_lang';

export const LANGS = [
  { code: 'zh', label: '中文' },
  { code: 'en', label: 'English' },
  { code: 'th', label: 'ไทย' },
];

const DICTS = {
  zh: {
    username: '用户名',
    password: '密码',
    captcha: '图形验证码',
    captcha_ph: '不区分大小写',
    captcha_refresh: '看不清？点击刷新',
    login_btn: '登录',
    group_ops: '运营管理',
    group_sys: '系统管理',
    menu_stats: '用量统计',
    menu_tasks: '任务总览',
    menu_users: '用户管理',
    menu_invites: '邀请码',
    menu_models: '模型管理',
    menu_words: '敏感词库',
    menu_templates: '模板库',
    menu_accounts: '账号管理',
    menu_brand: '品牌管理',
    sidebar_sub: '业务中台',
    console_entry: '用户端',
    logout: '退出登录',
    theme_to_dark: '切换到深夜模式',
    theme_to_light: '切换到正常模式',
    theme_dark_label: '深夜模式',
    theme_light_label: '正常模式',
    lang_title: '切换语言',
    default_sub: '平台运营管理 · 共管 {n} 个任务',
    per_page: '每页',
    pager_info: '第 {from}-{to} 条，共 {n} 条',
  },
  en: {
    username: 'Username',
    password: 'Password',
    captcha: 'Captcha',
    captcha_ph: 'Case-insensitive',
    captcha_refresh: 'Unclear? Click to refresh',
    login_btn: 'Sign in',
    group_ops: 'Operations',
    group_sys: 'System',
    menu_stats: 'Usage',
    menu_tasks: 'Tasks',
    menu_users: 'Users',
    menu_invites: 'Invites',
    menu_models: 'Models',
    menu_words: 'Sensitive words',
    menu_templates: 'Templates',
    menu_accounts: 'Accounts',
    menu_brand: 'Branding',
    sidebar_sub: 'Business console',
    console_entry: 'User app',
    logout: 'Sign out',
    theme_to_dark: 'Switch to dark mode',
    theme_to_light: 'Switch to light mode',
    theme_dark_label: 'Dark mode',
    theme_light_label: 'Light mode',
    lang_title: 'Language',
    default_sub: 'Platform operations · {n} tasks in total',
    per_page: 'Per page',
    pager_info: '{from}-{to} of {n}',
  },
  th: {
    username: 'ชื่อผู้ใช้',
    password: 'รหัสผ่าน',
    captcha: 'รหัสยืนยันภาพ',
    captcha_ph: 'ไม่สนใจตัวพิมพ์ใหญ่-เล็ก',
    captcha_refresh: 'มองไม่ชัด? คลิกเพื่อรีเฟรช',
    login_btn: 'เข้าสู่ระบบ',
    group_ops: 'การดำเนินงาน',
    group_sys: 'ระบบ',
    menu_stats: 'สถิติการใช้งาน',
    menu_tasks: 'ภาพรวมงาน',
    menu_users: 'ผู้ใช้',
    menu_invites: 'รหัสเชิญ',
    menu_models: 'โมเดล',
    menu_words: 'คำต้องห้าม',
    menu_templates: 'เทมเพลต',
    menu_accounts: 'จัดการบัญชี',
    menu_brand: 'แบรนด์',
    sidebar_sub: 'คอนโซลธุรกิจ',
    console_entry: 'แอปผู้ใช้',
    logout: 'ออกจากระบบ',
    theme_to_dark: 'สลับเป็นโหมดกลางคืน',
    theme_to_light: 'สลับเป็นโหมดปกติ',
    theme_dark_label: 'โหมดกลางคืน',
    theme_light_label: 'โหมดปกติ',
    lang_title: 'ภาษา',
    default_sub: 'การดำเนินงานแพลตฟอร์ม · รวม {n} งาน',
    per_page: 'ต่อหน้า',
    pager_info: '{from}-{to} จาก {n}',
  },
};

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
