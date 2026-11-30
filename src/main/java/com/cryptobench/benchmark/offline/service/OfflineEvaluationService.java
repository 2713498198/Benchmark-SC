package com.cryptobench.benchmark.offline.service;

import com.cryptobench.benchmark.auth.model.BenchmarkUser;
import com.cryptobench.benchmark.common.ApiException;
import com.cryptobench.benchmark.config.OfflineEvaluationProperties;
import com.cryptobench.benchmark.offline.dto.OfflineRunRequest;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.JsonNodeFactory;
import com.fasterxml.jackson.databind.node.ObjectNode;
import jakarta.annotation.PreDestroy;
import java.io.BufferedReader;
import java.io.BufferedWriter;
import java.io.IOException;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.SimpleFileVisitor;
import java.nio.file.StandardCopyOption;
import java.nio.file.StandardOpenOption;
import java.nio.file.FileVisitResult;
import java.nio.file.attribute.BasicFileAttributes;
import java.security.MessageDigest;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HexFormat;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.regex.Pattern;
import java.util.stream.Stream;
import org.springframework.core.io.FileSystemResource;
import org.springframework.core.io.Resource;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

/**
 * Runs the checked-in offline Runner on the same computer that serves the site.
 *
 * <p>This service deliberately exposes neither a generic process endpoint nor
 * arbitrary path arguments. It starts only the offline Runner CLI with
 * validated benchmark options, then reads the report from the local workspace.</p>
 */
@Service
public class OfflineEvaluationService {
    private static final Pattern IMAGE = Pattern.compile("[A-Za-z0-9][A-Za-z0-9._/@:-]{0,254}");
    private static final Pattern RUN_ID = Pattern.compile("[A-Za-z0-9._-]{8,120}");
    private static final DateTimeFormatter STAMP =
            DateTimeFormatter.ofPattern("yyyyMMdd-HHmmss").withZone(ZoneOffset.UTC);
    private static final Duration COMMAND_PROBE_TIMEOUT = Duration.ofSeconds(6);

    private final OfflineEvaluationProperties properties;
    private final ObjectMapper mapper;
    private final Path projectRoot;
    private final Path tasksPath;
    private final Path publicRoot;
    private final Path runnerCli;
    private final Path outputRoot;
    private final Path judgeSuitePath;
    private final Path judgeDockerfile;
    private final Path judgePackageDirectory;
    private final Map<String, LiveRun> liveRuns = new ConcurrentHashMap<>();
    private volatile LiveRun activeRun;
    private volatile ToolStatus cachedTools;
    private volatile Instant toolsCheckedAt = Instant.EPOCH;
    private volatile PackageInfo cachedPackage;
    private volatile Instant packageCheckedAt = Instant.EPOCH;
    private volatile PackageInfo cachedJudgePackage;
    private volatile Instant judgePackageCheckedAt = Instant.EPOCH;
    private volatile JudgeBuild judgeBuild;

    public OfflineEvaluationService(OfflineEvaluationProperties properties, ObjectMapper mapper) {
        this.properties = properties;
        this.mapper = mapper;
        this.projectRoot = Path.of("").toAbsolutePath().normalize();
        this.tasksPath = resolveConfigured(properties.tasksPathOrDefault());
        this.publicRoot = resolveConfigured(properties.publicRootOrDefault());
        this.runnerCli = resolveConfigured(properties.runnerCliOrDefault());
        this.outputRoot = resolveConfigured(properties.outputDirectoryOrDefault());
        this.judgeSuitePath = resolveConfigured(properties.judgeSuitePathOrDefault());
        this.judgeDockerfile = resolveConfigured(properties.judgeDockerfileOrDefault());
        this.judgePackageDirectory = resolveConfigured(properties.judgePackageDirectoryOrDefault());
    }

    /**
     * Reports local capability without starting a benchmark. The endpoint is
     * public so the download page can explain prerequisites before login.
     */
    public synchronized ObjectNode status(BenchmarkUser user) {
        ToolStatus tools = currentTools();
        String hostOutputRoot = hostOutputRoot(tools);
        ObjectNode result = mapper.createObjectNode();
        result.put("enabled", properties.enabled());
        result.put("available", properties.enabled() && tools.runnerAvailable()
                && tools.dockerAvailable() && tasksReady() && Files.isDirectory(publicRoot)
                && tools.images().contains(properties.judgeImageOrDefault())
                && (!containerized() || hostOutputRoot != null));
        result.put("localOnly", true);
        result.put("offlineCommand", "cryptobench-runner.cmd offline");

        ObjectNode runner = result.putObject("runner");
        runner.put("available", properties.enabled() && tools.runnerAvailable());
        runner.put("version", tools.runnerVersion());
        runner.put("message", tools.runnerMessage());

        ObjectNode docker = result.putObject("docker");
        docker.put("available", tools.dockerAvailable());
        docker.put("version", tools.dockerVersion());
        docker.put("message", tools.dockerMessage());

        ObjectNode suite = result.putObject("suite");
        suite.put("available", tasksReady() && Files.isDirectory(publicRoot));
        suite.put("datasetId", "cryptobench-sc-v4");
        suite.put("version", "4.2.0");
        suite.put("tasks", taskCount());
        suite.put("tasksPath", tasksPath.toString());
        suite.put("publicRoot", publicRoot.toString());

        ObjectNode images = result.putObject("images");
        images.put("judge", properties.judgeImageOrDefault());
        images.put("judgeAvailable", tools.images().contains(properties.judgeImageOrDefault()));
        images.put("runtime", properties.runtimeImageOrDefault());
        images.put("runtimeAvailable", tools.images().contains(properties.runtimeImageOrDefault()));
        ArrayNode installed = images.putArray("installed");
        tools.images().stream().sorted().forEach(installed::add);

        ObjectNode storage = result.putObject("storage");
        storage.put("available", storageReady());
        storage.put("directory", userRoot(user).toString());
        storage.put("maxLogBytes", properties.maxLogBytesOrDefault());

        ObjectNode hostMount = result.putObject("hostMount");
        hostMount.put("required", containerized());
        hostMount.put("available", !containerized() || hostOutputRoot != null);
        hostMount.put("directory", hostOutputRoot);
        hostMount.put("message", !containerized() ? "Runner 直接运行在宿主机"
                : hostOutputRoot != null ? "已映射 Docker 宿主机结果目录"
                : "无法把容器内结果目录映射到 Docker 宿主机");

        PackageInfo packageInfo = packageInfo();
        ObjectNode offlinePackage = result.putObject("offlinePackage");
        offlinePackage.put("available", packageInfo.available());
        offlinePackage.put("filename", packageInfo.filename());
        offlinePackage.put("bytes", packageInfo.bytes());
        offlinePackage.put("sha256", packageInfo.sha256());
        offlinePackage.put("downloadPath", packageInfo.available() ? "/api/offline/package/download" : null);

        PackageInfo judgePackageInfo = judgePackageInfo();
        ObjectNode judgePackage = result.putObject("judgePackage");
        judgePackage.put("ready", judgePackageInfo.available());
        judgePackage.put("filename", judgePackageInfo.filename());
        judgePackage.put("bytes", judgePackageInfo.bytes());
        judgePackage.put("sha256", judgePackageInfo.sha256());
        judgePackage.put("downloadPath",
                judgePackageInfo.available() ? "/api/offline/package/judge" : null);
        judgePackage.put("buildable", canBuildJudge(tools));
        judgePackage.put("buildMessage", judgePackageMessage(tools, judgePackageInfo));
        judgePackage.put("suiteAvailable", Files.isDirectory(judgeSuitePath));
        judgePackage.put("dockerfileAvailable", Files.isRegularFile(judgeDockerfile));
        judgePackage.set("build", judgeBuildObject(judgeBuild));

        if (user != null) {
            LiveRun live = activeRun;
            if (live != null && live.ownerId.equals(user.getId())) {
                result.set("activeRun", runObject(live, user));
            } else {
                result.putNull("activeRun");
            }
            ArrayNode recent = result.putArray("recentRuns");
            recentReports(user).forEach(recent::add);
        }
        return result;
    }

