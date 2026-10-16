/**
 * useBrand · 公共层
 *
 * 两端原先各写一遍：拉 /api/brand → 设置浏览器标签页标题与 favicon。
 * 差异只有「字段前缀（app_ / console_）」与「默认标题」，故参数化。
 *
 * 用法：
 *   const { brand, setBrand } = useBrand({ fetchBrand: api.brand, prefix: 'app', defaultTitle: 'pickai.work' });
 *   // 品牌管理页保存后：setBrand(newSettings)
 */
import { useState, useEffect, useRef } from 'react';

const DEFAULT_LOGO = '/api/uploads/logo.png';

export function useBrand({ fetchBrand, prefix = 'app', defaultTitle = '' }) {
  const [brand, setBrand] = useState({});
  // fetchBrand 通常是 api.brand 这种稳定引用，但用 ref 兜住内联箭头函数，避免 effect 反复触发
  const fetchRef = useRef(fetchBrand);
  fetchRef.current = fetchBrand;

  useEffect(() => {
    let alive = true;
    Promise.resolve()
      .then(() => fetchRef.current())
      // 兼容两种返回：{ settings } 或直接是 settings 对象
      .then((d) => { if (alive) setBrand((d && d.settings) || d || {}); })
      .catch(() => { /* 品牌配置拉不到不影响使用 */ });
    return () => { alive = false; };
  }, []);

  // 品牌生效：浏览器标签页标题 + 图标（favicon 跟随品牌 logo，未配置用内置默认）
  useEffect(() => {
    if (defaultTitle) document.title = brand?.[`${prefix}_browser_title`] || defaultTitle;
    const logo = brand?.[`${prefix}_logo`] || DEFAULT_LOGO;
    let link = document.querySelector('link[rel="icon"]');
    if (!link) {
      link = document.createElement('link');
      link.rel = 'icon';
      document.head.appendChild(link);
    }
    if (link.getAttribute('href') !== logo) link.setAttribute('href', logo);
  }, [brand, prefix, defaultTitle]);

  return { brand, setBrand };
}
