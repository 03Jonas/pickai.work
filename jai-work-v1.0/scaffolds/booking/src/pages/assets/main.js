/**
 * JAI-work · 预约站脚手架 · JS 交互
 * 三页共用脚本：
 * 1. 汉堡菜单（≤720px）
 * 2. FAQ 折叠
 * 3. 预约表单（服务/日期/时段选择 + 校验 + 跳 thanks.html）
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

  // ---- 预约表单 ----
  function initForm() {
    const form = document.getElementById('leadForm');
    if (!form) return;
    const service = form.querySelector('#f-service');
    const date = form.querySelector('#f-date');
    const name = form.querySelector('#f-name');
    const phone = form.querySelector('#f-phone');
    const msg = form.querySelector('#f-msg');
    const agree = form.querySelector('#f-agree');
    const slotGrid = form.querySelector('#slotGrid');
    let pickedSlot = '';

    // 日期下限 = 今天（不可约过去）
    if (date) {
      const d = new Date();
      const iso = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
      date.min = iso;
    }

    // 时间段单选
    if (slotGrid) {
      slotGrid.addEventListener('click', function (e) {
        const btn = e.target.closest('.slot-btn');
        if (!btn) return;
        slotGrid.querySelectorAll('.slot-btn').forEach(function (b) { b.classList.remove('active'); });
        btn.classList.add('active');
        pickedSlot = btn.getAttribute('data-slot') || '';
        const err = form.querySelector('.form-error[data-for="slot"]');
        if (err) err.textContent = '';
      });
    }

    function setError(input, msgText) {
      const err = form.querySelector('.form-error[data-for="' + input.id + '"]');
      if (err) err.textContent = msgText || '';
      if (input.classList) input.classList.toggle('invalid', !!msgText);
    }

    form.addEventListener('submit', function (e) {
      e.preventDefault();

      // 校验
      let ok = true;
      if (!service.value) { setError(service, '请选择服务项目'); ok = false; } else { setError(service, ''); }
      if (!date.value) { setError(date, '请选择日期'); ok = false; } else if (date.min && date.value < date.min) { setError(date, '不能预约过去的日期'); ok = false; } else { setError(date, ''); }
      if (!pickedSlot) {
        const slotErr = form.querySelector('.form-error[data-for="slot"]');
        if (slotErr) slotErr.textContent = '请选择时间段';
        ok = false;
      }
      if (!name.value.trim()) { setError(name, '请输入姓名'); ok = false; } else { setError(name, ''); }
      if (!/^1\d{10}$/.test(phone.value.trim())) { setError(phone, '请输入正确的 11 位手机号'); ok = false; } else { setError(phone, ''); }
      if (!agree.checked) { ok = false; alert('请先同意预约条款'); }
      if (!ok) return;

      // MVP：暂存 localStorage（未来接后端/第三方日历/短信通知）
      try {
        localStorage.setItem('jai_booking', JSON.stringify({
          service: service.value,
          date: date.value,
          slot: pickedSlot,
          name: name.value.trim(),
          phone: phone.value.trim(),
          message: msg ? msg.value.trim() : '',
          at: new Date().toISOString(),
        }));
      } catch (_) { /* 隐私模式可能写不进去，忽略 */ }

      // 跳到成功页（无后端时最稳的反馈方式）
      window.location.href = 'thanks.html';
    });

    // 实时清错
    [service, date, name, phone].forEach(function (i) {
      if (!i) return;
      i.addEventListener('input', function () { setError(i, ''); });
      i.addEventListener('change', function () { setError(i, ''); });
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
