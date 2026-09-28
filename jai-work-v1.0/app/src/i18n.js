/**
 * JAI-work 用户端 · 多语言（中文/English/ไทย）
 * 零依赖字典 + useSyncExternalStore 订阅；选择持久化 localStorage（jai_app_lang），默认中文。
 * 用法：const t = useT();  t('login_btn')
 */
import { useSyncExternalStore } from 'react';

const KEY = 'jai_app_lang';

export const LANGS = [
  { code: 'zh', label: '中文' },
  { code: 'en', label: 'English' },
  { code: 'th', label: 'ไทย' },
];

const DICTS = {
  zh: {
    tab_login: '登录',
    tab_register: '邀请码注册',
    username_or_email: '用户名或邮箱',
    username_or_email_ph: '注册时的用户名或邮箱均可',
    username: '用户名',
    email: '邮箱',
    email_invalid: '请先填写正确的邮箱地址',
    send_code: '发送验证码',
    resend_in: '{s}s 后重发',
    email_code: '邮箱验证码',
    code_sent: '验证码已发送，请查收邮箱',
    dev_code_hint: '开发模式（未配置邮件服务），验证码：{code}',
    password: '密码',
    password_reg: '密码（至少 6 位）',
    captcha: '图形验证码',
    captcha_ph: '不区分大小写',
    captcha_refresh: '看不清？点击刷新',
    invite_code: '邀请码',
    login_btn: '登录',
    register_btn: '注册并登录',
    login_hint: '登录后才能创建应用，项目会保存在「我的应用」随时回来查看',
    register_hint: '注册需邀请码 + 邮箱验证码；注册后需绑定 API Key 才能开始创建应用',
    my_apps: '我的应用',
    logout: '退出登录',
    bind_api_key: '绑定 API Key',
    api_key_bound: '已绑定',
    theme_to_dark: '切换到深夜模式',
    theme_to_light: '切换到正常模式',
    lang_title: '切换语言',
    new_project: '新项目',
    step1: '告诉我你想做什么',
    step2: '和 AI 理清需求',
    step3: '确认需求摘要',
    step4: '查看需求书并确认',
    step5: '自动开发交付',
  },
  en: {
    tab_login: 'Sign in',
    tab_register: 'Invite sign-up',
    username_or_email: 'Username or email',
    username_or_email_ph: 'Either from your registration',
    username: 'Username',
    email: 'Email',
    email_invalid: 'Please enter a valid email address first',
    send_code: 'Send code',
    resend_in: 'Resend in {s}s',
    email_code: 'Email code',
    code_sent: 'Code sent, please check your inbox',
    dev_code_hint: 'Dev mode (no mail service), code: {code}',
    password: 'Password',
    password_reg: 'Password (min 6 chars)',
    captcha: 'Captcha',
    captcha_ph: 'Case-insensitive',
    captcha_refresh: "Unclear? Click to refresh",
    invite_code: 'Invite code',
    login_btn: 'Sign in',
    register_btn: 'Register & sign in',
    login_hint: 'Sign in to create apps. Projects are saved in "My apps" and always within reach.',
    register_hint: 'Sign-up needs an invite code + email code; bind an API Key afterwards to start creating apps.',
    my_apps: 'My apps',
    logout: 'Sign out',
    bind_api_key: 'Bind API Key',
    api_key_bound: 'Bound',
    theme_to_dark: 'Switch to dark mode',
    theme_to_light: 'Switch to light mode',
    lang_title: 'Language',
    new_project: 'New project',
    step1: 'Tell us what to build',
    step2: 'Clarify needs with AI',
    step3: 'Confirm the summary',
    step4: 'Review & confirm PRD',
    step5: 'Auto build & deliver',
  },
  th: {
    tab_login: 'เข้าสู่ระบบ',
    tab_register: 'สมัครด้วยรหัสเชิญ',
    username_or_email: 'ชื่อผู้ใช้หรืออีเมล',
    username_or_email_ph: 'ใช้ชื่อผู้ใช้หรืออีเมลที่สมัครไว้ได้',
    username: 'ชื่อผู้ใช้',
    email: 'อีเมล',
    email_invalid: 'กรุณากรอกอีเมลให้ถูกต้องก่อน',
    send_code: 'ส่งรหัส',
    resend_in: 'ส่งใหม่ใน {s}s',
    email_code: 'รหัสยืนยันอีเมล',
    code_sent: 'ส่งรหัสแล้ว กรุณาตรวจสอบอีเมล',
    dev_code_hint: 'โหมดพัฒนา (ยังไม่ตั้งค่าเมล) รหัส: {code}',
    password: 'รหัสผ่าน',
    password_reg: 'รหัสผ่าน (อย่างน้อย 6 ตัว)',
    captcha: 'รหัสยืนยันภาพ',
    captcha_ph: 'ไม่สนใจตัวพิมพ์ใหญ่-เล็ก',
    captcha_refresh: 'มองไม่ชัด? คลิกเพื่อรีเฟรช',
    invite_code: 'รหัสเชิญ',
    login_btn: 'เข้าสู่ระบบ',
    register_btn: 'สมัครและเข้าสู่ระบบ',
    login_hint: 'เข้าสู่ระบบเพื่อสร้างแอป โปรเจกต์จะถูกบันทึกไว้ใน "แอปของฉัน"',
    register_hint: 'สมัครต้องใช้รหัสเชิญ + รหัสยืนยันอีเมล หลังสมัครต้องผูก API Key จึงจะเริ่มสร้างแอปได้',
    my_apps: 'แอปของฉัน',
    logout: 'ออกจากระบบ',
    bind_api_key: 'ผูก API Key',
    api_key_bound: 'ผูกแล้ว',
    theme_to_dark: 'สลับเป็นโหมดกลางคืน',
    theme_to_light: 'สลับเป็นโหมดปกติ',
    lang_title: 'ภาษา',
    new_project: 'โปรเจกต์ใหม่',
    step1: 'บอกว่าต้องการสร้างอะไร',
    step2: 'เคลียร์ความต้องการกับ AI',
    step3: 'ยืนยันสรุปความต้องการ',
    step4: 'ตรวจและยืนยัน PRD',
    step5: 'สร้างและส่งมอบอัตโนมัติ',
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
