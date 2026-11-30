let prompt = '';
for await (const chunk of process.stdin) prompt += chunk;

if (!prompt.includes('CryptoBench')) {
  console.error('offline fixture did not receive a CryptoBench prompt');
  process.exitCode = 1;
} else {
  process.stdout.write(JSON.stringify({
    status: 'completed',
    artifact: {
      answer: 'Offline end-to-end fixture result',
      files: [{
        path: 'logs/offline-agent.txt',
        content: 'Agent executed with network: none\n',
      }],
    },
    evidence: [{
      type: 'fixture',
      content: 'offline fixture completed',
    }],
  }));
}
