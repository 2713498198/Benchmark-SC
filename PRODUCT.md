# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

需要在本机独立比较密码分析 Agent 的研究者、评测人员和 Agent 开发者。他们可能使用 Codex、Claude Code、DeepSeek Harness 等成熟产品，也可能使用自己的容器化 Agent。

## Product Purpose

CryptoBench 用固定题库、固定 Docker 运行环境和固定评分器比较 Agent 的密码分析能力。离线测评成功意味着用户能够下载所需环境，在本机启动隔离沙箱，完成本地评分，并直接查看结果，而不依赖平台服务器。

## Positioning

同一个可复现评测协议同时服务成熟 Agent 与用户自研 Agent：题目、过程和报告留在用户电脑，Agent 与评分器都以固定 Docker 镜像运行。

## Operating Context

用户在本机 Docker 中运行测评；默认执行环境为 2 CPU、2 GiB 内存、256 PID、只读根文件系统和 `network: none`。完整离线推理要求本地模型与 Agent 一同容器化；需要云端模型时可显式允许网络，但此时只能称为本地执行、本地评分。

## Capabilities and Constraints

- 提供离线 Docker 测评的下载、环境自检、Agent 配置、运行、日志、取消和本地报告查看入口。
- 通过现有 `cryptobench-runner.cmd offline` 执行真实的本地 Docker 测评，不在浏览器中伪造进度或结果。
- 自定义 Agent 必须是非交互 Docker 镜像，遵循统一输入输出协议。
- 网站只控制本机进程，不把离线题目、日志或报告发送到远端服务器。
- 完整离线包和判题材料必须随版本分发；不能声称未安装或未配置的能力可用。

## Evidence on Hand

- 现有离线 Runner：`runner/src/offline/cli.mjs`
- 离线打包脚本：`scripts/build-offline-package.py`
- 公开题库：`src/main/resources/evaluation/cryptobench-sc-v4/4.2.0/tasks.json`
- 私有 V4 评分套件：`private/cryptobench-sc-v4/170-20261112`
- 现有网站视觉系统：`src/main/resources/static/css/base.css` 与 `resources.css`

## Product Principles

1. 结果可信优先于顺手：只有真实 Docker 运行和本地评分才能显示为成绩。
2. 本地边界必须可见：页面持续说明哪些数据留在本机、哪些模型请求可能联网。
3. 公平比较依赖固定版本：题库、基础镜像、资源限制和评分器版本都要明确展示。
4. 复杂流程逐步展开：先检查环境，再配置 Agent，最后运行并读取报告。
5. 自研 Agent 与成熟 Agent 使用同一契约，不为特定产品绕开沙箱。

## Accessibility & Inclusion

沿用项目现有语义化控件、键盘焦点、状态提示与减少动态效果偏好；主要操作不得仅依赖颜色表达状态。
