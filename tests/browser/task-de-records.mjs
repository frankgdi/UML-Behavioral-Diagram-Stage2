// Real UI acceptance smoke test. Requires playwright-core and installed Chromium.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { preview } from 'vite';
const { chromium } = createRequire(import.meta.url)('playwright-core');
const server = await preview({ preview: { host: '127.0.0.1', port: 0 } });
let browser;
try {
  browser = await chromium.launch({
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: process.env.O3_BROWSER_CHANNEL || 'chrome' }),
    headless: true,
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 950 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('http://127.0.0.1:' + server.httpServer.address().port);
  await page.getByRole('tab', { name: /^State Machine Diagram/ }).click();
  const example = JSON.parse(await readFile(new URL('../../fixtures/task-de/shared-destination.pa.json', import.meta.url)));
  const openInspector = async (p) => {
    const inspector = p.locator('.process-inspector:has(#process-target-select)');
    if (!(await inspector.getAttribute('open') !== null)) await inspector.locator('summary').first().click();
    return inspector;
  };
  const inspector = await openInspector(page);
  await inspector.getByLabel('Process expression').fill(example.source);
  await inspector.getByText('Model records, definitions and IOD boundaries').click();
  await inspector.getByLabel('Optional model/check context (JSON)').fill(JSON.stringify(example.context));
  const [generated] = await Promise.all([page.context().waitForEvent('page'), inspector.getByRole('button', { name: 'Generate preview' }).click()]);
  generated.on('pageerror', (error) => errors.push(error.message));
  const review = generated.locator('[data-node-id="state:review"]');
  await review.waitFor();
  await review.click();
  const name = generated.getByRole('complementary', { name: '屬性' }).getByLabel('名稱', { exact: true });
  await name.fill('Approved');
  await generated.getByRole('complementary', { name: '屬性' }).getByLabel('defer（每行一項）').fill('retry\nlater');
  await generated.locator('[data-node-label-id="state:review"]').getByText('Approved', { exact: true }).waitFor();
  const save = async () => {
    const [download] = await Promise.all([generated.waitForEvent('download'), generated.locator('.workspace-slot:not([hidden]) [data-save-json]').click()]);
    return readFile(await download.path());
  };
  const bytes = await save();
  const saved = JSON.parse(bytes);
  assert.equal(saved.meta.sourceStale, false);
  assert.equal(saved.meta.context.smdRecords.states.review.label, 'Approved');
  assert.deepEqual(saved.meta.context.smdRecords.states.review.behaviors.defer, ['retry', 'later']);
  assert.equal(saved.edges.filter(({ target }) => target === 'state:review').length, 2);
  await generated.getByLabel('Open File (Smart)').setInputFiles({ name: 'review.smd.json', mimeType: 'application/json', buffer: bytes });
  await generated.locator('[data-node-label-id="state:review"]').getByText('Approved', { exact: true }).waitFor();
  const freshInspector = await openInspector(generated);
  await freshInspector.getByRole('button', { name: 'Load current diagram' }).click();
  const [fresh] = await Promise.all([generated.context().waitForEvent('page'), freshInspector.getByRole('button', { name: 'Generate preview' }).click()]);
  await fresh.locator('[data-node-label-id="state:review"]').getByText('Approved', { exact: true }).waitFor();
  assert.equal(await fresh.locator('[data-node-id="state:review"]').count(), 1);
  console.log('PASS record-backed UI: PA + records, edit state, save, Smart Open, source reload, fresh projection');

  // A genuinely new element and edge must survive a source-only reprojection.
  const active = fresh.locator('.workspace-slot:not([hidden])');
  const canvas = active.locator('.diagram-canvas');
  await active.getByLabel('元件類型').selectOption('state');
  await active.getByRole('button', { name: '+ 元件', exact: true }).click();
  const box = await canvas.boundingBox();
  assert.ok(box);
  await fresh.mouse.click(box.x + 35, box.y + 35);
  const added = fresh.locator('[data-node-id^="user-state-"]');
  await added.waitFor();
  const addedId = await added.getAttribute('data-node-id');
  await active.getByRole('button', { name: '+ Transition', exact: true }).click();
  await added.click();
  await fresh.locator('[data-node-id="state:review"]').click();
  const [manualDownload] = await Promise.all([fresh.waitForEvent('download'), active.locator('[data-save-json]').click()]);
  const manual = JSON.parse(await readFile(await manualDownload.path(), 'utf8'));
  assert.equal(manual.meta.sourceStale, false);
  assert.equal(manual.meta.context.smdRecords.mode, 'authoredPaths');
  assert.ok(manual.edges.some(edge => edge.source === addedId && edge.target === 'state:review'));
  const authoredInspector = await openInspector(fresh);
  await authoredInspector.getByRole('button', { name: 'Load current diagram' }).click();
  const [authored] = await Promise.all([fresh.context().waitForEvent('page'), authoredInspector.getByRole('button', { name: 'Generate preview' }).click()]);
  await authored.locator('[data-node-id="' + addedId + '"]').waitFor();
  await authored.locator('[data-edge-id^="user-edge-"]').waitFor();
  console.log('PASS direct creation UI: new state and transition, source rewrite, fresh projection');

  // Navigate the actual shared PA definition, not the old numbered-state preview.
  const reference = {
    source: 'System = ref Shared >> ref Shared >> C',
    context: {
      interactions: { i1: { label: 'Execute' } },
      definitions: { Shared: { kind: 'SMD', source: 'i1 . C', context: {
        smdRecords: { version: 1, states: { inner: { label: 'Inside shared definition' } }, usages: { i1: { state: 'inner' } } },
      } } },
      smdRecords: { version: 1, states: {
        first: { label: 'First usage', umlKind: 'submachine', submachine: { id: 'Shared', entryPointBindings: { in: 'p1' } } },
        second: { label: 'Second usage', umlKind: 'submachine', submachine: { id: 'Shared', entryPointBindings: { in: 'p2' } } },
      }, usages: { 'root/0': { state: 'first', kind: 'state' }, 'root/1': { state: 'second', kind: 'state' } } },
    },
  };
  await inspector.getByLabel('Process expression').fill(reference.source);
  await inspector.getByLabel('Optional model/check context (JSON)').fill(JSON.stringify(reference.context));
  const [submachines] = await Promise.all([page.context().waitForEvent('page'), inspector.getByRole('button', { name: 'Generate preview' }).click()]);
  await submachines.locator('[data-node-id="state:first"]').click();
  const entryBindings = submachines.getByRole('group', { name: 'Entry point bindings', exact: true });
  await entryBindings.getByLabel('Usage point ID').fill('in');
  await entryBindings.getByLabel('Definition point ID').fill('p5');
  await entryBindings.getByRole('button', { name: 'Bind connection point' }).click();
  const [subDownload] = await Promise.all([submachines.waitForEvent('download'), submachines.locator('.workspace-slot:not([hidden]) [data-save-json]').click()]);
  const subSaved = JSON.parse(await readFile(await subDownload.path(), 'utf8'));
  assert.deepEqual(subSaved.meta.context.definitions.Shared.context, reference.context.definitions.Shared.context);
  assert.equal(subSaved.nodes.find(node => node.id === 'state:first').submachine.entryPointBindings.in, 'p5');
  assert.equal(subSaved.nodes.find(node => node.id === 'state:second').submachine.entryPointBindings.in, 'p2');
  const [definitionPage] = await Promise.all([submachines.context().waitForEvent('page'), submachines.getByRole('button', { name: 'Open submachine definition' }).click()]);
  await definitionPage.locator('[data-node-id="state:inner"]').waitFor();
  assert.equal(await definitionPage.locator('[data-node-id="state:second"]').count(), 0);
  console.log('PASS shared submachine UI: edit one usage, preserve sibling, definition navigation by ID');

  const protocol = structuredClone(example);
  protocol.source = 'System = i1 >> i3 . C';
  protocol.context.protocol = true;
  protocol.context.smdRecords.usages.i1.transition = {
    triggerEvents: [{ kind: 'call', name: 'tick', operationRefId: 'op-tick' }, { kind: 'signal', name: 'tick', signalRefId: 'sig-tick' }, { kind: 'after', expression: '4', unit: 's' }, { kind: 'at', expression: '12:00' }, { kind: 'when', expression: 'ready' }],
    guard: 'else', effect: 'log()', protocolContract: { operation: 'tick', operationRefId: 'op-tick', precondition: 'ready', postcondition: 'done' },
  };
  protocol.context.smdRecords.usages.i3.transition = { triggerEvents: [{ kind: 'completion' }] };
  await inspector.getByLabel('Process expression').fill(protocol.source);
  await inspector.getByLabel('Optional model/check context (JSON)').fill(JSON.stringify(protocol.context));
  const [contractPage] = await Promise.all([page.context().waitForEvent('page'), inspector.getByRole('button', { name: 'Generate preview' }).click()]);
  const label = contractPage.locator('[data-edge-label-id="transition:root/0"]');
  await label.waitFor();
  await label.click();
  await contractPage.getByRole('complementary', { name: '屬性' }).getByLabel('Postcondition', { exact: true }).fill('approved');
  const [svgDownload] = await Promise.all([contractPage.waitForEvent('download'), contractPage.locator('.workspace-slot:not([hidden])').getByRole('button', { name: 'Export SVG' }).click()]);
  const svgText = await readFile(await svgDownload.path(), 'utf8');
  assert.ok(svgText.includes('approved') && svgText.includes('call tick') && svgText.includes('signal tick') && svgText.includes('{protocol}'));
  const [contractDownload] = await Promise.all([contractPage.waitForEvent('download'), contractPage.locator('.workspace-slot:not([hidden]) [data-save-json]').click()]);
  const contractSaved = JSON.parse(await readFile(await contractDownload.path(), 'utf8'));
  const contractEdge = contractSaved.edges.find(edge => edge.id === 'transition:root/0');
  assert.equal(contractEdge.protocolContract.postcondition, 'approved');
  assert.equal(contractEdge.effect, 'log()');
  assert.equal(contractEdge.triggerEvents.length, 5);
  const contractInspector = await openInspector(contractPage);
  await contractInspector.getByRole('button', { name: 'Load current diagram' }).click();
  const [contractFresh] = await Promise.all([contractPage.context().waitForEvent('page'), contractInspector.getByRole('button', { name: 'Generate preview' }).click()]);
  await contractFresh.locator('[data-edge-label-id="transition:root/0"]').getByText(/approved/).waitFor();
  console.log('PASS protocol and typed event UI: contract edit, separate effect, SVG, fresh projection');
  assert.deepEqual(errors, []);
} finally {
  try { await browser?.close(); }
  finally { await new Promise((resolve) => server.httpServer.close(resolve)); }
}
