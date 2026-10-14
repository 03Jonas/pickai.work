# 归档：脚手架（scaffolds）模板机制相关用例

**归档日期**：2026-10-02
**原因**：脚手架模板机制已彻底移除。

## 背景

原产物生成有两条路径：

1. **c3-build（脚手架拷贝）**：按模式选 `scaffolds/<type>/` 目录 → 拷贝成站点 → 注入文案与配色；
2. **c5-generate（LLM 生成）**：由 LLM 按 PRD 直接产出代码。

2026-09-30 已定案「**产物只走 LLM 一条路**」，脚手架的价值（页面清单 + 区块结构 + 文案风格）
被抽成**结构摘要**写入内置 Skill（`server/builtin-skills.cjs`）。

2026-10-02 用户进一步要求：**彻底移除脚手架机制**，使生成不再受预设模板约束风格与目录结构；
代码规范与结构参考统一由 **Skill（领域知识包）+ 知识库（参考资料）** 提供。

## 归档清单

| 用例 | 原依赖 | 归档原因 |
|---|---|---|
| `c3-build.test.js` | `c3.build()` 拷贝 scaffolds | 脚手架路径已移除 |
| `c3-booking.test.js` | 同上 + `COPY_TEMPLATES.booking` | 同上（`COPY_TEMPLATES` 一并移除） |
| `c3-content.test.js` | 同上 + `COPY_TEMPLATES.content` | 同上 |
| `c3-form.test.js` | 同上 + `COPY_TEMPLATES.form` | 同上 |
| `c6-package.test.js` | 用 `c3.build()` 的产物喂 `runPackage` | 生成源已移除（打包逻辑本身仍有效） |

## 如需恢复验证

- **打包（c6）**：把 `c3.build()` 换成 `c5.generate()` 的产物（或直接构造 `files: [{path, content}]`）
  再喂给 `orch.runPackage()` 即可，打包逻辑未改动。
- **脚手架路径**：不建议恢复 —— 其价值已由内置 Skill 承载，且产物规范已统一由 Skill + 知识库提供。

## 影响面确认

- 主流程 `server/build-orchestrator.cjs` 的 `buildStage` **只调用 `c5.generate()`**，
  c3 的 `build()` 在主流程中**零调用**（仅上述测试使用），故移除不影响线上构建。
- c3 模块**保留**：`STYLE_PRESETS` 被 c5 复用（风格配色）、`stopServer` 被 build-orchestrator 复用（沙箱关闭）。
