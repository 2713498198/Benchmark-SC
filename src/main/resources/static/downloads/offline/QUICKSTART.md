# 离线测评使用教程

离线测评在本机完成题目执行和评分，不上传题目、日志或成绩。

## 开始前：选择使用入口

- **独立离线包**：解压完整离线包后，直接运行 `.\cryptobench-runner.cmd offline ...`。这条路径不需要 Benchmark 网站，适合完全断网或只使用命令行的场景。
- **本机网页运行台**：需要在本机启动完整网站、登录账号，并确保网站、Runner 和 Docker 位于同一台机器。页面会读取本机结果，但仍不上传题目、日志或成绩。

下面的步骤以网页运行台为例；使用独立命令行时，将第 3 步改为在解压目录执行 `QUICKSTART.md` 中给出的离线命令。

## 1. 准备 Docker 与离线文件

1. 安装并启动 Docker Desktop，确认使用 Linux containers。
2. 在“环境与下载”页面下载完整离线包并解压。
3. 如果没有 Judge 镜像，在下载页生成并下载 `.tar` 镜像包，然后在解压目录执行：

```powershell
docker load -i .\cryptobench-offline-judge-4.2.0.tar
```

## 2. 准备 Agent 镜像

先构建标准 Agent 基础环境：

```powershell
docker build -f .\offline-agent-base.Dockerfile -t cryptobench-agent-runtime:4.2.0 .
```

再选择一种 Agent：

- 使用 Codex：参考 `offline-codex.Dockerfile`。
- 使用 Claude Code：参考 `offline-claude-code.Dockerfile`，构建时传入固定的 `CLAUDE_CODE_VERSION`。
- 使用 DeepSeek Harness：参考 `offline-deepseek-harness.json`，替换镜像名和非交互命令。
- 使用自研 Agent：让容器从 stdin 读取任务，向 stdout 输出答案或标准 JSON。

Agent 镜像必须继承 `cryptobench-agent-runtime:4.2.0`。云端模型需要 `network: bridge`，并在页面明确允许联网；完全断网测试必须使用本地模型和 `network: none`。

## 3. 在运行台开始测评

1. 打开“离线测评”页面，点击“检查环境”。
2. 从 JSON 配置中选择 Agent 镜像。
3. 第一次建议选择“快速体验”，运行 8 道题。
4. 确认 Docker、题库、Judge 镜像、宿主机路径全部就绪后，点击“开始本地测评”。

## 4. 查看本地报告

任务完成后，页面会显示通过率、每题状态和原因，并可下载：

- `report.json`
- `report.md`

报告默认保存在本机 `var/offline-results/<账号>/<run-id>/`。

## 常见问题

- **Agent 镜像未导入**：先构建镜像，再执行 `docker images` 确认镜像名。
- **Judge 镜像未导入**：下载页面提供的 Judge `.tar`，执行 `docker load`。
- **宿主机路径映射失败**：确认 Docker socket 已挂载；必要时设置 `CRYPTOBENCH_OFFLINE_HOST_OUTPUT`。
- **需要云端模型**：开启 `bridge` 网络，此时属于“本地执行、本地评分”，不是完全断网测试。
