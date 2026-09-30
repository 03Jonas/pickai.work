# .tools · 仓库运维工具

存放「运行 / 维护本仓库」所需的工具脚本与相关配置。与产品代码和版本内容无关，全仓库共享、长期稳定。

## 存放边界

- ✅ **放**：dev server 启动脚本、端口清理脚本、vite 缓存清理、一键全量测试 runner、部署脚本、环境相关配置。
- ❌ **不放**：产品文档（→ `docs/jai-work-vX/`）、测试用例（→ `QA/jai-work-vX/tests/`）、缺陷清单（→ `QA/jai-work-vX/bugs/`）、业务代码（→ `jai-work-vX/`）。

## 判定规则

判断句：*「这是一个运行本仓库的动作，而不是某个版本的内容」* —— 是 → 放 `.tools`；是某个版本的产物 → 归 `docs/QA` 对应版本目录。

## 工具清单

| 脚本 | 用途 | 状态 |
|---|---|---|
| `install-docker-windows.cmd` | Windows 一键装 Docker Desktop（两阶段：启用 WSL2 功能 → 重启 → 装 Docker；需管理员） | 可用 |
| （待固化）run-tests | 一键串行运行 QA 全量测试 | 待补充 |
| （待固化）start-dev | 启动 dev server（5175） | 待补充 |
| （待固化）kill-ports | 清理沙箱 3001-3999 残留进程 | 待补充 |

> **`install-docker-windows.cmd` 说明**：右键「以管理员身份运行」→ 阶段 1 启用 WSL2 功能 → 重启电脑 → 再运行一次 → 阶段 2 装 Docker Desktop。
> 装完启动 Docker Desktop 并 `docker run hello-world` 验证。它是 T9（容器沙箱真验证）的前置。
> 备选后端：若 WSL2 路线不通（如 `wsl.exe` 被安全策略拦），可改用 Hyper-V 后端——启用 `Microsoft-Hyper-V-All` 功能后重启，装 Docker 时取消勾选「Use the WSL 2 based engine」。

> 说明：开发过程中沉淀出的常用运维命令，应逐步固化为 `.tools/` 下脚本，而非每次手敲。
