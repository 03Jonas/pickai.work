# shared · 前端公共层

用户端（`app/`，5175）与业务中台（`console/`，5180）**共用的前端代码**。

## 为什么在这里，而不是仓库根的 `common/`

按仓库 `README.md` 的存放边界，根 `common/` 只放**跨版本、跨产品复用的文档模板与配置**；
`shared/` 放的是**跟随代码活着的业务代码**，属于代码层（`jai-work-vX/`）内部，故置于此。

## 目录

```
shared/
├── i18n/         # createI18n 工厂 + 实例注册（供本层组件取 t）
├── theme/        # createAppTheme 主题工厂（两端只传调色板差异）
├── api/          # createApiClient 请求层工厂（token 管理 + 统一错误）
├── components/   # 纯 UI 组件（FlagIcon / ErrorPage / ErrorBoundary / LangMenu / PushOverlay
│                 #   + ErrorAlert / BusyButton / SendCodeButton / UserAvatar / AutoGrowTextField）
├── constants/    # 跨端常量（taskStatus 任务状态模型 / artifactFormats 产物格式配色）
└── hooks/        # 可复用 hooks（useBrand / usePushTransition / useImagePicker / useCrudList）
```

## 验证方式

改动本层后必须跑（三者都过才算完成）：

1. 两端构建：`cd app && npm run build`、`cd console && npm run build`
2. 中台真浏览器巡检：`node QA/jai-work-v1.0/tests/console-smoke.cjs`（12 个菜单页，抓白屏/运行时异常）
3. 用户端 UI 验证：`node QA/jai-work-v1.0/tests/guest-home-verify.cjs`

> ⚠️ 改过 `vite.config.js` 后，Vite 会重建 `node_modules/.vite` 依赖缓存；
> 若本机安全策略拦截批量删除，把该目录**改名**（而非删除）再启动即可。

## 接入方式

两端 `vite.config.js` 已配置别名：

```js
resolve: { alias: { '@shared': path.resolve(__dirname, '../shared') } }
```

源码保持 ESM / JSX，由 Vite 直接编译，**不引入 npm workspace、不新增任何依赖**。

```js
import FlagIcon from '@shared/components/FlagIcon';
import { useT } from '@shared/i18n';
```

## i18n 的注册约定（重要）

`shared/` 里的组件（如 `ErrorPage`）需要 `t`，但它不该知道自己在 app 还是 console。
约定：**各端 `src/i18n/index.js` 用工厂建实例后，立刻注册到本层单例**。

```js
import { createI18n, registerI18n } from '@shared/i18n';
const inst = createI18n({ storageKey: 'jai_app_lang', dicts: { zh, en, th } });
registerI18n(inst);
export const { LANGS, getLang, setLang, useLang, useT, tRaw } = inst;
```

两端各打包一份 `shared/i18n`，模块实例互不干扰；页面仍从本端 `../i18n` 导入，**调用方零改动**。

## 边界

- ✅ 放：两端确实共用的组件、hooks、工厂；无业务语义的纯逻辑。
- ❌ 不放：只有一端用的东西（留在 `app/src` 或 `console/src`）；服务端代码（在 `server/`，CommonJS）。
