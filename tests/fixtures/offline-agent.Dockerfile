ARG CRYPTOBENCH_AGENT_BASE=cryptobench-agent-runtime:e2e
FROM ${CRYPTOBENCH_AGENT_BASE}

USER root
COPY --chown=agent:agent offline-agent.mjs /opt/cryptobench/offline-agent.mjs
USER agent

ENTRYPOINT ["node", "/opt/cryptobench/offline-agent.mjs"]
