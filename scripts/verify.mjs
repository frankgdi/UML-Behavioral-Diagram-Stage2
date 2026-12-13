/**
 * Group GH / Task 8: one reproducible entry point for every existing and new
 * Stage 2 verification suite. No editor implementation is replaced.
 */
import { spawn } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { resolve, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { preview } from 'vite';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
if (args.some(arg => arg !== '--core')) {
  console.error('Usage: node scripts/verify.mjs [--core]');
  process.exit(2);
}
const core = args.includes('--core');
const startedAt = new Date().toISOString();
const out = resolve(root, 'verification-results', startedAt.replace(/[:.]/g, '-'));
await mkdir(out, { recursive: true });
const report = { startedAt, mode: core ? 'core (browser tests explicitly excluded)' : 'full', stages: [] };
const nm = name => resolve(root, 'node_modules', name);
const node = process.execPath;

async function run(name, command, argv, extraEnv = {}) {
  const start = Date.now();
  const output = [];
  const log = name + '.log';
  console.log('RUN ', name);
  const result = await new Promise(resolve => {
    const child = spawn(command, argv, {
      cwd: root, env: { ...process.env, ...extraEnv }, stdio: ['ignore', 'pipe', 'pipe'],
    });
    child.stdout.on('data', chunk => output.push(chunk));
    child.stderr.on('data', chunk => output.push(chunk));
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; child.kill('SIGKILL'); }, 300_000);
    child.on('error', error => output.push(Buffer.from(String(error) + '\n')));
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      resolve({ code, signal, timedOut });
    });
  });
  await writeFile(resolve(out, log), Buffer.concat(output));
  const stage = { name, status: result.code === 0 && !result.timedOut ? 'passed' : 'failed',
    exitCode: result.code, signal: result.signal, timedOut: result.timedOut, durationMs: Date.now() - start, log };
  report.stages.push(stage);
  console.log(stage.status.toUpperCase(), name, '(' + stage.durationMs + 'ms)');
  if (stage.status === 'failed') {
    console.error(Buffer.concat(output).toString().split('\n').slice(-20).join('\n'));
  }
  return stage;
}
function skip(name, reason) {
  report.stages.push({ name, status: 'skipped', reason });
  console.log('SKIP', name, '-', reason);
}
await run('typecheck', node, [nm('typescript/bin/tsc'), '--noEmit']);
const vitest = await run('vitest', node, [
  nm('vitest/vitest.mjs'), 'run', '--reporter=default', '--reporter=json',
  '--outputFile.json=' + resolve(out, 'vitest.json'),
]);
try {
  const json = JSON.parse(await readFile(resolve(out, 'vitest.json'), 'utf8'));
  vitest.counts = {
    files: json.testResults.length, total: json.numTotalTests,
    passed: json.numPassedTests, failed: json.numFailedTests,
    skipped: json.numPendingTests + (json.numTodoTests || 0),
  };
  // An empty/missing or incomplete test run is not evidence of a pass.
  if (vitest.counts.total === 0 || vitest.counts.failed > 0 || !json.success) vitest.status = 'failed';
  console.log('     Vitest:', JSON.stringify(vitest.counts));
} catch (error) {
  vitest.status = 'failed';
  vitest.reason = 'Missing or invalid Vitest report: ' + error.message;
}
const build = await run('production-build', node, [nm('vite/bin/vite.js'), 'build']);

const jsBrowserSuites = ['stage2-regression', 'o3-modification', 'rs-conversion', 'gh-native-roundtrip'];
const pythonSuite = 'ip-activity-hierarchy';
if (core || build.status !== 'passed') {
  const why = core ? 'Explicit --core option; not browser-verified' : 'Blocked by failed production build';
  for (const name of [...jsBrowserSuites, pythonSuite]) skip(name, why);
} else {
  for (const name of jsBrowserSuites) {
    await run(name, node, [resolve(root, 'tests/browser', name + '.mjs')], { FO_BROWSER_EVIDENCE: resolve(out, 'screenshots') });
  }
  // The Python suite has its own browser client but shares the same production
  // build and, by default, the same installed Chromium binary.
  let server;
  try {
    server = await preview({ root, preview: { host: '127.0.0.1', port: 0 } });
    const executablePath = process.env.CHROME_PATH ||
      (process.env.O3_BROWSER_CHANNEL ? '' : chromium.executablePath());
    await run(pythonSuite, process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3'), [
      resolve(root, 'scripts/e2e_activity_hierarchy.py'),
      'http://127.0.0.1:' + server.httpServer.address().port + '/',
      resolve(out, 'screenshots'),
    ], executablePath ? { CHROME_PATH: executablePath } : {});
  } catch (error) {
    report.stages.push({ name: pythonSuite, status: 'failed', reason: String(error) });
  } finally {
    if (server) await new Promise(resolve => server.httpServer.close(resolve));
  }
}
report.finishedAt = new Date().toISOString();
report.success = report.stages.every(stage => stage.status !== 'failed') &&
  (core || report.stages.every(stage => stage.status === 'passed'));
await writeFile(resolve(out, 'summary.json'), JSON.stringify(report, null, 2) + '\n');
const rows = report.stages.map(stage => {
  const evidence = stage.counts ? JSON.stringify(stage.counts) : stage.reason || (stage.log ? '[' + stage.log + '](' + stage.log + ')' : '');
  return '| ' + stage.name + ' | ' + stage.status + ' | ' + evidence.replaceAll('|', '\\|').replaceAll('\n', ' ') + ' |';
});
await writeFile(resolve(out, 'summary.md'), [
  '# Stage 2 verification', '', '- Mode: ' + report.mode, '- Started: ' + startedAt,
  '- Result: **' + (report.success ? core ? 'CORE PASSED (browser unverified)' : 'PASSED' : 'FAILED') + '**', '',
  '| Stage | Result | Evidence |', '| --- | --- | --- |', ...rows, '',
  'Passing these cases does not establish complete UML/SysML semantic coverage. See docs/GH_TASK8_VERIFICATION.md.',
].join('\n') + '\n');
console.log('Report:', relative(root, out) + '/summary.md');
process.exitCode = report.success ? 0 : 1;
