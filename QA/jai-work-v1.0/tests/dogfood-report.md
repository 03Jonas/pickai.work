# S1.3-E · 平台官网 dogfooding 验收报告

> 用平台自己的完整管线（HTTP 对话 API → C2 PRD 锁定 → C3 build → TESTING → PACKAGING 真 zip）生成「JAI-work 平台官网」静态站，端到端验证。

**测试脚本**：`QA/jai-work-v1.0/tests/dogfood-site.test.js`（HTTP 级，依赖 dev server 5175）
**验收日期**：2026-09-03
**站点名**：「JAI-work 平台官网」
**类型**：`site`（公司官网模板 `company_site`）
**管线耗时**：约 4-5 秒（对话 + PRD + build + test + package + accept）

## 1. 对话流程（HTTP /api/session + /api/chat 循环）

site 场景 18 题（C1 规则版 mock 出题）：

| # | 题 | 答 | 含义 |
|---|---|---|---|
| 1 | F1 主要用途 | `display` | 给顾客/客户看 |
| 2 | F2 核心功能（site） | `showcase + lead` | 展示介绍 + 收集联系方式 |
| 3 | F3 页面清单（site） | `main/about/service/contact` | 首页/关于/服务/联系 |
| 4 | F4 内容谁来填 | `provide_once` | 我提供材料放上去 |
| 5 | F5 交互程度 | `display` | 主要给人看 |
| 6 | F6 收集访客信息 | `yes` | 联系方式表单 |
| 7 | F7 被搜索到 | `yes` | 基础 SEO |
| 8 | U1 目标使用者 | `public` | 公众浏览 |
| 9 | U2 规模 | `medium` | 几百人 |
| 10 | U3 水平 | `normal` | 一般 |
| 11 | U4 设备 | `both` | 都要（手机优先） |
| 12 | U5 风格 | `simple` | 简洁商务（→ C3 落 business 深蓝 #1E40AF） |
| 13 | COLOR 主色调 | `(跳过)` | optional 自由输入留空 |
| 14 | T1 部署位置 | `self_hosted` | 私有化部署（平台差异化卖点） |
| 15 | T2 敏感数据 | `contact` | 有客户联系方式 |
| 16 | T3 登录需求 | `no` | 无需登录 |
| 17 | T4 时间预期 | `month` | 一个月内 |
| 18 | T5 域名/服务器 | `none` | 都没有（交付给清单） |

收敛：`kind=done`，返回 `answerJson` 结构完整。

## 2. C2 PRD 生成（HTTP /api/prd）

- 校验通过：`prd.project.type='site'`
- 骨架页面：`P10:首页 / P11:关于页 / P12:服务/产品页 / P13:联系页`（4 个，符合 C2 site PAGE_DEFS）
- 特性：site.hero + site.form(lead) + site.seo + about/service/contact 页面隐含 feature
- 数据模型：`sys_config + site_config + form_submit`（F6=yes；F4=provide_once 不生成 page_content/admin_account，纯静态）

## 3. PRD 确认锁定（HTTP /api/prd/confirm）

`m7.confirm` 锁定成功：状态 `L_PRD_CONFIRMED` 版本 `vv1.0.*`

## 4. Build 管线（HTTP /api/build → /api/build/:id 轮询）

| 阶段 | 状态 | 备注 |
|---|---|---|
| 开发中 BUILDING | done | C3 选脚手架 site/ → 注入占位符 + 启沙箱 |
| 测试中 TESTING | done | 4 条测试全过（home 200 / about 200 / styles 200 / home 含站名） |
| 打包中 PACKAGING | done | 真 zip 产物（PowerShell Compress-Archive） |
| 待验收 READY_FOR_REVIEW | done | 进入终态可验收 |

预览 URL：`http://localhost:3001`；交付包路径：`%TEMP%\jai-gen\t_<id>_package.zip`

## 5. 验收核心断言（回归 S1.3-E 暴露 bug）

**关键发现**：C3 的 `pickPages` 旧 pageMap 只认 `home/about/service/contact` 页面名，**不认 C2 输出的骨架 ID `P10-P13`**；且 site 脚手架 5 页（含 activity.html）与 C2 site 骨架 4 页（无 activity）历史错位——若按 prd.pages 裁剪会丢 service 页 + 导航"动态"链接 404。

**修复**：`engines/c3-build/src/index.js pickPages` 改为
- `site` 固定 5 页（`home/about/service/contact/activity`，与脚手架导航自洽）
- `content` 仍固定 3 页 / `form` 仍固定 3 页
- 消除旧的 pageMap 裁剪死代码（与"脚手架结构固定"哲学统一）

**dogfooding 测试断言**：
- C3 产出 5 页：home / about / service / contact / activity
- 5 页 HTTP 200 全部可达
- 站名「JAI-work 平台官网」已注入 home.html 与 DEPLOY.md
- 无 `{{xxx}}` 占位符残留
- business 风格 token `#1E40AF`（深蓝）已注入 styles.css
- 验收 4 条测试全过

## 6. zip 解压校验（PowerShell Expand-Archive）

zip 内含 8 个关键文件：

| 文件 | 验证 |
|---|---|
| `src/pages/home.html` | OK |
| `src/pages/about.html` | OK |
| `src/pages/service.html` | OK（修复前会丢） |
| `src/pages/contact.html` | OK |
| `src/pages/activity.html` | OK（导航不再死链） |
| `src/pages/assets/styles.css` | OK |
| `DEPLOY.md` | OK 含项目名 + 测试报告 |
| `README.md` | OK |

## 7. 浏览器视觉验收（full-page 截图）

| 页面 | 截图 | 视觉检查 |
|---|---|---|
| 首页 | `screenshots/dogfood-site-home.png` | OK 导航 5 链接 + Hero「专业·可信赖」+ 4 特色卡片 + 数据条 + CTA Band + 页脚 |
| 关于 | `screenshots/dogfood-site-about.png` | OK 团队故事 + 发展历程 + 核心团队 3 人 + CTA |
| 服务 | `screenshots/dogfood-site-service.png` | OK 服务卡片（咨询服务/方案设计 等） + 价格 + CTA |
| 动态 | `screenshots/dogfood-site-activity.png` | OK 最新动态列表（活动/资讯/故事） |
| 联系 | `screenshots/dogfood-site-contact.png` | OK 留言表单（姓名* + 提交留言按钮） |

**配色**：business 深蓝 `#1E40AF` + 浅蓝 `#3B82F6`（U5=simple 落地到 business preset）
**字体**：Source Han Sans SC / PingFang SC
**占位符**：5 页全部零残留

## 8. 验收结论

| 维度 | 结果 |
|---|---|
| HTTP 对话 API 跑通 | OK site 场景 18 题全过 |
| C2 PRD 锁定 | OK |
| C3 build 5 页（修复后） | OK |
| TESTING 全过 | OK 4/4 |
| PACKAGING 真 zip | OK |
| 验收 DELIVERED | OK |
| 视觉验收 5 页 | OK 全部 full-page 截图通过 |
| 导航死链 | OK 已修复（activity.html 不再丢失） |

**S1.3-E 官网 dogfooding 全部通过**，同时修复了 dogfooding 暴露的 C2→C3 页面映射 bug（B-107，记录于 BUGS.md）。
