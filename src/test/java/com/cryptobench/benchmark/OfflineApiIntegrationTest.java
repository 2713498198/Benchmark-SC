package com.cryptobench.benchmark;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.http.Cookie;
import java.util.HashMap;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.HttpMethod;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders;

import static org.assertj.core.api.Assertions.assertThat;

@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
class OfflineApiIntegrationTest {
    @Autowired MockMvc mvc;
    @Autowired ObjectMapper mapper;

    @Test
    void exposesStatusButRequiresAuthenticationForLocalProcesses() throws Exception {
        Client anonymous = new Client();
        MvcResult status = anonymous.send("GET", "/api/offline/status", null);
        assertThat(status.getResponse().getStatus()).isEqualTo(200);
        JsonNode body = anonymous.json(status);
        assertThat(body.path("localOnly").asBoolean()).isTrue();
        assertThat(body.path("enabled").asBoolean()).isFalse();
        assertThat(body.path("offlineCommand").asText()).isEqualTo("cryptobench-runner.cmd offline");
        assertThat(body.has("recentRuns")).isFalse();
        assertThat(body.path("judgePackage").path("ready").asBoolean()).isFalse();
        assertThat(body.path("judgePackage").path("buildable").asBoolean()).isFalse();

        assertThat(anonymous.send("POST", "/api/offline/runs", validRunBody()).getResponse().getStatus())
                .isEqualTo(401);
        assertThat(anonymous.send("GET", "/api/offline/reports", null).getResponse().getStatus())
                .isEqualTo(401);
        assertThat(anonymous.send("GET", "/api/offline/package/download", null).getResponse().getStatus())
                .isEqualTo(401);
        assertThat(anonymous.send("GET", "/api/offline/package/judge", null).getResponse().getStatus())
                .isEqualTo(401);
        assertThat(anonymous.send("POST", "/api/offline/package/judge/build", null).getResponse().getStatus())
                .isEqualTo(401);
    }

    @Test
    void authenticatedStartHonorsDisabledLocalBridge() throws Exception {
        Client user = registeredClient();
        MvcResult status = user.send("GET", "/api/offline/status", null);
        assertThat(user.json(status).path("enabled").asBoolean()).isFalse();
        assertThat(user.json(status).path("recentRuns").isArray()).isTrue();

        MvcResult started = user.send("POST", "/api/offline/runs", validRunBody());
        assertThat(started.getResponse().getStatus()).isEqualTo(503);
        assertThat(user.json(started).path("error").asText()).contains("未启用");

        MvcResult judgeBuild = user.send("POST", "/api/offline/package/judge/build", null);
        assertThat(judgeBuild.getResponse().getStatus()).isEqualTo(503);
        assertThat(user.json(judgeBuild).path("error").asText()).contains("未启用");
    }

    private Map<String, Object> validRunBody() {
        return Map.of(
                "agentConfig", Map.of(
                        "name", "Test Agent",
                        "model", "test-agent",
                        "adapter", "docker-command",
                        "image", "cryptobench-test-agent:1",
                        "network", "none",
                        "stdin", "prompt",
                        "output", "json"),
                "scope", "sample",
                "limit", 1,
                "seed", 42,
                "budget", "standard",
                "judgeImage", "cryptobench-offline-judge:4.2.0",
                "agentName", "Test Agent",
                "allowNetwork", false);
    }

    private Client registeredClient() throws Exception {
        Client client = new Client();
        MvcResult result = client.send("POST", "/api/auth/register", Map.of(
                "name", "Offline User",
                "email", UUID.randomUUID() + "@example.com",
                "password", "test-password"));
        assertThat(result.getResponse().getStatus()).isEqualTo(201);
        return client;
    }

    private class Client {
        private final Map<String, Cookie> cookies = new HashMap<>();

        MvcResult send(String method, String path, Object body) throws Exception {
            var request = MockMvcRequestBuilders.request(HttpMethod.valueOf(method), path);
            if (!"GET".equals(method)) {
                JsonNode csrf = json(send("GET", "/api/auth/csrf", null));
                request.header(csrf.path("headerName").asText(), csrf.path("token").asText());
            }
            if (!cookies.isEmpty()) request.cookie(cookies.values().toArray(Cookie[]::new));
            if (body != null) request.contentType("application/json").content(mapper.writeValueAsBytes(body));
            MvcResult result = mvc.perform(request).andReturn();
            for (Cookie cookie : result.getResponse().getCookies()) cookies.put(cookie.getName(), cookie);
            return result;
        }

        JsonNode json(MvcResult result) throws Exception {
            return mapper.readTree(result.getResponse().getContentAsByteArray());
        }
    }
}
