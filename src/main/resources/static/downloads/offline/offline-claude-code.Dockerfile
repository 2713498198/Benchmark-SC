ARG CRYPTOBENCH_AGENT_BASE=cryptobench-agent-runtime:4.2.0
FROM ${CRYPTOBENCH_AGENT_BASE}

ARG CLAUDE_CODE_VERSION
USER root
RUN test -n "$CLAUDE_CODE_VERSION" \
    && npm install --global @anthropic-ai/claude-code@${CLAUDE_CODE_VERSION} \
    && npm cache clean --force
USER agent
