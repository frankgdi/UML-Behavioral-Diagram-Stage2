/**
 * Group GH / Task 8: one reproducible entry point for every existing and new
 * Stage 2 verification suite. No editor implementation is replaced.
 */
import { spawn } from 'node:child_process';
import { mkdir, readFile, writeFile, readdir } from 'node:fs/promises';
import { resolve, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, firefox, webkit } from 'playwright-core';
import { browserSuites, verifyResults } from './verification-policy.mjs';
import { withPreview } from '../tests/browser/support.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
if (args.some((arg) => arg !== '--core')) {
  console.error('Usage: node scripts/verify.mjs [--core]');
  process.exit(2);
}
const core = args.includes('--core');
const engine = process.env.GH_BROWSER || 'chromium';
const engines = { chromium, firefox, webkit };
if (!Object.hasOwn(engines, engine)) throw Error('Unknown GH_BROWSER: ' + engine);
const startedAt = new Date().toISOString();
const out = resolve(root, 'verification-results', startedAt.replace(/[:.]/g, '-'));
await mkdir(out, { recursive: true });
const report = { startedAt, engine, mode: core ? 'core (browser tests explicitly excluded)' : 'full', stages: [] };
const nm = (name) => resolve(root, 'node_modules', name);
const node = process.execPath;

async function run(name, command, argv, extraEnv = {}) {
  const start = Date.now();
  const output = [];
  const log = name + '.log';
  console.log('RUN ', name);
  const result = await new Promise((resolve) => {
    const child = spawn(command, argv, {
      cwd: root,
      env: { ...process.env, ...extraEnv },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    child.stdout.on('data', (chunk) => output.push(chunk));
    child.stderr.on('data', (chunk) => output.push(chunk));
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill('SIGKILL');
    }, 300_000);
    child.on('error', (error) => output.push(Buffer.from(String(error) + '\n')));
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      resolve({ code, signal, timedOut });
    });
  });
  await writeFile(resolve(out, log), Buffer.concat(output));
  const stage = {
    name,
    status: result.code === 0 && !result.timedOut ? 'passed' : 'failed',
    exitCode: result.code,
    signal: result.signal,
    timedOut: result.timedOut,
    durationMs: Date.now() - start,
    log,
  };
  report.stages.push(stage);
  if (name !== 'vitest') console.log(stage.status.toUpperCase(), name, '(' + stage.durationMs + 'ms)');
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
  nm('vitest/vitest.mjs'),
  'run',
  '--allowOnly=false',
  '--reporter=default',
  '--reporter=json',
  '--outputFile.json=' + resolve(out, 'vitest.json'),
  ...(core
    ? []
    : [
        '--coverage',
        '--coverage.reporter=json-summary',
        '--coverage.reportsDirectory=' + resolve(out, 'coverage'),
      ]),
]);
try {
  const json = JSON.parse(await readFile(resolve(out, 'vitest.json'), 'utf8'));
  const { counts, complete } = verifyResults(json);
  vitest.counts = counts;
  if (!core) {
    const coverage = JSON.parse(await readFile(resolve(out, 'coverage/coverage-summary.json'), 'utf8'));
    if (!coverage.total?.lines?.total) throw Error('Empty coverage report');
    vitest.coverage = coverage.total;
  }
  if (!complete) {
    vitest.status = 'failed';
    vitest.reason = 'Failed, skipped, empty or incomplete test results; see vitest.json';
  }
} catch (error) {
  vitest.status = 'failed';
  vitest.reason = 'Missing or invalid Vitest or coverage report: ' + error.message;
}
console.log(vitest.status.toUpperCase(), 'vitest', vitest.counts, vitest.reason || '');
const build = await run('production-build', node, [nm('vite/bin/vite.js'), 'build']);

let jsBrowserSuites = [];
try {
  jsBrowserSuites = browserSuites(await readdir(resolve(root, 'tests/browser')));
} catch (error) {
  report.stages.push({ name: 'browser-discovery', status: 'failed', reason: String(error) });
  console.error(error.message);
}
if (core || vitest.status !== 'passed') {
  skip('mutation-smoke', core ? 'Explicit --core option' : 'Clean test baseline required');
} else {
  await run('mutation-smoke', node, [resolve(root, 'scripts/mutation-smoke.mjs')]);
}
const pythonSuite = 'ip-activity-hierarchy';
if (core || build.status !== 'passed') {
  const why = core ? 'Explicit --core option; not browser-verified' : 'Blocked by failed production build';
  for (const name of [...jsBrowserSuites, pythonSuite]) skip(name, why);
} else {
  const screenshots = resolve(out, 'screenshots');
  try {
    await withPreview(async (url) => {
      for (const name of jsBrowserSuites) {
        await run(name, node, [resolve(root, 'tests/browser', name + '.mjs')], {
          FO_BROWSER_EVIDENCE: screenshots,
          GH_VERIFICATION_URL: url,
        });
      }
      const executablePath =
        engine === 'chromium'
          ? process.env.CHROME_PATH || (process.env.O3_BROWSER_CHANNEL ? '' : chromium.executablePath())
          // Python needs its paired WebKit build for protocol compatibility.
          : engine === 'webkit' ? '' : engines[engine].executablePath();
      await run(
        pythonSuite,
        process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3'),
        [resolve(root, 'scripts/e2e_activity_hierarchy.py'), url, screenshots],
        executablePath ? { GH_BROWSER_PATH: executablePath } : {},
      );
    });
  } catch (error) {
    report.stages.push({ name: 'browser-infrastructure', status: 'failed', reason: String(error) });
    for (const name of [...jsBrowserSuites, pythonSuite]) {
      if (!report.stages.some((stage) => stage.name === name)) skip(name, 'Browser infrastructure failed');
    }
  }
}
report.finishedAt = new Date().toISOString();
report.success =
  report.stages.every((stage) => stage.status !== 'failed') &&
  (core || report.stages.every((stage) => stage.status === 'passed'));
await writeFile(resolve(out, 'summary.json'), JSON.stringify(report, null, 2) + '\n');
const rows = report.stages.map((stage) => {
  const evidence = [
    stage.counts && JSON.stringify(stage.counts),
    stage.reason,
    stage.coverage && '[V8 coverage](coverage/coverage-summary.json)',
    stage.log && '[' + stage.log + '](' + stage.log + ')',
  ]
    .filter(Boolean)
    .join(' ');
  return (
    '| ' +
    stage.name +
    ' | ' +
    stage.status +
    ' | ' +
    evidence.replaceAll('|', '\\|').replaceAll('\n', ' ') +
    ' |'
  );
});
await writeFile(
  resolve(out, 'summary.md'),
  [
    '# Stage 2 verification',
    '',
    '- Mode: ' + report.mode,
    '- Engine: ' + engine,
    '- Started: ' + startedAt,
    '- Result: **' +
      (report.success ? (core ? 'CORE PASSED (browser unverified)' : 'PASSED') : 'FAILED') +
      '**',
    '',
    '| Stage | Result | Evidence |',
    '| --- | --- | --- |',
    ...rows,
    '',
    'Passing these cases does not establish complete UML/SysML semantic coverage. See docs/GH_TASK8_VERIFICATION.md.',
  ].join('\n') + '\n',
);
console.log('Report:', relative(root, out) + '/summary.md');
process.exitCode = report.success ? 0 : 1;
