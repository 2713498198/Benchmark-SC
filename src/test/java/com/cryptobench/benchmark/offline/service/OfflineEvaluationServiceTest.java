package com.cryptobench.benchmark.offline.service;

import java.nio.file.Path;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

class OfflineEvaluationServiceTest {
    @Test
    void mapsTheCurrentRunDirectoryWithoutDroppingUserAndRunSegments() {
        Path root = Path.of("/app/var/offline-results");
        Path run = root.resolve("user_1/ui-1");

        assertThat(OfflineEvaluationService.mapHostPath(
                run, root, "D:\\Benchmark\\var\\offline-results"))
                .isEqualTo("D:/Benchmark/var/offline-results/user_1/ui-1");
    }

    @Test
    void refusesToMapPathsOutsideTheConfiguredOutputRoot() {
        assertThat(OfflineEvaluationService.mapHostPath(
                Path.of("/tmp/other"),
                Path.of("/app/var/offline-results"),
                "D:/Benchmark/var/offline-results"))
                .isNull();
    }
}
