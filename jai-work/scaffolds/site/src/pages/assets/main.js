// JAI-work · 脚手架 · A 类官网/落地页 交互脚本
// 1) 移动端汉堡菜单 2) 平滑滚动 3) 表单提示 4) 当前页导航高亮
(function () {
  'use strict';

  // 1) 移动端汉堡菜单
  const toggle = document.querySelector('.nav-toggle');
  const links = document.querySelector('.nav-links');
  if (toggle && links) {
    toggle.addEventListener('click', () => {
      const open = links.classList.toggle('open');
      toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
    // 点击链接后收起菜单
    links.querySelectorAll('a').forEach((a) => {
      a.addEventListener('click', () => {
        links.classList.remove('open');
        toggle.setAttribute('aria-expanded', 'false');
      });
    });
  }

  // 2) 平滑滚动到锚点
  document.querySelectorAll('a[href^="#"]').forEach((a) => {
    a.addEventListener('click', (e) => {
      const href = a.getAttribute('href');
      if (href === '#') return;
      const target = document.querySelector(href);
      if (target) {
        e.preventDefault();
        target.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    });
  });

  // 3) 联系表单提交（前端静态拦截，给个友好提示；如需真实提交，配置 form action）
  const form = document.querySelector('form.contact-form');
  if (form) {
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const notice = form.querySelector('.form-notice');
      if (notice) {
        notice.textContent = '已收到你的留言，我们会尽快联系你。';
        notice.style.color = 'var(--color-primary)';
        notice.style.fontSize = '0.95rem';
        notice.style.marginTop = '12px';
      }
      form.reset();
    });
  }

  // 4) 当前页导航高亮（按 URL 路径匹配 href）
  const path = (location.pathname.split('/').pop() || 'index.html').toLowerCase();
  document.querySelectorAll('.nav-links a').forEach((a) => {
    const href = (a.getAttribute('href') || '').toLowerCase();
    if (href === path || (path === '' && href === 'index.html')) {
      a.classList.add('active');
    }
  });

  // 5) 数字递增动画（stats）
  const stats = document.querySelectorAll('.stat-num');
  if (stats.length && 'IntersectionObserver' in window) {
    const animate = (el) => {
      const target = parseFloat(el.getAttribute('data-value') || '0');
      if (isNaN(target)) return;
      const suffix = el.getAttribute('data-suffix') || '';
      const dur = 1100;
      const start = performance.now();
      const tick = (now) => {
        const t = Math.min(1, (now - start) / dur);
        const ease = 1 - Math.pow(1 - t, 3);
        const cur = target * ease;
        el.textContent = (Number.isInteger(target) ? Math.round(cur) : cur.toFixed(1)) + suffix;
        if (t < 1) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    };
    const io = new IntersectionObserver((entries) => {
      entries.forEach((e) => {
        if (e.isIntersecting) { animate(e.target); io.unobserve(e.target); }
      });
    }, { threshold: 0.3 });
    stats.forEach((el) => io.observe(el));
  }
})();
