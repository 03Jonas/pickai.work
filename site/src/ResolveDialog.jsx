/**
 * pickai.work 平台官网 · 「输入实例」弹窗（`/u` 用户端 · `/admin` 中台）
 *
 * 为什么是弹窗而不是独立页（用户 2026-10-16 定）：
 *   官网上的登录按钮点下去**不该离开官网**——弹窗输入实例标识/名称，解析后直接跳到该实例，
 *   少一次整页跳转，也不会丢掉官网的上下文。
 *
 * 为什么需要这一步（见 `docs/terminal/01-设计说明/02-对外地址方案（子域名）.md` §2.2 入口方式④）：
 *   平台**没有「平台级公共登录页」** —— 用户端与中台都是**实例内**的概念（每套实例各有自己的
 *   账号体系）。所以官网只能把访客送到「找实例」这一步：输入**实例标识（slug）**或**实例名称**
 *   → 解析出该实例的对外地址 → 跳过去，在**实例自己的域**上登录。
 *
 * ⚠️ 凭证永不跨域：本弹窗**只负责找实例**，绝不收账号密码。
 *    在裸域上直接收密码要么让终端经手实例账号（不该）、要么跨域提交（复杂且破坏安全边界）。
 *
 * 解析由终端完成（`POST /api/term/resolve`，公开只读 + 按 IP 限流）——**前端不拼地址**：
 * 无域名形态下对外端口是 `8443+N`，前端根本拼不出来（与硬规范「实例对外地址一律由后端下发」一致）。
 *
 * 便捷入口：`?k=<slug>`（可配合 `/u` 或 `/admin`）→ 打开即自动进入，便于把某个实例的入口
 * 直接发给客户。⚠️ 代价是该标识会进浏览器历史与访问日志 —— 但 slug 本来就出现在实例域名里，
 * 不算额外泄露。
 */
import React, { useEffect, useRef, useState } from 'react';

const LAST_KEY = 'jai_site_last_instance';
const PRIMARY = '#33CCCC';

const safeGet = (k) => { try { return localStorage.getItem(k) || ''; } catch { return ''; } };
const safeSet = (k, v) => { try { localStorage.setItem(k, v); } catch { /* 隐私模式忽略 */ } };

/** 读 `?k=`（URL 里的便捷入口参数） */
export function paramKey() {
  try {
    return new URLSearchParams(window.location.search).get('k') || '';
  } catch { return ''; }
}

export default function ResolveDialog({ open, target = 'app', brand = {}, onClose, autoKey = '' }) {
  // 登录目标（用户端 / 中台）—— 官网只放**一个「登录」按钮**，目标在弹窗里选
  const [mode, setMode] = useState(target === 'console' ? 'console' : 'app');
  const isConsole = mode === 'console';
  const name = brand.terminal_page_title || 'pickai.work';
  const slogan = brand.terminal_slogan || '';
  const logo = brand.terminal_logo || '';

  const [value, setValue] = useState(() => autoKey || safeGet(LAST_KEY));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const inputRef = useRef(null);
  const autoKeyRef = useRef('');   // 同一个 `autoKey` 只自动进入一次（关闭再打开不重复跳）

  /** 解析并跳转（唯一的出站动作） */
  const go = async (raw) => {
    const v = String(raw == null ? value : raw).trim();
    if (!v) { setErr('请输入实例标识或实例名称'); inputRef.current?.focus(); return; }
    setBusy(true);
    setErr('');
    try {
      const res = await fetch('/api/term/resolve', {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ key: v, target: mode }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.url) {
        // 判据：**只有本接口自己的失败响应才带 `ok: false`**（含文案：未找到 / 重名 / 限流）。
        // 没有该字段 → 说明响应不是本接口给的（典型：终端未升级、路由不存在 → 404「未知接口」）
        // → 报「服务暂不可用」，别误报成「未找到该实例」（会让排查以为是标识输错）。
        setErr(data.ok === false ? data.error : '服务暂不可用，请稍后重试');
        setBusy(false);
        inputRef.current?.focus();
        return;
      }
      safeSet(LAST_KEY, v);
      // 跨域跳转：到**实例自己的域**上完成登录（凭证永不跨域）
      window.location.href = data.url;
    } catch {
      setErr('网络异常，请稍后重试');
      setBusy(false);
    }
  };

  // 打开 / 目标变化时同步（弹窗内仍可自行切换）
  useEffect(() => {
    if (open) setMode(target === 'console' ? 'console' : 'app');
  }, [open, target]);

  // 打开时：重置错误 + 聚焦；`autoKey` 有值则**自动进入**（同一个 key 只跑一次）
  useEffect(() => {
    if (!open) { setBusy(false); return undefined; }
    setErr('');
    setValue(autoKey || safeGet(LAST_KEY));
    if (autoKey && autoKeyRef.current !== autoKey) {
      autoKeyRef.current = autoKey;
      go(autoKey);
      return undefined;
    }
    const id = window.setTimeout(() => inputRef.current?.focus(), 60);
    return () => window.clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, autoKey]);

  // Esc 关闭 + 锁背景滚动
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') onClose && onClose(); };
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div style={S.mask} onClick={(e) => { if (e.target === e.currentTarget) onClose && onClose(); }}>
      <div style={S.card} role="dialog" aria-modal="true" aria-label="登录">
        <button type="button" style={S.close} aria-label="关闭" onClick={() => onClose && onClose()}>×</button>

        {logo
          ? <img src={logo} alt="" style={S.logo} />
          : <div style={{ ...S.dot, background: PRIMARY }} />}

        <h2 style={S.title}>登录</h2>
        {slogan && <p style={S.slogan}>{slogan}</p>}

        {/* 登录目标：用户端 / 中台（官网只有一个「登录」按钮，目标在这里选） */}
        <div style={S.seg} role="tablist">
          <button type="button" role="tab" aria-selected={mode === 'app'}
            style={{ ...S.segBtn, ...(mode === 'app' ? S.segOn : null) }}
            onClick={() => { setMode('app'); setErr(''); }}>
            用户端
          </button>
          <button type="button" role="tab" aria-selected={mode === 'console'}
            style={{ ...S.segBtn, ...(mode === 'console' ? S.segOn : null) }}
            onClick={() => { setMode('console'); setErr(''); }}>
            中台
          </button>
        </div>

        <p style={S.hint}>请输入<b style={{ fontWeight: 600 }}>实例标识</b>或<b style={{ fontWeight: 600 }}>实例名称</b></p>

        <form style={S.form} onSubmit={(e) => { e.preventDefault(); go(); }}>
          <input
            ref={inputRef}
            value={value}
            disabled={busy}
            onChange={(e) => { setValue(e.target.value); if (err) setErr(''); }}
            placeholder="例如 abc12345"
            autoComplete="off"
            spellCheck={false}
            style={{ ...S.input, borderColor: err ? '#FCA5A5' : '#CBD5E1' }}
          />
          <button
            type="submit"
            disabled={busy}
            style={{ ...S.btn, background: PRIMARY, opacity: busy ? 0.72 : 1, cursor: busy ? 'default' : 'pointer' }}
          >
            {busy ? '正在进入…' : '进入'}
          </button>
        </form>

        {err && <div style={S.err}>{err}</div>}

        <p style={S.tip}>实例标识由平台管理员提供</p>

        {name && <p style={S.brand}>{name}</p>}
      </div>
    </div>
  );
}

