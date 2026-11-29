package com.cryptobench.benchmark.offline.dto;

import com.fasterxml.jackson.databind.JsonNode;

/**
 * Browser-editable subset of the offline Runner command line.
 *
 * <p>Paths and executables remain server configuration. The request carries
 * only the Agent definition and benchmark choices shown in the UI.</p>
 */
public record OfflineRunRequest(
        JsonNode agentConfig,
        String scope,
        Integer limit,
        Integer seed,
        String budget,
        String judgeImage,
        String agentName,
        boolean allowNetwork) {
}
