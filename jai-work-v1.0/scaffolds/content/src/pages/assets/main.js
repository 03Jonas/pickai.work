/* JAI-work · 脚手架 · B 类信息展示站 交互脚本（三页共用）
 * 按页面 DOM 特征自动分工：home.html 渲染最新列表 / list.html 渲染筛选分页 / detail.html 渲染文章
 */
(function () {
  'use strict';
  var DATA = window.SITE_DATA || { items: [], categories: [] };
  var ITEMS = DATA.items || [];
  var CATS = DATA.categories || [];

  /* ---------- 通用：移动端菜单 ---------- */
  var toggle = document.querySelector('.nav-toggle');
  var navLinks = document.querySelector('.nav-links');
  if (toggle && navLinks) {
    toggle.addEventListener('click', function () {
      var open = navLinks.classList.toggle('open');
      toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
  }

  /* ---------- 工具 ---------- */
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function cateName(key) {
    for (var i = 0; i < CATS.length; i++) if (CATS[i].key === key) return CATS[i].name;
    return '其他';
  }
  function cardHtml(it) {
    return '<a class="content-card" href="detail.html?id=' + esc(it.id) + '">' +
      '<div class="card-cover" style="background:' + esc(it.grad || '#eee') + '">' + esc(it.emoji || '📄') + '</div>' +
      '<div class="card-body">' +
      '<div class="card-tags"><span class="card-cate">' + esc(cateName(it.cate)) + '</span>' +
      '<span class="card-date">' + esc(it.date) + '</span></div>' +
      '<h3>' + esc(it.title) + '</h3>' +
      '<p class="card-summary">' + esc(it.summary) + '</p>' +
      '</div></a>';
  }

  /* ---------- 首页：渲染最新内容（最多 4 条） ---------- */
  var homeList = document.getElementById('latestList');
  if (homeList && ITEMS.length) {
    var catsHtml = '';
    for (var c = 0; c < CATS.length; c++) {
      catsHtml += '<a class="chip" href="list.html?cate=' + esc(CATS[c].key) + '">' + esc(CATS[c].name) + '</a>';
    }
    var catWrap = document.getElementById('homeCats');
    if (catWrap) catWrap.innerHTML = catsHtml;

    var latest = ITEMS.slice(0, 4).map(cardHtml).join('');
    homeList.innerHTML = '<div class="content-grid">' + latest + '</div>';
  }

  /* ---------- 列表页：分类筛选 + 卡片 + 分页 ---------- */
  var listGrid = document.getElementById('listGrid');
  if (listGrid && ITEMS.length) {
    var PAGE_SIZE = 6;
    var params = new URLSearchParams(location.search);
    var curCate = params.get('cate') || 'all';
    var page = parseInt(params.get('page'), 10) || 1;

    // 分类 chips（含"全部"）
    var chips = '<button class="chip' + (curCate === 'all' ? ' on' : '') + '" data-cate="all">全部</button>';
    for (var i = 0; i < CATS.length; i++) {
      chips += '<button class="chip' + (curCate === CATS[i].key ? ' on' : '') + '" data-cate="' + esc(CATS[i].key) + '">' + esc(CATS[i].name) + '</button>';
    }
    var chipBox = document.getElementById('listChips');
    if (chipBox) {
      chipBox.innerHTML = chips;
      chipBox.querySelectorAll('.chip').forEach(function (btn) {
        btn.addEventListener('click', function () {
          location.href = 'list.html?cate=' + esc(btn.dataset.cate);
        });
      });
    }

    var filtered = curCate === 'all' ? ITEMS.slice() : ITEMS.filter(function (it) { return it.cate === curCate; });
    var totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
    if (page > totalPages) page = totalPages;
    var paged = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

    if (!paged.length) {
      listGrid.innerHTML = '<div class="empty-state">该分类下暂无内容，看看其他分类吧。</div>';
    } else {
      listGrid.innerHTML = '<div class="content-grid">' + paged.map(cardHtml).join('') + '</div>';
    }
    var count = document.getElementById('listCount');
    if (count) count.textContent = '共 ' + filtered.length + ' 条内容';

    // 分页
    var pager = document.getElementById('pager');
    if (pager && totalPages > 1) {
      var pg = '';
      if (page > 1) pg += '<button data-page="' + (page - 1) + '">‹</button>';
      for (var p = 1; p <= totalPages; p++) {
        pg += '<button class="' + (p === page ? 'on' : '') + '" data-page="' + p + '">' + p + '</button>';
      }
      if (page < totalPages) pg += '<button data-page="' + (page + 1) + '">›</button>';
      pager.innerHTML = pg;
      pager.querySelectorAll('button').forEach(function (btn) {
        btn.addEventListener('click', function () {
          location.href = 'list.html?cate=' + esc(curCate) + '&page=' + btn.dataset.page;
        });
      });
    }
  }

  /* ---------- 详情页：按 ?id= 渲染文章 + 上一篇/下一篇 ---------- */
  var articleBody = document.getElementById('articleBody');
  if (articleBody) {
    var q = new URLSearchParams(location.search).get('id');
    var found = null, idx = -1;
    for (var j = 0; j < ITEMS.length; j++) {
      if (ITEMS[j].id === q) { found = ITEMS[j]; idx = j; break; }
    }
    if (!found) {
      document.title = '内容不存在 · ' + (DATA.siteName || '');
      articleBody.innerHTML = '<div class="empty-state">内容不存在或已被移除。<br><a href="list.html" class="btn btn-ghost" style="margin-top:16px">返回内容列表</a></div>';
    } else {
      document.title = found.title + ' · ' + (DATA.siteName || '');
      var head = document.getElementById('articleHead');
      if (head) {
        head.innerHTML =
          '<h1>' + esc(found.title) + '</h1>' +
          '<div class="article-meta"><span class="tag">' + esc(cateName(found.cate)) + '</span>' +
          '<span>' + esc(found.date) + '</span></div>' +
          '<div class="article-cover" style="background:' + esc(found.grad) + '">' + esc(found.emoji) + '</div>';
      }
      var paras = (found.body || []).map(function (p) {
        return '<p>' + esc(p) + '</p>';
      }).join('');
      articleBody.innerHTML = '<div class="article-body">' + paras + '</div>';

      // 上一篇 / 下一篇（按数据顺序）
      var pn = document.getElementById('prevNext');
      if (pn) {
        var prev = idx > 0 ? ITEMS[idx - 1] : null;
        var next = idx < ITEMS.length - 1 ? ITEMS[idx + 1] : null;
        pn.innerHTML =
          (prev ? '<a href="detail.html?id=' + esc(prev.id) + '">← 上一篇：' + esc(prev.title) + '</a>' : '<span class="dim">已是第一篇</span>') +
          (next ? '<a href="detail.html?id=' + esc(next.id) + '">下一篇：' + esc(next.title) + ' →</a>' : '<span class="dim">已是最后一篇</span>');
      }
    }
  }
})();
