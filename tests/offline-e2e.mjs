import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {access, cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';

const root = resolve('.');
const suite = join(root, 'private/v4-suite');
const runtimeImage = 'cryptobench-agent-runtime:e2e';
const agentImage = 'cryptobench-offline-e2e-agent:local';
const judgeImage = 'cryptobench-offline-judge:e2e';
const requireDocker = process.env.CRYPTOBENCH_REQUIRE_DOCKER_E2E === '1';

function execute(command, args, options = {}) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(command, args, {
      cwd: options.cwd || root,
      env: {...process.env, ...(options.env || {})},
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    const timeout = setTimeout(() => {
      child.kill('SIGTERM');
      setTimeout(() => child.kill('SIGKILL'), 2000).unref?.();
    }, options.timeoutMs || 1_800_000);
    timeout.unref?.();
    child.stdout.on('data', chunk => {
      stdout += chunk;
      if (options.stream) process.stdout.write(chunk);
    });
    child.stderr.on('data', chunk => {
      stderr += chunk;
      if (options.stream) process.stderr.write(chunk);
    });
    child.on('error', reject);
    child.on('close', code => {
      clearTimeout(timeout);
      if (code === 0) return resolvePromise({stdout, stderr});
      reject(new Error(`${command} ${args.join(' ')} failed (${code})\n${stderr || stdout}`));
    });
  });
}

async function dockerAvailable() {
  try {
    await execute('docker', ['info', '--format', '{{.ServerVersion}}'], {timeoutMs: 20_000});
    return true;
  } catch {
    return false;
  }
}

const available = await dockerAvailable();
if (!available) {
  const message = 'offline Docker E2E skipped: Docker Engine is not available';
  if (requireDocker) throw new Error(message);
  console.log(message);
  process.exit(0);
}

await access(join(suite, 'scripts/grade_submission.py'));
const temporary = await mkdtemp(join(tmpdir(), 'cryptobench-offline-e2e-'));

try {
  await execute('docker', [
    'build', '--pull=false',
    '--file', join(root, 'docker/offline-agent-base.Dockerfile'),
    '--tag', runtimeImage,
    root,
  ], {stream: true});
  await execute('docker', [
    'build', '--pull=false',
    '--file', join(root, 'tests/fixtures/offline-agent.Dockerfile'),
    '--build-arg', `CRYPTOBENCH_AGENT_BASE=${runtimeImage}`,
    '--tag', agentImage,
    join(root, 'tests/fixtures'),
  ], {stream: true});

  const judgeContext = join(temporary, 'judge');
  await mkdir(judgeContext, {recursive: true});
  await cp(join(root, 'docker/offline-judge.Dockerfile'), join(judgeContext, 'Dockerfile'));
  await cp(suite, join(judgeContext, 'suite'), {recursive: true});
  await execute('docker', [
    'build', '--pull=false',
    '--file', join(judgeContext, 'Dockerfile'),
    '--tag', judgeImage,
    judgeContext,
  ], {stream: true});

  const agentConfig = join(temporary, 'agent.json');
  await writeFile(agentConfig, JSON.stringify({
    name: 'Offline E2E Fixture',
    model: 'offline-e2e-fixture',
    version: '1.0.0',
    adapter: 'docker-command',
    image: agentImage,
    command: '',
    args: [],
    stdin: 'prompt',
    output: 'json',
    network: 'none',
    timeoutSeconds: 120,
  }, null, 2) + '\n', 'utf8');

  const output = join(temporary, 'results');
  await execute(process.execPath, [
    join(root, 'runner/src/cli.mjs'), 'offline',
    '--tasks', join(root, 'src/main/resources/evaluation/cryptobench-sc-v4/4.2.0/tasks.json'),
    '--public-root', join(root, 'src/main/resources/static/data/cryptobench-sc-v4/4.2.0'),
    '--agent-config', agentConfig,
    '--judge-image', judgeImage,
    '--scope', 'sample',
    '--limit', '1',
    '--seed', '42',
    '--output', output,
  ], {stream: true});

  const runDirectories = await readdir(output);
  assert.equal(runDirectories.length, 1);
  const report = JSON.parse(await readFile(join(output, runDirectories[0], 'report.json'), 'utf8'));
  assert.equal(report.schema, 'cryptobench-offline-report-v1');
  assert.equal(report.network, 'none');
  assert.equal(report.agent.image, agentImage);
  assert.equal(report.summary.total, 1);
  assert.ok(['passed', 'failed'].includes(report.results[0].status));
  assert.notEqual(report.results[0].error?.code, 'docker_failed');
  assert.notEqual(report.results[0].status, 'validator_error');
  assert.doesNotMatch(report.results[0].verification?.reason || '', /验证器执行失败/);
  console.log('offline Docker E2E passed with local Agent and Judge images');
} finally {
  for (const image of [agentImage, judgeImage, runtimeImage]) {
    try {
      await execute('docker', ['image', 'rm', image], {timeoutMs: 60_000});
    } catch {}
  }
  await rm(temporary, {recursive: true, force: true});
}
