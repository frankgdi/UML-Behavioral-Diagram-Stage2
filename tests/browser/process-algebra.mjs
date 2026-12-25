// End-to-end browser verification for the shared process-algebra parser.
// Prerequisite: install `playwright-core` (not listed in package.json) and a Chromium/Chrome browser
// (override channel via O3_BROWSER_CHANNEL, default: 'chrome').
// Usage:
//   npm run build && node tests/browser/process-algebra.mjs
//   node tests/browser/process-algebra.mjs --dev

import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { createServer, preview } from 'vite';

const { chromium } = createRequire(import.meta.url)('playwright-core');
const dev = process.argv.includes('--dev');
const local = { host: '127.0.0.1', port: 0 };
const server = dev ? await createServer({ server: local }) : await preview({ preview: local });
const readJson = async (path) => JSON.parse(await readFile(new URL(path, import.meta.url), 'utf8'));

let browser;
try {
  if (dev) await server.listen();
  browser = await chromium.launch({ ...(process.env.CHROME_PATH ? {executablePath:process.env.CHROME_PATH} : {channel:process.env.O3_BROWSER_CHANNEL || 'chrome'}), headless:true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 950 } });
  page.setDefaultTimeout(10_000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('http://127.0.0.1:' + server.httpServer.address().port);

  const workspace = page.locator('.workspace-slot:not([hidden])');
  const tab = (name) => page.getByRole('tab', { name: new RegExp('^' + name) });
  const smartOpen = (name, data) => page.getByLabel('Open File (Smart)').setInputFiles({
    name, mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)),
  });
  const convert = page.getByRole('button', { name: 'Open Converted Diagram' });
  const save = async () => {
    const [file] = await Promise.all([
      page.waitForEvent('download'), workspace.locator('[data-save-json]').click(),
    ]);
    return JSON.parse(await readFile(await file.path(), 'utf8'));
  };

  await tab('Activity Diagram').click();
  await workspace.getByLabel('活動圖範例').locator('option').first().waitFor({ state: 'attached' });
  await workspace.getByRole('button', { name: '程序代數…' }).click();
  const dialog = workspace.getByRole('dialog');
  await dialog.locator('#pa-source').fill('i1 .\n  )');
  await dialog.getByRole('button', { name: '建立' }).click();
  await dialog.getByText(/語法錯誤.*第 2 行第 3 欄/).waitFor();
  await dialog.locator('#pa-example').selectOption({ label: 'Loop with bounds and guard' });
  await dialog.getByRole('button', { name: '建立' }).click();
  await dialog.waitFor({ state: 'hidden' });
  const activity = await save();
  assert.match(activity.meta.source.processAlgebra, /loop\(1,3\)\[retry\]/);
  assert.ok(activity.edges.some(({ label, constraint }) => label === '[retry]' && constraint === '{min = 1, max = 3}'));
  console.log('PASS Activity dialog, bounded loop and positioned parse error');

  const nativeActivity = {
    format: 'activity-diagram-layout',
    version: 2,
    meta: {
      source: 'System = i1 . i2 . C',
      context: { interactions: {
        i1: { label: 'Produce report', from: 'Client', to: 'Worker' },
        i2: { label: 'Consume report', from: 'Worker', to: 'Client' },
      } },
    },
    nodes: [
      { id: 'start', type: 'initial', x: 120, y: 50 },
      { id: 'produce', type: 'action', label: 'Produce report', x: 100, y: 160 },
      { id: 'consume', type: 'action', label: 'Consume report', x: 100, y: 270 },
    ],
    edges: [
      { id: 'start-edge', from: 'start', to: 'produce', kind: 'control' },
      { id: 'object-edge', from: 'produce', to: 'consume', kind: 'object', label: 'Report' },
    ],
  };
  await smartOpen('native-object-flow.json', nativeActivity);
  await workspace.locator('.edge-hit[data-id="object-edge"]').waitFor({ state: 'attached' });
  const beforeRejection = await save();
  assert.equal(beforeRejection.meta.context.objectFlows, undefined);
  assert.equal(beforeRejection.edges.find(({ id }) => id === 'object-edge').kind, 'object');
  for (const [target, diagramType] of [['state-machine', 'SMD'], ['sequence', 'SD']]) {
    await page.getByLabel('Convert To').selectOption(target);
    await convert.click();
    await page.getByRole('alert').filter({ hasText: 'AD → ' + diagramType + ': Object flows' }).waitFor();
    assert.equal(page.context().pages().length, 1);
  }
  const afterRejection = await save();
  assert.deepEqual(afterRejection.nodes, beforeRejection.nodes);
  assert.deepEqual(afterRejection.edges, beforeRejection.edges);
  assert.deepEqual(afterRejection.meta.context, beforeRejection.meta.context);
  console.log('PASS Activity native object-flow rejection for both target editors');

  await tab('Sequence Diagram').click();
  const presets = workspace.getByLabel('循序圖範例');
  for (const [preset, filename, diagramId] of [
    ['5. Pretty / Workflow (Order Fulfillment)', 'workflow', 'pretty-workflow'],
    ['7. Pretty / Fragments (Nested Operators)', 'fragments', 'pretty-fragments'],
    ['6. Pretty / Messages (UML Arrows)', 'messages', 'pretty-messages'],
  ]) {
    await presets.selectOption({ label: preset });
    await workspace.getByRole('status').filter({ hasText: diagramId }).waitFor();
    const input = await readJson(`../../src/sequence/pretty/${filename}.json`);
    await smartOpen(`${filename}.json`, input);
    await workspace.getByRole('status').filter({ hasText: '已透過 Pretty 轉接器匯入' }).waitFor();
    const sequence = await save();
    assert.ok(sequence.messages.length > 0);
    assert.equal(sequence.diagramId, diagramId);
    assert.equal(sequence.meta.source, input.algebra);
  }
  const malformed = await readJson('../../src/sequence/pretty/workflow.json');
  malformed.algebra = 'i1 .\n  )';
  await smartOpen('broken-sequence.json', malformed);
  await workspace.getByRole('status').filter({ hasText: /匯入失敗.*at character 8/ }).waitFor();
  console.log('PASS Sequence Pretty presets, JSON imports and character offset');

  await tab('State Machine Diagram').click();
  await workspace.getByLabel('狀態機範例').selectOption({ label: 'rs-order-conversion.smd.json' });
  await workspace.getByRole('button', { name: 'Load Preset' }).click();
  await page.getByLabel('Convert To').selectOption('activity');
  const [converted] = await Promise.all([page.context().waitForEvent('page'), convert.click()]);
  await converted.getByLabel('Activity diagram canvas').locator('text').filter({ hasText: /^Dispatch order$/ }).waitFor();
  await converted.close();

  const broken = await readJson('../../fixtures/rs-order-conversion.smd.json');
  broken.meta.source = 'OrderPreparation = i1 .';
  broken.nodes.find(({ id }) => id === 'ship').label = 'Malformed algebra fixture';
  await smartOpen('broken-state-machine.json', broken);
  await workspace.locator('text').filter({ hasText: /^Malformed algebra fixture$/ }).waitFor();
  await page.getByLabel('Convert To').selectOption('activity');
  await convert.click();
  await page.getByRole('alert').filter({ hasText: /PARSE_MISSING_OPERAND/ }).waitFor();
  assert.deepEqual(errors, []);
  console.log('PASS State Machine fixture conversion and syntax diagnostic');
} finally {
  try {
    await browser?.close();
  } finally {
    if (dev) await server.close();
    else await new Promise((resolve) => server.httpServer.close(resolve));
  }
}
