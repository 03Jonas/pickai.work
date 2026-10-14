/**
 * 中台 · 套餐权限（V2.0 套餐下发的能力在前端的落地）
 *
 * 权限来源：实例侧 `/api/admin/agent/status` → `perms`（由 App 注入 Context）：
 *   { managed, packageId, menus: ['stats',...], features: { workflows:['optimize'] }, quotas, usage }
 *
 * 权限模型（三档，与终端套餐一一对应）：
 *   ① 菜单开 / 关 —— 由侧栏收窄（M3 机制）+ 后端 `requireMenu` 保证，前端无需逐页处理
 *   ② **单功能按钮** —— 前端按 `canFeature` 隐藏（本文件的 `PermFeature`）＋ 后端 `requireFeature` 拦截
 *   ③ 数量上限 —— 由后端在新增时校验
 *
 * ⭐ 未挂套餐（managed=false，例如独立部署的实例）→ **一律放行**，界面与从前完全一致。
 *
 * ⚠️ 前端隐藏只是**体验层**：绕过界面直接调接口仍会被后端拦截（server/perms.cjs 统一守卫）。
 */
import React, { createContext, useContext } from 'react';

export const PermContext = createContext(null);

export function usePerm() {
  const perms = useContext(PermContext);

  /** ① 菜单是否开通（未挂套餐 → true） */
  const canMenu = (menu) => {
    if (!perms || !perms.managed) return true;
    const list = perms.menus;
    if (!Array.isArray(list)) return true;        // 清单未下发 → 不限制
    return list.includes(menu);
  };

  /** ② 单功能按钮是否开通（未挂套餐 → true；菜单未开也视为关） */
  const canFeature = (menu, feature) => {
    if (!perms || !perms.managed) return true;
    if (!canMenu(menu)) return false;
    const arr = (perms.features || {})[menu];
    return Array.isArray(arr) && arr.includes(feature);
  };

  /** ③ 配额：返回 { limit, usage }；limit=0 表示不限 */
  const quotaOf = (kind) => {
    const row = ((perms && perms.usage) || []).find((x) => x.kind === kind);
    return row || { kind, limit: 0, usage: 0 };
  };

  return { canMenu, canFeature, quotaOf, perms };
}

/** 声明式包裹：单功能按钮无权限 → 不渲染子节点 */
export function PermFeature({ menu, feature, children }) {
  const { canFeature } = usePerm();
  return canFeature(menu, feature) ? children : null;
}
