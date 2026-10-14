# tools · 归档（一次性脚本，不可复跑）

> **【文档状态】归档** · 归档于 2026-10-02 ｜ **2026-10-14 批量补归档**

本目录收纳**一次性补丁/初始化脚本**：功能早已落进源码，脚本本身**不可复跑**（多为字符串批量替换，或硬编码了旧机路径），留着只会误导后来人「照着跑一遍」。

> **2026-10-14 目录按职责平铺时批量补归档**（共 72 个脚本）：
> - `QA/tools/` 下带日期后缀的 `*-2026xxxx.cjs`（`add-*` / `fix-*` / `patch-*` / `update-*`）—— 历史一次性补丁
> - `QA/tools/add-support-agent-0X-*.cjs`（9 个）—— 客服智能体功能的一次性注入脚本
> - `QA/` 根下的 `verify-*-2026xxxx.cjs`（9 个）—— 当时的一次性验证脚本
>
> 它们内部引用的路径（`jai-work-v1.0/...`）是**当时的历史原貌**，**不要照着跑**；查历史用 `git log -p`。

## 归档清单与背景

| 脚本 | 背景 | 为什么不能复跑 |
|---|---|---|
| `add-editor-ai-optimize-*.cjs`、`add-optimize-workflow-*.cjs`、`fix-optimize-*.cjs` | 工作流配置 AI 优化（编辑器弹窗 + 接口 + i18n + 对话框位置修正） | 批量字符串替换，源码已改完；再跑会重复插入 |
| `add-i18n-optimize-*.cjs` | 上述功能的 i18n 三语补键 | 同上 |
| `add-internal-beta-group-*.cjs`、`new-workflow-default-audience-*.cjs` | 内部试用分组 + 工作流默认可见范围 | 功能已由 B15 用户分组/授权承接 |
| `patch-app-iterate-hint-*.cjs`、`patch-iterate-context-*.cjs`、`patch-iterate-file-*.cjs` | 迭代（A11/C7）交互与上下文增强 | 源码已含最终形态 |
| `patch-task-type-mode-*.cjs` | 任务类型/模式字段调整 | 同上 |
| `setup-iterate-mode.cjs` | 往 DB 建 `iterate` 工作流并填 4 段提示词 | **硬编码旧机路径 `E:/WorkBuddy/...`**，换机即失效；功能已实现，改用中台手工建（见 `docs/.../12-继续迭代/…md`） |
| `i18n-audit.cjs` | 一次性 i18n 体检（值未翻译 / 硬编码中文） | 常规体检用上级目录的 `check-i18n.mjs` 即可 |

## 上级目录保留的正式工具（可复跑）

| 工具 | 用途 |
|---|---|
| `check-i18n.mjs` | 五语 key 一致性硬规范校验（**四类**：语法 / key 对齐 / 重复 key / 占位符；改完 i18n 必跑） |
| `scan-undefined-refs.mjs` | 未定义引用扫描（剥离字符串/模板字面量，防类型描述假阳性） |
| `scan-i18n-keys.mjs` | `t()` 用了但未定义的 key 扫描 |
| `i18n-ref-scan.cjs` | i18n 引用扫描（辅助） |
| `pre-commit.sh` | 提交前自动检查钩子（安装到 `.git/hooks/pre-commit`） |

> 归档脚本若要查历史，改用 `git log -p -- QA/tools/` 追溯，**不要执行归档文件**。
