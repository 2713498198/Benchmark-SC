package com.cryptobench.benchmark.offline.controller;

import com.cryptobench.benchmark.auth.model.BenchmarkUser;
import com.cryptobench.benchmark.offline.dto.OfflineRunRequest;
import com.cryptobench.benchmark.offline.service.OfflineEvaluationService;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.springframework.core.io.Resource;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/**
 * Local-only browser bridge for the checked-in offline Runner.
 */
@RestController
@RequestMapping("/api/offline")
public class OfflineEvaluationController {
    private final OfflineEvaluationService offline;

    public OfflineEvaluationController(OfflineEvaluationService offline) {
        this.offline = offline;
    }

    @GetMapping("/status")
    public ObjectNode status(@AuthenticationPrincipal BenchmarkUser user) {
        return offline.status(user);
    }

    @PostMapping(value = "/runs", consumes = MediaType.APPLICATION_JSON_VALUE)
    @ResponseStatus(HttpStatus.ACCEPTED)
    public ObjectNode start(@AuthenticationPrincipal BenchmarkUser user,
                            @RequestBody OfflineRunRequest request) {
        return offline.start(user, request);
    }

    @GetMapping("/runs/{id}")
    public ObjectNode run(@AuthenticationPrincipal BenchmarkUser user, @PathVariable String id) {
        return offline.run(user, id);
    }

    @PostMapping("/runs/{id}/cancel")
    public ObjectNode cancel(@AuthenticationPrincipal BenchmarkUser user, @PathVariable String id) {
        return offline.cancel(user, id);
    }

    @GetMapping("/reports")
    public ArrayNode reports(@AuthenticationPrincipal BenchmarkUser user) {
        return offline.recentReports(user);
    }

    @GetMapping(value = "/runs/{id}/report.json", produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<Resource> reportJson(@AuthenticationPrincipal BenchmarkUser user,
                                               @PathVariable String id) {
        Resource resource = offline.reportResource(user, id, "report.json");
        return ResponseEntity.ok()
                .contentType(MediaType.APPLICATION_JSON)
                .header(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=\"report.json\"")
                .body(resource);
    }

    @GetMapping(value = "/runs/{id}/report.md", produces = "text/markdown;charset=UTF-8")
    public ResponseEntity<Resource> reportMarkdown(@AuthenticationPrincipal BenchmarkUser user,
                                                   @PathVariable String id) {
        Resource resource = offline.reportResource(user, id, "report.md");
        return ResponseEntity.ok()
                .contentType(MediaType.parseMediaType("text/markdown;charset=UTF-8"))
                .header(HttpHeaders.CONTENT_DISPOSITION, "inline; filename=\"report.md\"")
                .body(resource);
    }

    @GetMapping(value = "/package/download", produces = MediaType.APPLICATION_OCTET_STREAM_VALUE)
    public ResponseEntity<Resource> packageDownload(@AuthenticationPrincipal BenchmarkUser user) {
        Resource resource = offline.packageResource(user);
        return ResponseEntity.ok()
                .contentType(MediaType.APPLICATION_OCTET_STREAM)
                .header(HttpHeaders.CONTENT_DISPOSITION,
                        "attachment; filename=\"" + offline.packageFilename() + "\"")
                .body(resource);
    }

    @PostMapping("/package/judge/build")
    @ResponseStatus(HttpStatus.ACCEPTED)
    public ObjectNode buildJudgePackage(@AuthenticationPrincipal BenchmarkUser user) {
        return offline.buildJudgePackage(user);
    }

    @GetMapping(value = "/package/judge", produces = MediaType.APPLICATION_OCTET_STREAM_VALUE)
    public ResponseEntity<Resource> judgePackageDownload(@AuthenticationPrincipal BenchmarkUser user) {
        Resource resource = offline.judgePackageResource(user);
        return ResponseEntity.ok()
                .contentType(MediaType.APPLICATION_OCTET_STREAM)
                .header(HttpHeaders.CONTENT_DISPOSITION,
                        "attachment; filename=\"" + offline.judgePackageFilename() + "\"")
                .body(resource);
    }
}
