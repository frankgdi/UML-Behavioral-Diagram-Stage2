// A curated fault-injection check, not an exhaustive mutation score.
// Every edit is applied to a disposable copy, never to the working tree.
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const suites = [
  'tests/verification/fragment-parity.test.js',
  'tests/verification/conversion-contract.test.js',
  'tests/verification/native-contract.test.js',
];
const faults = [
  ...['guard', 'bounds', 'interactions', 'traceClassification'].map(field => ({
    label: 'Fragment adapter drops ' + field,
    file: 'src/conversion/core/shared/fragment.ts',
    before: 'node.' + field + ' !== undefined',
    after: 'false',
    witness: /preserves the same header/,
  })),
  {
    label: 'Converted interaction filter aliases the AST',
    file: 'src/conversion/core/shared/fragment.ts',
    before: '[...node.interactions]',
    after: 'node.interactions',
    witness: /isolates each converted interaction filter/,
  },
  ...[
    ['rounds large bounds', 'Number(min) <= Number(max)'],
    ['rejects equal bounds', 'BigInt(min) < BigInt(max)'],
    ['accepts reversed bounds', 'true'],
  ].map(([label, after]) => ({
    label: 'Loop comparator ' + label,
    file: 'src/shared/loopBounds.js',
    before: 'BigInt(min) <= BigInt(max)',
    after,
    witness: /orders adjacent integers exactly/,
  })),
  {
    label: 'Smart Open misroutes Activity JSON',
    file: 'src/shared/diagramContract.ts',
    before: "if (fmt === DIAGRAM_FORMATS.activity || fmt.includes('activity')) {\n      return 'activity';",
    after: "if (fmt === DIAGRAM_FORMATS.activity || fmt.includes('activity')) {\n      return 'sequence';",
    witness: /conversion integration: state-machine → activity strict order/,
  },
  {
    label: 'Converter ignores a single unsupported object flow',
    file: 'src/conversion/convertDiagram.ts',
    before: '&& project.context.objectFlows.length)',
    after: '&& project.context.objectFlows.length > 1)',
    witness: /rejects unsupported object-flow/,
  },
  {
    label: 'Sequence export loses fragment hierarchy',
    file: 'src/sequence/persistence/storage.js',
    before: 'version: 1,\n      ...model,',
    after: 'version: 1,\n      ...model, fragments: [],',
    witness: /SD nested fragment/,
  },
];

const work = mkdtempSync(join(tmpdir(), 'gh-mutation-'));
function run(id) {
  const output = join(work, id + '.json');
  const result = spawnSync(
    process.execPath,
    [
      join(root, 'node_modules/vitest/vitest.mjs'),
      'run',
      ...suites,
      '--reporter=json',
      '--outputFile=' + output,
    ],
    { cwd: work, encoding: 'utf8', timeout: 90000 },
  );
  if (result.error || ![0, 1].includes(result.status)) throw result.error || Error(result.stderr);
  const report = JSON.parse(readFileSync(output, 'utf8'));
  const cases = report.testResults.flatMap((suite) => suite.assertionResults);
  const failures = cases.filter((test) => test.status === 'failed');
  if (
    report.testResults.length !== suites.length ||
    !cases.length ||
    report.numTotalTests !== cases.length ||
    report.numPassedTests !== cases.length - failures.length ||
    report.testResults.some(suite => !suite.assertionResults.length) ||
    cases.some((test) => !['passed', 'failed'].includes(test.status)) ||
    report.numFailedTests !== failures.length ||
    !!failures.length !== !!result.status ||
    report.success !== (result.status === 0)
  ) {
    throw Error('Incomplete run or infrastructure failure: ' + result.stderr);
  }
  return { names: cases.map((test) => test.fullName).sort(), failures };
}

try {
  for (const path of [
    'src',
    'public',
    'fixtures',
    'tests',
    'package.json',
    'tsconfig.json',
    'vite.config.ts',
  ]) {
    cpSync(join(root, path), join(work, path), { recursive: true });
  }
  symlinkSync(join(root, 'node_modules'), join(work, 'node_modules'), 'junction');
  const baseline = run('baseline');
  if (baseline.failures.length) throw Error('Clean baseline failed; mutation results would be invalid');
  console.log('PASS clean baseline:', baseline.names.length, 'cases');
  for (const [index, fault] of faults.entries()) {
    const file = join(work, fault.file);
    const original = readFileSync(file, 'utf8');
    const source = original.replaceAll('\r\n', '\n');
    if (source.split(fault.before).length !== 2) throw Error('Mutation target changed: ' + fault.label);
    writeFileSync(file, source.replace(fault.before, fault.after));
    const { names, failures } = run('mutant-' + index);
    writeFileSync(file, original);
    if (JSON.stringify(names) !== JSON.stringify(baseline.names)) throw Error('Test discovery changed');
    const witness = failures.find(
      (test) =>
        fault.witness.test(test.fullName) &&
        test.failureMessages.some((message) => /AssertionError:/.test(message)),
    );
    if (!witness) {
      console.error(failures.length ? 'NO EXPECTED ASSERTION' : 'SURVIVED', fault.label, failures[0]);
      process.exitCode = 1;
    } else {
      console.log('DETECTED', fault.label, '—', witness.fullName);
    }
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}
