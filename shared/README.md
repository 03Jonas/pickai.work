# shared · 前端公共层

**三端共用**的前端代码：用户端 `app/`(5175)、业务中台 `console/`(5180)、终端平台 `terminal/`(5181)。
完整清单与使用说明见 → `docs/02-技术方案/20-三端公共组件总览（2026-10-14）.md`。

## 为什么在这里，而不是仓库根的 `common/`

按仓库 `README.md` 的存放边界，根 `common/` 只放**跨版本、跨产品复用的文档模板与配置**；
`shared/` 放的是**跟随代码活着的业务代码**，属于代码层（`jai-work-vX/`）内部，故置于此。

## 目录

```
shared/
├── i18n/         # createI18n 工厂 + registerI18n 单例注册（供本层组件取 t）
├── theme/        # createAppTheme 主题工厂 + createModeStore + MONO_FAMILY
├── api/          # createApiClient 请求层工厂（token 管理 + 统一错误）
├── components/   # 29 个 UI 组件（页面骨架 / 列表零件 / 表单 / 反馈 / 小件）
├── hooks/        # 7 个可复用 hooks（useBrand / useCrudList / useEventStream / useImagePicker …）
├── constants/    # 跨端常量（taskStatus 任务状态模型 / artifactFormats / tickets）
└── utils/        # format（本地时区时间格式化）
```

## 验证方式

改动本层后必须跑（三者都过才算完成）：

1. 三端构建（**串行**，终端 `node_modules` 在本机是指向 console 的 junction）：
   `cd app && npm run build`、`cd console && npm run build`、`cd terminal && npm run build`
2. i18n 与引用检查（脚本已覆盖三端）：
   `node QA/tools/check-i18n.mjs`、`node QA/tools/scan-i18n-keys.mjs`、`node QA/tools/scan-undefined-refs.mjs`
3. 页面巡检：中台 `node QA/tests/console-smoke.cjs`；用户端 `node QA/tests/guest-home-verify.cjs`

> ⚠️ 改过 `vite.config.js` 后，Vite 会重建 `node_modules/.vite` 依赖缓存；
> 若本机安全策略拦截批量删除，把该目录**改名**（而非删除）再启动即可。

## 接入方式

三端 `vite.config.js` 均已配置别名与 dedupe：

```js
resolve: {
  alias: { '@shared': path.resolve(__dirname, '../shared') },
  dedupe: ['react', 'react-dom', '@mui/material', '@mui/icons-material', '@emotion/react', '@emotion/styled'],
}
```

源码保持 ESM / JSX，由 Vite 直接编译，**不引入 npm workspace、不新增任何依赖**。

```js
import FlagIcon from '@shared/components/FlagIcon';
import { useT } from '@shared/i18n';
```

## i18n 的注册约定（重要）

`shared/` 里的组件（如 `ErrorPage`）需要 `t`，但它不该知道自己在哪一端。
约定：**各端 `src/i18n/index.js` 用工厂建实例后，立刻注册到本层单例**。

```js
import { createI18n, registerI18n } from '@shared/i18n';
const inst = createI18n({ storageKey: 'jai_term_lang', dicts: { zh, en } });
registerI18n(inst);
export const { LANGS, getLang, setLang, useLang, useT, tRaw } = inst;
```

三端各打包一份 `shared/i18n`，模块实例互不干扰；页面仍从本端 `../i18n` 导入，**调用方零改动**。

## 边界

- ✅ 放：三端确实共用的组件、hooks、工厂；无业务语义的纯逻辑。
- ❌ 不放：只有一端用的东西（留在 `app/src` / `console/src` / `terminal/src`）；服务端代码（在 `server/`、`term-server/`，CommonJS）。

## 新增公共件必守（详见总览 §六）

1. 取翻译走 `../i18n`（公共层 useT），**禁止**引端内 `../i18n`；
2. 颜色不写死 hex，走 `theme.palette`（三端主色不同）；
3. 不直接依赖端内 api —— 由调用方注入（参考 `BrandForm` 的 `saveBrand` / `uploadImage`）；
4. 抽走导出项前**全仓 grep 引用点**；
5. 改完三端都要 build + 跑三项检查。

## 各端"转发壳"

公共件上提后，各端原文件保留为壳（纯转发 `export { default } from '@shared/…'` 或薄壳注入 api），使**全部调用点零改动**。壳清单见总览 §五。