    /** Starts one real local Runner process at a time. */
    public synchronized ObjectNode start(BenchmarkUser user, OfflineRunRequest request) {
        requireUser(user);
        if (!properties.enabled()) {
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "当前部署未启用本机离线测评");
        }
        LiveRun previous = activeRun;
        if (previous != null && previous.alive()) {
            throw new ApiException(HttpStatus.CONFLICT, "已有一个离线测评正在运行，请等待完成或先取消");
        }

        JsonNode agentConfig = validateAgentConfig(request.agentConfig(), request);
        String scope = oneOf(request.scope(), "sample", "full", "任务范围只能是 sample 或 full");
        String budget = oneOf(request.budget(), "standard", "extended", "预算只能是 standard 或 extended");
        String judgeImage = validateImage(
                request.judgeImage() == null || request.judgeImage().isBlank()
                        ? properties.judgeImageOrDefault() : request.judgeImage(),
                "Judge 镜像名无效");
        int seed = request.seed() == null ? 42 : request.seed();
        if (seed < 0 || seed > Integer.MAX_VALUE) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "随机种子必须是 0 到 2147483647 的整数");
        }
        int limit = request.limit() == null ? 8 : request.limit();
        if (!"full".equals(scope) && (limit < 1 || limit > 170)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "快速体验的任务数必须在 1 到 170 之间");
        }

        ToolStatus tools = currentTools();
        if (!tools.runnerAvailable()) {
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, tools.runnerMessage());
        }
        if (!tools.dockerAvailable()) {
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, tools.dockerMessage());
        }
        String hostOutputRoot = hostOutputRoot(tools);
        if (containerized() && hostOutputRoot == null) {
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE,
                    "无法映射容器内结果目录到 Docker 宿主机；请设置 CRYPTOBENCH_OFFLINE_HOST_OUTPUT");
        }
        if (!tools.images().contains(judgeImage)) {
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE,
                    "本机尚未导入 Judge 镜像：" + judgeImage);
        }
        List<String> missingImages = profileImages(agentConfig).stream()
                .filter(image -> !tools.images().contains(image))
                .toList();
        if (!missingImages.isEmpty()) {
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE,
                    "本机尚未导入 Agent 镜像：" + String.join("、", missingImages));
        }
        if (!tasksReady() || !Files.isDirectory(publicRoot)) {
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "本地题库或公开附件目录不完整");
        }
        if (!storageReady()) {
            throw new ApiException(HttpStatus.INTERNAL_SERVER_ERROR, "无法创建本地结果目录");
        }

        String runId = "ui-" + STAMP.format(Instant.now()) + "-"
                + UUID.randomUUID().toString().substring(0, 8);
        Path userRoot = userRoot(user);
        Path runRoot = userRoot.resolve(runId).normalize();
        if (!runRoot.startsWith(userRoot)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "运行目录无效");
        }
        String runHostOutputRoot = mapHostPath(runRoot, outputRoot, hostOutputRoot);
        if (containerized() && runHostOutputRoot == null) {
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE,
                    "无法映射本次运行目录到 Docker 宿主机");
        }
        try {
            Files.createDirectories(runRoot.resolve("config"));
            Files.writeString(runRoot.resolve("config/agent.json"),
                    mapper.writerWithDefaultPrettyPrinter().writeValueAsString(agentConfig) + "\n",
                    StandardCharsets.UTF_8, StandardOpenOption.CREATE, StandardOpenOption.TRUNCATE_EXISTING);
        } catch (IOException exception) {
            throw new ApiException(HttpStatus.INTERNAL_SERVER_ERROR, "无法保存本地 Agent 配置");
        }

        List<String> command = new ArrayList<>();
        command.add(properties.nodeCommandOrDefault());
        command.add(runnerCli.toString());
        command.add("offline");
        command.add("--tasks");
        command.add(tasksPath.toString());
        command.add("--public-root");
        command.add(publicRoot.toString());
        command.add("--agent-config");
        command.add(runRoot.resolve("config/agent.json").toString());
        command.add("--judge-image");
        command.add(judgeImage);
        if (runHostOutputRoot != null) {
            command.add("--host-output-root");
            command.add(runHostOutputRoot);
        }
        command.add("--scope");
        command.add(scope);
        command.add("--seed");
        command.add(Integer.toString(seed));
        command.add("--budget");
        command.add(budget);
        command.add("--output");
        command.add(runRoot.toString());
        if ("sample".equals(scope)) {
            command.add("--limit");
            command.add(Integer.toString(limit));
        }
        if (request.agentName() != null && !request.agentName().isBlank()) {
            command.add("--agent");
            command.add(request.agentName().trim());
        }
        if (request.allowNetwork()) {
            command.add("--allow-network");
        }

        Process process;
        try {
            ProcessBuilder builder = new ProcessBuilder(command)
                    .directory(projectRoot.toFile())
                    .redirectErrorStream(true);
            builder.environment().put("PYTHONUTF8", "1");
            process = builder.start();
        } catch (IOException exception) {
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "无法启动本机离线 Runner");
        }

        LiveRun live = new LiveRun(runId, user.getId(), runRoot, runRoot.resolve("runner.log"),
                process, scope, limit, seed, budget, judgeImage,
                request.agentName() == null ? "" : request.agentName().trim(),
                request.allowNetwork());
        liveRuns.put(runId, live);
        activeRun = live;
        writeMetadata(live, "running", null);
        Thread.ofVirtual().name("offline-run-" + runId).start(() -> consume(live));
        process.onExit().thenAccept(done -> finish(live, done.exitValue()));
        return runObject(live, user);
    }

    public ObjectNode run(BenchmarkUser user, String id) {
        requireUser(user);
        LiveRun live = ownedRun(user, id);
        return runObject(live, user);
    }

    public ObjectNode cancel(BenchmarkUser user, String id) {
        requireUser(user);
        LiveRun live = ownedRun(user, id);
        if (!live.alive()) {
            return runObject(live, user);
        }
        live.cancelled.set(true);
        live.append("用户请求取消本次离线测评。");
        List<ProcessHandle> descendants = live.process.descendants().toList();
        descendants.forEach(ProcessHandle::destroy);
        live.process.destroy();
        try {
            if (!live.process.waitFor(3, TimeUnit.SECONDS)) {
                descendants.forEach(ProcessHandle::destroyForcibly);
                live.process.destroyForcibly();
            }
        } catch (InterruptedException exception) {
            Thread.currentThread().interrupt();
        }
        return runObject(live, user);
    }

    /** Returns recent reports only from the current user's local output folder. */
    public ArrayNode recentReports(BenchmarkUser user) {
        requireUser(user);
        ArrayNode result = mapper.createArrayNode();
        Path root = userRoot(user);
        if (!Files.isDirectory(root)) return result;
        List<Path> candidates;
        try (Stream<Path> paths = Files.list(root)) {
            candidates = paths.filter(Files::isDirectory).toList();
        } catch (IOException exception) {
            return result;
        }
        candidates.stream()
                .filter(path -> RUN_ID.matcher(path.getFileName().toString()).matches())
                .map(this::readLocalRun)
                .filter(node -> node != null)
                .sorted(Comparator.comparingLong(node -> -node.path("updatedAt").asLong()))
                .limit(12)
                .forEach(result::add);
        return result;
    }

    public Resource reportResource(BenchmarkUser user, String id, String filename) {
        requireUser(user);
        if (!"report.json".equals(filename) && !"report.md".equals(filename)) {
            throw new ApiException(HttpStatus.NOT_FOUND, "报告文件不存在");
        }
        Path report = findReport(rootForUserRun(user, id));
        if (report == null) {
            throw new ApiException(HttpStatus.NOT_FOUND, "本地报告尚未生成");
        }
        Path target = report.getParent().resolve(filename);
        if (!Files.isRegularFile(target)) {
            throw new ApiException(HttpStatus.NOT_FOUND, "本地报告文件不存在");
        }
        return new FileSystemResource(target);
    }

    public Resource packageResource(BenchmarkUser user) {
        requireUser(user);
        PackageInfo info = packageInfo();
        if (!info.available() || info.path() == null) {
            throw new ApiException(HttpStatus.NOT_FOUND, "当前部署尚未生成完整离线包");
        }
        return new FileSystemResource(info.path());
    }

    public String packageFilename() {
        PackageInfo info = packageInfo();
        return info.available() ? info.filename() : "CryptoBench-Offline.zip";
    }

    /** Starts one local Judge image build and writes a transferable Docker archive. */
    public synchronized ObjectNode buildJudgePackage(BenchmarkUser user) {
        requireUser(user);
        if (!properties.enabled()) {
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "当前部署未启用本机离线测评");
        }
        JudgeBuild current = judgeBuild;
        if (current != null && current.alive()) {
            throw new ApiException(HttpStatus.CONFLICT, "Judge 镜像包正在生成，请等待完成");
        }
        PackageInfo existing = judgePackageInfo();
        if (existing.available()) return judgeBuildObject(current);
        ToolStatus tools = currentTools();
        if (!tools.dockerAvailable()) {
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, tools.dockerMessage());
        }
        if (!Files.isDirectory(judgeSuitePath)) {
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "本站未配置私有 Judge 评分套件");
        }
        if (!Files.isRegularFile(judgeDockerfile)) {
            throw new ApiException(HttpStatus.SERVICE_UNAVAILABLE, "未找到 Judge Dockerfile");
        }
        try {
            Files.createDirectories(judgePackageDirectory);
        } catch (IOException exception) {
            throw new ApiException(HttpStatus.INTERNAL_SERVER_ERROR, "无法创建 Judge 镜像包目录");
        }
        JudgeBuild build = new JudgeBuild(user.getId());
        judgeBuild = build;
        Thread.ofVirtual().name("judge-package-" + build.id).start(() -> buildJudge(build));
        return judgeBuildObject(build);
    }

    public Resource judgePackageResource(BenchmarkUser user) {
        requireUser(user);
        PackageInfo info = judgePackageInfo();
        if (!info.available() || info.path() == null) {
            throw new ApiException(HttpStatus.NOT_FOUND, "Judge 镜像包尚未生成");
        }
        return new FileSystemResource(info.path());
    }

    public String judgePackageFilename() {
        PackageInfo info = judgePackageInfo();
        return info.available() ? info.filename() : judgePackageFilenameForTag();
    }

    private LiveRun ownedRun(BenchmarkUser user, String id) {
        if (id == null || !RUN_ID.matcher(id).matches()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "运行 ID 无效");
        }
        LiveRun live = liveRuns.get(id);
        if (live != null) {
            if (!live.ownerId.equals(user.getId())) {
                throw new ApiException(HttpStatus.NOT_FOUND, "本地运行不存在");
            }
            return live;
        }
        Path root = rootForUserRun(user, id);
        if (!Files.isDirectory(root)) {
            throw new ApiException(HttpStatus.NOT_FOUND, "本地运行不存在");
        }
        LiveRun restored = restoreLiveRun(root);
        if (restored == null || !user.getId().equals(restored.ownerId)) {
            throw new ApiException(HttpStatus.NOT_FOUND, "本地运行不存在");
        }
        return restored;
    }

    private Path rootForUserRun(BenchmarkUser user, String id) {
        if (id == null || !RUN_ID.matcher(id).matches()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "运行 ID 无效");
        }
        Path root = userRoot(user).resolve(id).normalize();
        if (!root.startsWith(userRoot(user))) {
            throw new ApiException(HttpStatus.NOT_FOUND, "本地运行不存在");
        }
        return root;
    }

    private void consume(LiveRun live) {
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(
                live.process.getInputStream(), StandardCharsets.UTF_8));
             BufferedWriter log = Files.newBufferedWriter(live.logPath, StandardCharsets.UTF_8,
                     StandardOpenOption.CREATE, StandardOpenOption.APPEND)) {
            String line;
            while ((line = reader.readLine()) != null) {
                live.append(line);
                log.write(line);
                log.newLine();
                log.flush();
            }
        } catch (IOException exception) {
            live.append("日志读取失败：" + exception.getMessage());
        }
    }

    private void finish(LiveRun live, int exitCode) {
        live.exitCode = exitCode;
        live.finishedAt = Instant.now();
        String status = live.cancelled.get() ? "cancelled" : exitCode == 0 ? "completed" : "failed";
        live.status = status;
        if (exitCode != 0 && !live.cancelled.get()) {
            live.append("Runner 退出码：" + exitCode);
        }
        writeMetadata(live, status, exitCode);
        if (activeRun == live) activeRun = null;
    }

    private void writeMetadata(LiveRun live, String status, Integer exitCode) {
        ObjectNode node = mapper.createObjectNode();
        node.put("runId", live.runId);
        node.put("ownerId", live.ownerId);
        node.put("status", status);
        node.put("startedAt", live.startedAt.toString());
        if (live.finishedAt != null) node.put("finishedAt", live.finishedAt.toString());
        if (exitCode != null) node.put("exitCode", exitCode);
        node.put("scope", live.scope);
        node.put("limit", live.limit);
        node.put("seed", live.seed);
        node.put("budget", live.budget);
        node.put("judgeImage", live.judgeImage);
        node.put("agentName", live.agentName);
        node.put("allowNetwork", live.allowNetwork);
        node.put("outputDirectory", live.root.toString());
        try {
            Path target = live.root.resolve("ui-run.json");
            Path temporary = live.root.resolve("ui-run.json.tmp");
            Files.writeString(temporary, mapper.writerWithDefaultPrettyPrinter().writeValueAsString(node) + "\n",
                    StandardCharsets.UTF_8, StandardOpenOption.CREATE, StandardOpenOption.TRUNCATE_EXISTING);
            Files.move(temporary, target, java.nio.file.StandardCopyOption.REPLACE_EXISTING);
        } catch (IOException ignored) {
            // A missing metadata file must not hide a completed local report.
        }
    }

    private ObjectNode runObject(LiveRun live, BenchmarkUser user) {
        ObjectNode result = mapper.createObjectNode();
        result.put("runId", live.runId);
        String status = live.alive() ? "running" : live.status == null ? "unknown" : live.status;
        result.put("status", status);
        result.put("startedAt", live.startedAt.toString());
        if (live.finishedAt == null) result.putNull("finishedAt");
        else result.put("finishedAt", live.finishedAt.toString());
        result.put("scope", live.scope);
        result.put("limit", live.limit);
        result.put("seed", live.seed);
        result.put("budget", live.budget);
        result.put("judgeImage", live.judgeImage);
        result.put("agentName", live.agentName);
        result.put("allowNetwork", live.allowNetwork);
        result.put("outputDirectory", live.root.toString());
        result.put("elapsedSeconds", live.elapsedSeconds());
        result.put("completedTasks", live.completedTasks());
        result.put("totalTasks", "sample".equals(live.scope) ? live.limit : taskCount());
        result.put("currentTask", live.currentTask);
        ObjectNode progress = result.putObject("progress");
        int total = Math.max(1, result.path("totalTasks").asInt());
        int completed = Math.min(result.path("completedTasks").asInt(), total);
        progress.put("completed", completed);
        progress.put("total", total);
        progress.put("percent", Math.round(completed * 1000d / total) / 10d);
        result.put("logs", live.logText());
        Path report = findReport(live.root);
        result.put("reportReady", report != null);
        long metadataModified = lastModified(live.root.resolve("ui-run.json"));
        result.put("updatedAt", Math.max(metadataModified, report == null ? 0 : lastModified(report)));
        if (report != null) {
            result.set("report", summary(report));
            result.put("jsonReportPath", "/api/offline/runs/" + live.runId + "/report.json");
            result.put("markdownReportPath", "/api/offline/runs/" + live.runId + "/report.md");
        }
        return result;
    }

    private ObjectNode readLocalRun(Path root) {
        LiveRun live = liveRuns.get(root.getFileName().toString());
        if (live != null) return runObject(live, null);
        LiveRun restored = restoreLiveRun(root);
        return restored == null ? null : runObject(restored, null);
    }

    private ObjectNode summary(Path reportPath) {
        try {
            JsonNode report = mapper.readTree(reportPath.toFile());
            ObjectNode summary = mapper.createObjectNode();
            JsonNode source = report.path("summary");
            int total = source.path("total").asInt();
            int passed = source.path("passed").asInt();
            summary.put("total", total);
            summary.put("passed", passed);
            summary.put("failed", source.path("failed").asInt());
            summary.put("score", source.path("score").asDouble());
            summary.put("createdAt", report.path("createdAt").asText(null));
            summary.put("finishedAt", report.path("finishedAt").asText(null));
            summary.put("network", report.path("network").asText(null));
            summary.put("evaluatorVersion", report.path("evaluatorVersion").asText(null));
            summary.put("dockerVersion", report.path("dockerVersion").asText(null));
            JsonNode agent = report.path("agent");
            ObjectNode agentSummary = summary.putObject("agent");
            agentSummary.put("name", agent.path("name").asText("Docker Agent"));
            agentSummary.put("model", agent.path("model").asText(null));
            agentSummary.put("image", agent.path("image").asText(null));
            agentSummary.put("imageId", agent.path("imageId").asText(null));
            agentSummary.put("runtimeVersion", agent.path("runtimeVersion").asText(null));
            ArrayNode results = summary.putArray("results");
            JsonNode rows = report.path("results");
            if (rows.isArray()) {
                for (JsonNode row : rows) {
                    ObjectNode item = results.addObject();
                    item.put("taskId", row.path("taskId").asText(""));
                    item.put("category", row.path("category").asText(""));
                    item.put("status", row.path("status").asText(""));
                    item.put("passed", row.path("passed").asBoolean(false));
                    item.put("score", row.path("score").asDouble(0));
                    String reason = row.path("verification").path("reason").asText("");
                    if (reason.isBlank()) reason = row.path("error").path("message").asText("");
                    if (!reason.isBlank()) item.put("reason", reason);
                }
            }
            return summary;
        } catch (Exception ignored) {
            return mapper.createObjectNode().put("error", "本地报告无法解析");
        }
    }

    private Path findReport(Path root) {
        if (!Files.isDirectory(root)) return null;
        try (Stream<Path> paths = Files.find(root, 3,
                (path, attributes) -> attributes.isRegularFile()
                        && "report.json".equals(path.getFileName().toString()))) {
            return paths.max(Comparator.comparingLong(this::lastModified)).orElse(null);
        } catch (IOException exception) {
            return null;
        }
    }

    private JsonNode validateAgentConfig(JsonNode config, OfflineRunRequest request) {
        if (config == null || !(config.isObject() || config.isArray())) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Agent 配置必须是 JSON 对象或 agents 数组");
        }
        JsonNode candidates = config;
        if (config.isObject() && config.path("agents").isArray()) candidates = config.path("agents");
        List<JsonNode> profiles = new ArrayList<>();
        if (candidates.isArray()) candidates.forEach(profiles::add);
        else profiles.add(candidates);
        if (profiles.isEmpty()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "Agent 配置中没有 Docker Agent");
        }
        for (JsonNode profile : profiles) {
            if (!profile.isObject()) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "每个 Agent profile 必须是 JSON 对象");
            }
            String image = profile.path("image").asText("");
            validateImage(image, "Agent profile 缺少有效的 Docker 镜像");
            String network = profile.path("network").asText("none").toLowerCase(Locale.ROOT);
            if (!"none".equals(network) && !"bridge".equals(network)) {
                throw new ApiException(HttpStatus.BAD_REQUEST, "Agent network 只能是 none 或 bridge");
            }
            if ("bridge".equals(network) && !request.allowNetwork()) {
                throw new ApiException(HttpStatus.BAD_REQUEST,
                        "Agent 配置允许联网，请勾选“允许本次联网”后再运行");
            }
        }
        String requested = request.agentName() == null ? "" : request.agentName().trim();
        if (!requested.isBlank() && profiles.stream().noneMatch(profile ->
                requested.equals(profile.path("name").asText())
                        || requested.equals(profile.path("model").asText()))) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "找不到指定的 Agent profile");
        }
        return config;
    }

    private String validateImage(String value, String message) {
        String image = value == null ? "" : value.trim();
        if (!IMAGE.matcher(image).matches()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, message);
        }
        return image;
    }

    private List<String> profileImages(JsonNode config) {
        JsonNode candidates = config.isObject() && config.path("agents").isArray()
                ? config.path("agents") : config;
        List<String> images = new ArrayList<>();
        if (candidates.isArray()) {
            for (JsonNode profile : candidates) images.add(profile.path("image").asText());
        } else {
            images.add(candidates.path("image").asText());
        }
        return images;
    }

    private String oneOf(String value, String first, String second, String message) {
        String candidate = value == null ? first : value.trim().toLowerCase(Locale.ROOT);
        if (!candidate.equals(first) && !candidate.equals(second)) {
            throw new ApiException(HttpStatus.BAD_REQUEST, message);
        }
        return candidate;
    }

    private void requireUser(BenchmarkUser user) {
        if (user == null) throw new ApiException(HttpStatus.UNAUTHORIZED, "请先登录");
    }

    private Path userRoot(BenchmarkUser user) {
        if (user == null) return outputRoot.resolve("anonymous");
        String id = user.getId().replaceAll("[^A-Za-z0-9._-]", "_");
        return outputRoot.resolve(id).normalize();
    }

    private boolean storageReady() {
        try {
            Files.createDirectories(outputRoot);
            return Files.isWritable(outputRoot);
        } catch (IOException exception) {
            return false;
        }
    }

    private boolean tasksReady() {
        return Files.isRegularFile(tasksPath);
    }

    private int taskCount() {
        try {
            JsonNode tasks = mapper.readTree(tasksPath.toFile()).path("tasks");
            return tasks.isArray() ? tasks.size() : 0;
        } catch (IOException exception) {
            return 0;
        }
    }

    private synchronized ToolStatus currentTools() {
        if (Instant.now().isBefore(toolsCheckedAt.plusSeconds(10)) && cachedTools != null) {
            return cachedTools;
        }
        if (!properties.enabled()) {
            cachedTools = new ToolStatus(false, runnerVersion(), "当前部署未启用本机离线测评",
                    false, "", "当前部署未启用本机 Docker 检测", List.of());
            toolsCheckedAt = Instant.now();
            return cachedTools;
        }
        CommandResult node = probe(List.of(properties.nodeCommandOrDefault(), "--version"));
        boolean runnerFile = Files.isRegularFile(runnerCli);
        String runnerVersion = runnerVersion();
        boolean runnerAvailable = runnerFile && node.ok();
        String runnerMessage = runnerAvailable
                ? "本机 Node 与 Runner 可用"
                : !runnerFile ? "未找到离线 Runner"
                : "未找到 Node.js。请安装 Node.js 或检查本机 PATH";
        String dockerCommand = properties.dockerCommandOrDefault();
        CommandResult docker = probe(List.of(dockerCommand, "version", "--format", "{{.Server.Version}}"));
        List<String> images = List.of();
        String dockerMessage;
        if (docker.ok()) {
            CommandResult imageList = probe(List.of(dockerCommand, "image", "ls", "--format",
                    "{{.Repository}}:{{.Tag}}"));
            if (imageList.ok()) {
                images = imageList.output().lines().map(String::trim).filter(line -> !line.isBlank()).toList();
            }
            dockerMessage = "Docker Engine " + docker.output().trim() + " 可用";
        } else {
            dockerMessage = "127".equals(docker.exitCode())
                    ? "Docker 不可用：未找到 docker 命令，请安装并启动 Docker Desktop"
                    : "Docker 不可用：" + docker.message();
        }
        cachedTools = new ToolStatus(runnerAvailable, runnerVersion, runnerMessage,
                docker.ok(), docker.ok() ? docker.output().trim() : "", dockerMessage, images);
        toolsCheckedAt = Instant.now();
        return cachedTools;
    }

    private String hostOutputRoot(ToolStatus tools) {
        String configured = properties.hostOutputDirectoryOrDefault();
        if (!configured.isBlank()) return configured;
        if (!containerized() || !tools.dockerAvailable()) return null;
        String hostname = System.getenv("HOSTNAME");
        if (hostname == null || hostname.isBlank()) return null;
        CommandResult inspect = probe(List.of(properties.dockerCommandOrDefault(),
                "inspect", "--format", "{{json .Mounts}}", hostname));
        if (!inspect.ok()) return null;
        try {
            JsonNode mounts = mapper.readTree(inspect.output());
            if (!mounts.isArray()) return null;
            for (JsonNode mount : mounts) {
                String source = mount.path("Source").asText("");
                String destinationText = mount.path("Destination").asText("");
                if (source.isBlank() || destinationText.isBlank()) continue;
                Path destination = Path.of(destinationText).toAbsolutePath().normalize();
                if (!outputRoot.startsWith(destination)) continue;
                Path relative = destination.relativize(outputRoot);
                String suffix = relative.toString().replace('\\', '/');
                String prefix = source.replace('\\', '/').replaceAll("/+$", "");
                return suffix.isBlank() ? prefix : prefix + "/" + suffix;
            }
        } catch (IOException ignored) {
            return null;
        }
        return null;
    }

    static String mapHostPath(Path localPath, Path localRoot, String hostRoot) {
        if (hostRoot == null || hostRoot.isBlank()) return null;
        Path normalized = localPath.toAbsolutePath().normalize();
        Path normalizedRoot = localRoot.toAbsolutePath().normalize();
        if (!normalized.startsWith(normalizedRoot)) return null;
        String suffix = normalizedRoot.relativize(normalized).toString().replace('\\', '/');
        String prefix = hostRoot.replace('\\', '/').replaceAll("/+$", "");
        return suffix.isBlank() ? prefix : prefix + "/" + suffix;
    }

    private boolean containerized() {
        return Files.isRegularFile(Path.of("/.dockerenv"));
    }

    private CommandResult probe(List<String> command) {
        try {
            Process process = new ProcessBuilder(command)
                    .redirectErrorStream(true)
                    .start();
            boolean finished = process.waitFor(COMMAND_PROBE_TIMEOUT.toMillis(), TimeUnit.MILLISECONDS);
            String output;
            try (var reader = process.inputReader(StandardCharsets.UTF_8)) {
                output = reader.lines().limit(80).reduce("", (left, right) ->
                        left.isEmpty() ? right : left + "\n" + right);
            }
            if (!finished) {
                process.destroyForcibly();
                return new CommandResult(false, "-1", "命令超时", output);
            }
            return new CommandResult(process.exitValue() == 0, Integer.toString(process.exitValue()),
                    output.strip(), output);
        } catch (IOException exception) {
            return new CommandResult(false, "127", exception.getMessage(), "");
        } catch (InterruptedException exception) {
            Thread.currentThread().interrupt();
            return new CommandResult(false, "130", "检查被中断", "");
        }
    }

    private String runnerVersion() {
        try {
            return mapper.readTree(projectRoot.resolve("runner/package.json").toFile())
                    .path("version").asText("unknown");
        } catch (IOException exception) {
            return "unknown";
        }
    }

    private void buildJudge(JudgeBuild build) {
        Path context = null;
        try {
            Path buildRoot = projectRoot.resolve("var/offline-build");
            Files.createDirectories(buildRoot);
            context = Files.createTempDirectory(buildRoot, "judge-");
            build.contextPath = context;
            build.setStatus("preparing", "正在准备 Judge 构建上下文");
            copyTree(judgeSuitePath, context.resolve("suite"));
            Files.copy(judgeDockerfile, context.resolve("Dockerfile"), StandardCopyOption.REPLACE_EXISTING);

            int buildExit = runJudgeCommand(build, "building", "正在构建 Judge 镜像", List.of(
                    properties.dockerCommandOrDefault(), "build",
                    "--pull=false",
                    "--file", context.resolve("Dockerfile").toString(),
                    "--tag", properties.judgeImageOrDefault(),
                    context.toString()), Duration.ofMinutes(30));
            if (buildExit != 0) {
                build.fail("Docker 镜像构建失败，退出码 " + buildExit);
                return;
            }

            Files.createDirectories(judgePackageDirectory);
            Path target = judgePackagePath();
            Path temporary = target.resolveSibling(target.getFileName() + ".tmp");
            Files.deleteIfExists(temporary);
            int saveExit = runJudgeCommand(build, "exporting", "正在导出可下载的 Judge 镜像包", List.of(
                    properties.dockerCommandOrDefault(), "save",
                    "--output", temporary.toString(),
                    properties.judgeImageOrDefault()), Duration.ofMinutes(20));
            if (saveExit != 0) {
                Files.deleteIfExists(temporary);
                build.fail("Docker 镜像导出失败，退出码 " + saveExit);
                return;
            }
            Files.move(temporary, target, StandardCopyOption.REPLACE_EXISTING);
            cachedJudgePackage = null;
            judgePackageCheckedAt = Instant.EPOCH;
            toolsCheckedAt = Instant.EPOCH;
            build.complete();
        } catch (Exception exception) {
            build.fail("Judge 镜像包生成失败：" + safeMessage(exception));
        } finally {
            build.process = null;
            if (context != null) deleteTree(context);
        }
    }

    private int runJudgeCommand(JudgeBuild build, String status, String message,
                                List<String> command, Duration timeout)
            throws IOException, InterruptedException {
        build.setStatus(status, message);
        build.append("$ " + String.join(" ", command));
        Process process = new ProcessBuilder(command)
                .directory(projectRoot.toFile())
                .redirectErrorStream(true)
                .start();
        build.process = process;
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(
                process.getInputStream(), StandardCharsets.UTF_8))) {
            String line;
            while ((line = reader.readLine()) != null) build.append(line);
        }
        if (!process.waitFor(timeout.toMillis(), TimeUnit.MILLISECONDS)) {
            process.descendants().forEach(ProcessHandle::destroyForcibly);
            process.destroyForcibly();
            throw new IOException("Docker 命令执行超时");
        }
        return process.exitValue();
    }

    private void copyTree(Path source, Path target) throws IOException {
        if (!Files.isDirectory(source)) throw new IOException("Judge 评分套件目录不存在");
        Files.walkFileTree(source, new SimpleFileVisitor<>() {
            @Override
            public FileVisitResult preVisitDirectory(Path directory, BasicFileAttributes attributes)
                    throws IOException {
                Files.createDirectories(target.resolve(source.relativize(directory)));
                return FileVisitResult.CONTINUE;
            }

            @Override
            public FileVisitResult visitFile(Path file, BasicFileAttributes attributes) throws IOException {
                Files.copy(file, target.resolve(source.relativize(file)), StandardCopyOption.REPLACE_EXISTING);
                return FileVisitResult.CONTINUE;
            }
        });
    }

    private void deleteTree(Path root) {
        try (Stream<Path> paths = Files.walk(root)) {
            paths.sorted(Comparator.reverseOrder()).forEach(path -> {
                try {
                    Files.deleteIfExists(path);
                } catch (IOException ignored) {
                    // The generated archive is independent of build-context cleanup.
                }
            });
        } catch (IOException ignored) {
            // Treat leftover private build context as a non-fatal cleanup issue.
        }
    }

    private boolean canBuildJudge(ToolStatus tools) {
        return properties.enabled() && tools.dockerAvailable()
                && Files.isDirectory(judgeSuitePath) && Files.isRegularFile(judgeDockerfile);
    }

    private String judgePackageMessage(ToolStatus tools, PackageInfo info) {
        if (info.available()) return "Judge 镜像包已生成，可以直接下载";
        if (!properties.enabled()) return "当前部署未启用本机离线测评";
        if (!Files.isDirectory(judgeSuitePath)) return "当前部署未配置私有 Judge 评分套件";
        if (!Files.isRegularFile(judgeDockerfile)) return "未找到 Judge Dockerfile";
        if (!tools.dockerAvailable()) return tools.dockerMessage();
        return "可以通过本站生成固定版本的 Judge 镜像包";
    }

    private String judgePackageFilenameForTag() {
        return properties.judgeImageOrDefault().replaceAll("[^A-Za-z0-9._-]+", "-") + ".tar";
    }

    private Path judgePackagePath() {
        return judgePackageDirectory.resolve(judgePackageFilenameForTag()).normalize();
    }

    private synchronized PackageInfo judgePackageInfo() {
        if (Instant.now().isBefore(judgePackageCheckedAt.plusSeconds(10)) && cachedJudgePackage != null) {
            return cachedJudgePackage;
        }
        Path archive = judgePackagePath();
        if (!Files.isRegularFile(archive)) {
            cachedJudgePackage = PackageInfo.missing();
        } else {
            try {
                cachedJudgePackage = new PackageInfo(true, archive.getFileName().toString(),
                        Files.size(archive), sha256(archive), archive);
            } catch (IOException exception) {
                cachedJudgePackage = PackageInfo.missing();
            }
        }
        judgePackageCheckedAt = Instant.now();
        return cachedJudgePackage;
    }

    private ObjectNode judgeBuildObject(JudgeBuild build) {
        ObjectNode result = mapper.createObjectNode();
        result.put("active", build != null && build.alive());
        result.put("status", build == null ? "idle" : build.status());
        result.put("message", build == null ? "" : build.message());
        result.put("startedAt", build == null ? null : build.startedAt.toString());
        result.put("finishedAt", build == null || build.finishedAt == null ? null : build.finishedAt.toString());
        result.put("logs", build == null ? "" : build.logText());
        return result;
    }

    private String safeMessage(Exception exception) {
        String message = exception.getMessage();
        return message == null || message.isBlank() ? exception.getClass().getSimpleName()
                : message.replaceAll("\\s+", " ").trim();
    }

    private synchronized PackageInfo packageInfo() {
        if (Instant.now().isBefore(packageCheckedAt.plusSeconds(30)) && cachedPackage != null) {
            return cachedPackage;
        }
        Path directory = projectRoot.resolve("target/offline-package");
        if (!Files.isDirectory(directory)) {
            cachedPackage = PackageInfo.missing();
            packageCheckedAt = Instant.now();
            return cachedPackage;
        }
        try (Stream<Path> paths = Files.list(directory)) {
            Path archive = paths.filter(Files::isRegularFile)
                    .filter(path -> {
                        String name = path.getFileName().toString();
                        return name.startsWith("CryptoBench-Offline-") && name.endsWith(".zip");
                    })
                    .max(Comparator.comparingLong(this::lastModified))
                    .orElse(null);
            if (archive == null) {
                cachedPackage = PackageInfo.missing();
                packageCheckedAt = Instant.now();
                return cachedPackage;
            }
            String digest = sha256(archive);
            cachedPackage = new PackageInfo(true, archive.getFileName().toString(),
                    Files.size(archive), digest, archive);
            packageCheckedAt = Instant.now();
            return cachedPackage;
        } catch (IOException exception) {
            cachedPackage = PackageInfo.missing();
            packageCheckedAt = Instant.now();
            return cachedPackage;
        }
    }

    private long lastModified(Path path) {
        try {
            return Files.getLastModifiedTime(path).toMillis();
        } catch (IOException exception) {
            return 0;
        }
    }

    private String sha256(Path path) {
        try (var input = Files.newInputStream(path)) {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            byte[] buffer = new byte[1024 * 1024];
            int read;
            while ((read = input.read(buffer)) >= 0) digest.update(buffer, 0, read);
            return HexFormat.of().formatHex(digest.digest());
        } catch (Exception exception) {
            return "";
        }
    }

    private Path resolveConfigured(String value) {
        Path path = Path.of(value);
        return (path.isAbsolute() ? path : projectRoot.resolve(path)).normalize();
    }

    @PreDestroy
    public void shutdown() {
        LiveRun live = activeRun;
        if (live != null && live.alive()) {
            live.cancelled.set(true);
            live.process.descendants().forEach(ProcessHandle::destroyForcibly);
            live.process.destroyForcibly();
        }
        JudgeBuild build = judgeBuild;
        if (build != null && build.alive()) {
            Process process = build.process;
            if (process != null) {
                process.descendants().forEach(ProcessHandle::destroyForcibly);
                process.destroyForcibly();
            }
        }
    }

    private final class JudgeBuild {
        private final String id = "judge-" + STAMP.format(Instant.now()) + "-"
                + UUID.randomUUID().toString().substring(0, 8);
        private final String ownerId;
        private final Instant startedAt = Instant.now();
        private final StringBuilder log = new StringBuilder();
        private volatile Process process;
        private volatile Path contextPath;
        private volatile String status = "preparing";
        private volatile String message = "等待开始生成";
        private volatile Instant finishedAt;

        private JudgeBuild(String ownerId) {
            this.ownerId = ownerId;
        }

        private synchronized void setStatus(String value, String nextMessage) {
            status = value;
            message = nextMessage;
        }

        private synchronized void append(String line) {
            if (line == null || line.isBlank()) return;
            log.append(line).append('\n');
            int excess = log.length() - properties.maxLogBytesOrDefault();
            if (excess > 0) log.delete(0, Math.min(excess, log.length()));
        }

        private void complete() {
            setStatus("completed", "Judge 镜像包已生成");
            finishedAt = Instant.now();
        }

        private void fail(String reason) {
            append(reason);
            setStatus("failed", reason);
            finishedAt = Instant.now();
        }

        private boolean alive() {
            return !Set.of("completed", "failed").contains(status);
        }

        private synchronized String status() {
            return status;
        }

        private synchronized String message() {
            return message;
        }

        private synchronized String logText() {
            return log.toString();
        }
    }

    private LiveRun restoreLiveRun(Path root) {
        Path metadata = root.resolve("ui-run.json");
        if (!Files.isRegularFile(metadata)) return null;
        try {
            JsonNode value = mapper.readTree(metadata.toFile());
            String runId = value.path("runId").asText(root.getFileName().toString());
            String ownerId = value.path("ownerId").asText("");
            Instant startedAt = Instant.parse(value.path("startedAt").asText(Instant.EPOCH.toString()));
            Instant finishedAt = value.path("finishedAt").isTextual()
                    ? Instant.parse(value.path("finishedAt").asText()) : null;
            LiveRun restored = new LiveRun(runId, ownerId, root, root.resolve("runner.log"), null,
                    value.path("scope").asText("sample"),
                    value.path("limit").asInt(8),
                    value.path("seed").asInt(42),
                    value.path("budget").asText("standard"),
                    value.path("judgeImage").asText(properties.judgeImageOrDefault()),
                    value.path("agentName").asText(""),
                    value.path("allowNetwork").asBoolean(false),
                    startedAt);
            restored.status = value.path("status").asText("unknown");
            restored.finishedAt = finishedAt;
            if (value.path("exitCode").isInt()) restored.exitCode = value.path("exitCode").asInt();
            Path report = findReport(root);
            if (report != null) {
                JsonNode reportNode = mapper.readTree(report.toFile());
                restored.completedTasks = reportNode.path("summary").path("total").asInt();
            }
            if (Files.isRegularFile(restored.logPath)) {
                restored.log.append(Files.readString(restored.logPath, StandardCharsets.UTF_8));
            }
            return restored;
        } catch (Exception ignored) {
            return null;
        }
    }

    private final class LiveRun {
        private final String runId;
        private final String ownerId;
        private final Path root;
        private final Path logPath;
        private final Process process;
        private final String scope;
        private final int limit;
        private final int seed;
        private final String budget;
        private final String judgeImage;
        private final String agentName;
        private final boolean allowNetwork;
        private final Instant startedAt;
        private final AtomicBoolean cancelled = new AtomicBoolean();
        private final StringBuilder log = new StringBuilder();
        private volatile String status = "running";
        private volatile String currentTask = "";
        private volatile int exitCode = Integer.MIN_VALUE;
        private volatile Instant finishedAt;
        private volatile int completedTasks;

        private LiveRun(String runId, String ownerId, Path root, Path logPath, Process process,
                        String scope, int limit, int seed, String budget, String judgeImage,
                        String agentName, boolean allowNetwork) {
            this(runId, ownerId, root, logPath, process, scope, limit, seed, budget, judgeImage,
                    agentName, allowNetwork, Instant.now());
        }

        private LiveRun(String runId, String ownerId, Path root, Path logPath, Process process,
                        String scope, int limit, int seed, String budget, String judgeImage,
                        String agentName, boolean allowNetwork, Instant startedAt) {
            this.runId = runId;
            this.ownerId = ownerId;
            this.root = root;
            this.logPath = logPath;
            this.process = process;
            this.scope = scope;
            this.limit = limit;
            this.seed = seed;
            this.budget = budget;
            this.judgeImage = judgeImage;
            this.agentName = agentName;
            this.allowNetwork = allowNetwork;
            this.startedAt = startedAt;
        }

        private boolean alive() {
            return process != null && process.isAlive();
        }

        private synchronized void append(String line) {
            String value = line == null ? "" : line;
            log.append(value).append('\n');
            int excess = log.length() - properties.maxLogBytesOrDefault();
            if (excess > 0) log.delete(0, Math.min(excess, log.length()));
            if (value.contains("任务开始：")) {
                int marker = value.indexOf("任务开始：");
                currentTask = value.substring(marker + "任务开始：".length()).trim();
            }
            if (value.contains("任务完成：") || value.contains("任务失败：")) {
                completedTasks++;
            }
            if (value.contains("离线测评完成：")) currentTask = "正在整理本地报告";
        }

        private synchronized String logText() {
            return log.toString();
        }

        private long elapsedSeconds() {
            Instant end = finishedAt == null ? Instant.now() : finishedAt;
            return Math.max(0, Duration.between(startedAt, end).toSeconds());
        }

        private int completedTasks() {
            return completedTasks;
        }
    }

    private record CommandResult(boolean ok, String exitCode, String message, String output) {
    }

    private record ToolStatus(boolean runnerAvailable, String runnerVersion, String runnerMessage,
                              boolean dockerAvailable, String dockerVersion, String dockerMessage,
                              List<String> images) {
    }

    private record PackageInfo(boolean available, String filename, long bytes, String sha256, Path path) {
        private static PackageInfo missing() {
            return new PackageInfo(false, "", 0, "", null);
        }
    }
}
