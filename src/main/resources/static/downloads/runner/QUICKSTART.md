# 本地 Runner 使用教程

本地 Runner 在本机调用 Agent，执行结果上传网站，由网站完成验证和评分。

## 1. 下载并解压 Runner

1. 在“本地 Runner”页面下载 Windows x64 Runner ZIP。
2. 解压到固定目录，保留整个 `CryptoBench-Runner` 文件夹。
3. 在解压目录打开 PowerShell。

便携包已经包含 Node.js，不需要安装项目源码或额外配置 Node.js。

## 2. 配置 Agent

选择一种接入方式：

- HTTP Agent：填写本机 Agent 地址和模型标识。
- Docker Agent：选择“本机 Docker Agent”，填写模型和已在本机导入的镜像。Runner 会为每道任务启动临时受限容器。
- CLI Agent：选择 `examples` 中的配置模板，或填写自己的 JSON 配置文件。

CLI Agent 必须提供非交互入口，并在执行完成后输出标准 JSONL、JSON 或文本结果。

## 3. 生成配对码并启动 Runner

1. 在页面点击“生成配对码”。
2. 复制页面给出的 `pair` 命令，在解压后的 Runner 目录执行。
3. 配对成功后执行：

```powershell
.\cryptobench-runner.cmd run
```

保持该窗口开启。Runner 会轮询网站任务，并在本机启动已配置的 Agent。

Docker Agent 在配对前会检查 Docker Engine 和镜像。Docker 未启动、未安装或镜像不存在时，配对会直接失败并显示具体原因。

## 4. 开始测评并查看结果

1. 返回网站，打开“开始测评”。
2. 选择已配对的本地 Runner。
3. 选择测评集、任务范围和预算后开始运行。
4. 运行完成后在网站工作台查看报告、日志和验证结果。

## 常见问题

- **配对码过期**：配对码十分钟内有效，重新生成即可。
- **Runner 离线**：确认 `run` 命令窗口仍开启，并检查网站地址是否可访问。
- **Agent 启动失败**：检查命令路径、JSON 配置和 Agent 输出格式。
- **Docker Agent 无法启动**：确认 Docker Desktop 已运行且镜像已导入。
