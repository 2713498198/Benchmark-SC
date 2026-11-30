package com.cryptobench.benchmark.config;

import org.springframework.boot.context.properties.ConfigurationProperties;

/**
 * Controls the local-only offline Runner bridge.
 *
 * <p>The browser never supplies a command, working directory, or arbitrary
 * executable. The service combines trusted configuration with a small,
 * validated set of Runner options.</p>
 */
@ConfigurationProperties(prefix = "benchmark.offline")
public record OfflineEvaluationProperties(
        boolean enabled,
        String nodeCommand,
        String dockerCommand,
        String runnerCli,
        String tasksPath,
        String publicRoot,
        String outputDirectory,
        String hostOutputDirectory,
        String judgeSuitePath,
        String judgeDockerfile,
        String judgePackageDirectory,
        String judgeImage,
        String runtimeImage,
        int maxLogBytes) {

    public String nodeCommandOrDefault() {
        return text(nodeCommand, "node");
    }

    public String dockerCommandOrDefault() {
        return text(dockerCommand, "docker");
    }

    public String runnerCliOrDefault() {
        return text(runnerCli, "runner/src/cli.mjs");
    }

    public String tasksPathOrDefault() {
        return text(tasksPath, "src/main/resources/evaluation/cryptobench-sc-v4/4.2.0/tasks.json");
    }

    public String publicRootOrDefault() {
        return text(publicRoot, "src/main/resources/static/data/cryptobench-sc-v4/4.2.0");
    }

    public String outputDirectoryOrDefault() {
        return text(outputDirectory, "var/offline-results");
    }

    public String hostOutputDirectoryOrDefault() {
        return text(hostOutputDirectory, "");
    }

    public String judgeSuitePathOrDefault() {
        return text(judgeSuitePath, "private/v4-suite");
    }

    public String judgeDockerfileOrDefault() {
        return text(judgeDockerfile, "docker/offline-judge.Dockerfile");
    }

    public String judgePackageDirectoryOrDefault() {
        return text(judgePackageDirectory, "var/offline-packages");
    }

    public String judgeImageOrDefault() {
        return text(judgeImage, "cryptobench-offline-judge:4.2.0");
    }

    public String runtimeImageOrDefault() {
        return text(runtimeImage, "cryptobench-agent-runtime:4.2.0");
    }

    public int maxLogBytesOrDefault() {
        return maxLogBytes > 0 ? maxLogBytes : 524_288;
    }

    private static String text(String value, String fallback) {
        return value == null || value.isBlank() ? fallback : value.trim();
    }
}
