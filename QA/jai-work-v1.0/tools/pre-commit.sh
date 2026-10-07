#!/usr/bin/env sh
# JAI-work · 提交前自动检查（pre-commit hook）
#
# 为什么需要：项目硬规范要求「提交前三件套」+「改 .jsx 必跑两个扫描」，
# 但此前全靠人工记忆 —— 历史上漏跑扫描导致过白屏（B-128）与 i18n 静默回显 key 名。
# 本钩子把检查自动化，只检查**本次改动**涉及的部分，秒级完成，不影响提交体验。
#
# 安装（在仓库根执行一次）：
#   cp QA/jai-work-v1.0/tools/pre-commit.sh .git/hooks/pre-commit && chmod +x .git/hooks/pre-commit
# 临时跳过（不推荐，除非你已手动跑过检查）：git commit --no-verify

ROOT="$(git rev-parse --show-toplevel)"
cd "$ROOT" || exit 1

STAGED="$(git diff --cached --name-only --diff-filter=ACM)"

# 1) 改动的 .cjs → 语法检查（改 .cjs 后必须重启 3101 才生效，见项目硬规范）
CJS="$(printf '%s\n' "$STAGED" | grep -E '\.cjs$' || true)"
if [ -n "$CJS" ]; then
  echo "→ node --check（.cjs 语法）"
  printf '%s\n' "$CJS" | while IFS= read -r f; do
    [ -f "$f" ] || continue
    node --check "$f" || { echo "  ✗ 语法错误：$f"; exit 1; }
  done || exit 1
fi

# 2) 改动前端源码 → 两个扫描（hook 漏导入 = 白屏；i18n key 缺失 = 静默回显 key 名）
FE="$(printf '%s\n' "$STAGED" | grep -E '^jai-work-v1\.0/(app|console|shared)/.*\.(jsx?|mjs)$' || true)"
if [ -n "$FE" ]; then
  echo "→ 前端扫描：未定义引用（undefined refs）"
  node QA/jai-work-v1.0/tools/scan-undefined-refs.mjs || exit 1
  echo "→ 前端扫描：i18n key"
  node QA/jai-work-v1.0/tools/scan-i18n-keys.mjs || exit 1
fi

# 3) 改动 i18n → 五语 key 对齐
I18N="$(printf '%s\n' "$STAGED" | grep -E '/i18n/' || true)"
if [ -n "$I18N" ]; then
  echo "→ i18n 五语对齐检查"
  node QA/jai-work-v1.0/tools/check-i18n.mjs || exit 1
fi

echo "✓ 提交前检查通过"
