/**
 * JAI-work · 表单收集站脚手架 · JS 交互
 * 三页共用脚本：
 * 1. 汉堡菜单（≤720px）
 * 2. FAQ 折叠
 * 3. 表单提交（拦截默认 + 跳 thanks.html）
 */
(function () {
  'use strict';

  // ---- 通用：汉堡菜单 ----
  function initNav() {
    const toggle = document.querySelector('.nav-toggle');
    const links = document.querySelector('.nav-links');
    if (!toggle || !links) return;
    toggle.addEventListener('click', function () {
      const open = links.classList.toggle('open');
      toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
  }

  // ---- FAQ 折叠 ----
  function initFaq() {
    const list = document.getElementById('faqList');
    if (!list) return;
    list.addEventListener('click', function (e) {
      const btn = e.target.closest('.faq-q');
      if (!btn) return;
      const item = btn.parentElement;
      const open = item.classList.toggle('open');
      btn.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
  }

  // ---- 表单提交 ----
  function initForm() {
    const form = document.getElementById('leadForm');
    if (!form) return;
    const name = form.querySelector('#f-name');
    const phone = form.querySelector('#f-phone');
    const email = form.querySelector('#f-email');
    const agree = form.querySelector('#f-agree');

    function setError(input, msg) {
      const err = form.querySelector('.form-error[data-for="' + input.id + '"]');
      if (err) err.textContent = msg || '';
      input.classList.toggle('invalid', !!msg);
    }

    form.addEventListener('submit', function (e) {
      e.preventDefault();

      // 验证
      let ok = true;
      if (!name.value.trim()) { setError(name, '请输入姓名'); ok = false; } else { setError(name, ''); }
      if (!/^1\d{10}$/.test(phone.value.trim())) { setError(phone, '请输入正确的 11 位手机号'); ok = false; } else { setError(phone, ''); }
      if (email.value.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.value.trim())) {
        setError(email, '邮箱格式不正确'); ok = false;
      } else { setError(email, ''); }
      if (!agree.checked) { ok = false; alert('请先同意隐私条款'); }
      if (!ok) return;

      // MVP：暂存 localStorage（未来接 form_submit 后端/第三方）
      try {
        localStorage.setItem('jai_lead_form', JSON.stringify({
          name: name.value.trim(),
          phone: phone.value.trim(),
          email: email.value.trim(),
          message: form.querySelector('#f-msg').value.trim(),
          at: new Date().toISOString(),
        }));
      } catch (_) { /* 隐私模式可能写不进去，忽略 */ }

      // 跳到感谢页（无后端时最稳的反馈方式）
      window.location.href = 'thanks.html';
    });

    // 实时清错
    [name, phone, email].forEach(function (i) {
      if (!i) return;
      i.addEventListener('input', function () { setError(i, ''); });
    });
  }

  // ---- 启动 ----
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', function () {
      initNav(); initFaq(); initForm();
    });
  } else {
    initNav(); initFaq(); initForm();
  }
})();