const FONT = '-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", "Helvetica Neue", Arial, sans-serif';

const S = {
  mask: {
    position: 'fixed', inset: 0, zIndex: 9999, background: 'rgba(15,23,42,0.46)',
    display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20,
    fontFamily: FONT, animation: 'jai-fade .16s ease-out',
  },
  card: {
    position: 'relative', width: '100%', maxWidth: 420, background: '#FFFFFF', border: '1px solid #E2E8F0',
    borderRadius: 16, padding: '34px 30px 24px', boxShadow: '0 18px 50px rgba(15,23,42,0.22)',
    display: 'flex', flexDirection: 'column', alignItems: 'center', textAlign: 'center',
  },
  close: {
    position: 'absolute', top: 10, right: 12, width: 30, height: 30, border: 'none', background: 'none',
    fontSize: 22, lineHeight: '26px', color: '#94A3B8', cursor: 'pointer', fontFamily: 'inherit', borderRadius: 8,
  },
  logo: { height: 38, width: 'auto', marginBottom: 16 },
  dot: { width: 38, height: 38, borderRadius: 12, marginBottom: 16 },
  title: { margin: 0, fontSize: 21, fontWeight: 700, letterSpacing: '-0.2px', color: '#0F172A' },
  slogan: { margin: '8px 0 0', fontSize: 13.5, color: '#64748B' },
  seg: {
    display: 'flex', width: '100%', marginTop: 18, padding: 3, gap: 3,
    background: '#F1F5F9', borderRadius: 10,
  },
  segBtn: {
    flex: 1, height: 34, border: 'none', borderRadius: 8, background: 'transparent', color: '#475569',
    fontSize: 13.5, fontWeight: 600, fontFamily: 'inherit', cursor: 'pointer',
  },
  segOn: { background: '#FFFFFF', color: '#0F172A', boxShadow: '0 1px 3px rgba(15,23,42,0.10)' },
  hint: { margin: '16px 0 10px', fontSize: 13.5, color: '#475569' },
  form: { width: '100%', display: 'flex', gap: 8 },
  input: {
    flex: 1, minWidth: 0, height: 42, padding: '0 13px', fontSize: 14.5,
    border: '1px solid #CBD5E1', borderRadius: 10, outline: 'none', fontFamily: 'inherit',
    color: '#0F172A', background: '#FFFFFF',
  },
  btn: {
    height: 42, padding: '0 20px', border: 'none', borderRadius: 10, color: '#FFFFFF',
    fontSize: 14.5, fontWeight: 600, fontFamily: 'inherit', whiteSpace: 'nowrap',
  },
  err: {
    width: '100%', marginTop: 10, padding: '9px 12px', borderRadius: 10,
    background: '#FEF2F2', border: '1px solid #FECACA', color: '#B91C1C', fontSize: 13, textAlign: 'left',
  },
  tip: { margin: '16px 0 0', fontSize: 12.5, color: '#94A3B8', lineHeight: 1.75 },
  brand: { margin: '14px 0 0', fontSize: 12, color: '#CBD5E1' },
};
