/** 中台账号管理：是否为客服 + 负责的工单类型多选（2026-10-05） */
const fs = require('fs');
const p = 'D:/Work/WorkBuddy/JAI work/jai-work-v1.0/console/src/pages/AccountsPage.jsx';
let s = fs.readFileSync(p, 'utf8');
if (s.includes('isSupport')) { console.log('已改'); process.exit(0); }

// ---------- 1) 工单类型常量（与后端 db.TICKET_TYPES 同源）+ form 字段 ----------
const C1 = "  const [form, setForm] = useState({ username: '', nickname: '', password: '', email: '', permissions: null });";
if (!s.includes(C1)) { console.log('C1 MISSING'); process.exit(1); }
s = s.replace(C1, `  const [form, setForm] = useState({
    username: '', nickname: '', password: '', email: '', permissions: null,
    isSupport: false, supportTypes: TICKET_TYPES.slice(), // 客服默认负责全部类型
  });`);

const C2 = "  const openAdd = () => {\n    setForm({ username: '', nickname: '', password: '', email: '', permissions: null });";
s = s.replace(C2, "  const openAdd = () => {\n    setForm({ username: '', nickname: '', password: '', email: '', permissions: null, isSupport: false, supportTypes: TICKET_TYPES.slice() });");

const C3 = "    setForm({ username: account.username, nickname: account.nickname || '', password: '', permissions: account.menuPermissions });";
s = s.replace(C3, "    setForm({\n      username: account.username, nickname: account.nickname || '', password: '', permissions: account.menuPermissions,\n      isSupport: !!account.isSupport, supportTypes: account.supportTypes ? account.supportTypes.slice() : TICKET_TYPES.slice(),\n    });");

// ---------- 2) 提交带上客服字段 ----------
const C4 = `        await api.createAccount({
          username: form.username.trim(), nickname: form.nickname.trim(),
          password: form.password, email: form.email.trim(), permissions: form.permissions,
        });`;
if (!s.includes(C4)) { console.log('C4 MISSING'); process.exit(1); }
s = s.replace(C4, `        await api.createAccount({
          username: form.username.trim(), nickname: form.nickname.trim(),
          password: form.password, email: form.email.trim(), permissions: form.permissions,
          isSupport: form.isSupport, supportTypes: form.supportTypes,
        });`);

const C5 = "        const payload = { nickname: form.nickname.trim(), permissions: form.permissions };";
if (!s.includes(C5)) { console.log('C5 MISSING'); process.exit(1); }
s = s.replace(C5, "        const payload = { nickname: form.nickname.trim(), permissions: form.permissions, isSupport: form.isSupport, supportTypes: form.supportTypes };");

// ---------- 3) 常量定义 ----------
const C6 = "export default function AccountsPage";
if (!s.includes(C6)) { console.log('C6 MISSING'); process.exit(1); }
s = s.replace(C6, `// 工单类型（与后端 db.TICKET_TYPES 同源；label 走 i18n tk_type_*）
const TICKET_TYPES = ['suggestion', 'workflow', 'bug', 'other'];

export default function AccountsPage`);

fs.writeFileSync(p, s);
console.log('AccountsPage 逻辑 patched');
