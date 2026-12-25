import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { preview } from 'vite';

const { chromium } = createRequire(import.meta.url)('playwright-core');
const server = await preview({ preview: { host: '127.0.0.1', port: 0 } });
let browser;
try {
  browser = await chromium.launch({
    ...(process.env.CHROME_PATH ? { executablePath:process.env.CHROME_PATH } : {channel: process.env.BROWSER_CHANNEL || process.env.O3_BROWSER_CHANNEL || 'msedge'}),
    headless: true,
  });
  const page = await browser.newPage({ viewport: { width: 1480, height: 950 } });
  page.setDefaultTimeout(10_000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const url = 'http://127.0.0.1:' + server.httpServer.address().port;
  await page.goto(url);
  await page.locator('#sample-select option').first().waitFor({ state: 'attached' });

  const tab = (name) => page.getByRole('tab', { name: new RegExp('^' + name) });
  const workspace = page.locator('.workspace-slot:not([hidden])');
  const notice = (text) => page.locator('.global-banner').filter({ hasText: text }).waitFor();
  const open = (name, value) => page.locator('input[aria-label="Open File (Smart)"]').setInputFiles({
    name, buffer: Buffer.from(JSON.stringify(value)), mimeType: 'application/json',
  });
  const save = async (button) => {
    const [file] = await Promise.all([page.waitForEvent('download'), button.click()]);
    return JSON.parse(await readFile(await file.path(), 'utf8'));
  };
  const saveProject = () => save(page.getByRole('button', { name: 'Save Project', exact: true }));
  const saveDiagram = () => save(workspace.getByRole('button', { name: 'Save JSON', exact: true }));
  const fixture = async (name) => JSON.parse(await readFile(new URL(name, import.meta.url), 'utf8'));
  const withoutTimestamp = (project) => {
    const snapshot = structuredClone(project);
    delete snapshot.diagrams.activity.meta.savedAt;
    // Opening a project derives its Process Library records from the state machine (shared libraries, Group C).
    delete snapshot.sharedLibraries;
    return snapshot;
  };

  const initial = await saveProject();
  const stateMachine = await fixture('../../fixtures/rs-order-conversion.smd.json');
  const sequence = await fixture('../../src/sequence/pretty/workflow.json');
  const activity = structuredClone(initial.diagrams.activity);
  const definitions = [{ name: 'Task6Reference', processAlgebra: 'STOP' }];
  stateMachine.metadata = { ...stateMachine.metadata, referenceDefinitions: definitions };
  activity.meta = { ...activity.meta, source: 'a.b', context: { task6: true } };
  activity.nodes[0].x += 17;

  await open('legacy-state-machine.smd.json', stateMachine);
  await notice('legacy-state-machine');
  await open('legacy-sequence.json', sequence);
  await notice('legacy-sequence');
  await open('legacy-activity.json', activity);
  await notice('legacy-activity');

  const bdd = { format: 'block-definition-diagram', version: 1, blocks: [{ id: 'b1', name: 'Task6 Block', x: 120, y: 100, values: '' }], relationships: [] };
  const iod = { format: 'interaction-overview-diagram', version: 1, nodes: [{ id: 'i1', kind: 'Initial', x: 100, y: 100, label: '' }], flows: [] };
  await open('legacy-bdd.json', bdd);
  await notice('legacy-bdd');
  await open('legacy-iod.json', iod);
  await notice('legacy-iod');
  await tab('State Machine Diagram').click();
  const beforeDrag = await saveDiagram();
  const target = workspace.locator('.node[data-kind="state"] .surface').first();
  const id = await target.evaluate((shape) => shape.closest('[data-node-id]').dataset.nodeId);
  const { x, y, width, height } = await target.boundingBox();
  await page.mouse.move(x + width / 2, y + height / 2);
  await page.mouse.down();
  await page.mouse.move(x + width / 2 + 40, y + height / 2, { steps: 5 });
  await page.mouse.up();
  await tab('Internal Block Diagram').click();
  const ibdButton = (name) => workspace.getByRole('button', { name, exact: true });
  await workspace.getByLabel('Block name').fill('Controller');
  await ibdButton('Add Part').click();
  await workspace.getByLabel('Internal Block Diagram canvas').click({ position: { x: 350, y: 220 } });
  await workspace.getByLabel('Part name').fill('device');
  await workspace.getByLabel('Part type').fill('Device');
  await ibdButton('Add Part Port').click();
  await workspace.getByLabel('Port name').fill('receive');
  await workspace.getByLabel('Port side').selectOption('left');
  await ibdButton('Add Boundary Port').click();
  await workspace.getByLabel('Port name').fill('input');
  await ibdButton('Add Connector').click();
  await ibdButton('Boundary port input').locator('.ibd-port-box').click();
  await ibdButton('Port receive').locator('.ibd-port-box').click();
  await workspace.getByLabel('Connector name').fill('data');
  const beforeIbdDrag = await saveDiagram();
  const device = await ibdButton('Part device : Device').locator('rect').boundingBox();
  await page.mouse.move(device.x + device.width / 2, device.y + device.height / 2);
  await page.mouse.down();
  await page.mouse.move(device.x + device.width / 2 + 65, device.y + device.height / 2, { steps: 5 });
  await page.mouse.up();
  const ibd = await saveDiagram();
  assert.equal(ibd.blockName, 'Controller');
  assert.ok(ibd.parts[0].x > beforeIbdDrag.parts[0].x);
  assert.deepEqual(ibd.connectors, [{ id: 'connector-1', name: 'data', source: 'port-2', target: 'port-1' }]);
  await ibdButton('Delete Selected').click();
  assert.equal((await saveDiagram()).connectors.length, 0);
  await tab('Activity Diagram').click();
  await open('internal-block.json', ibd);
  await notice('internal-block.json');
  assert.deepEqual(await saveDiagram(), ibd);
  const project = await saveProject();
  const dragged = (diagram) => diagram.nodes.find((node) => node.id === id);
  assert.notDeepEqual(dragged(project.diagrams['state-machine']), dragged(beforeDrag));
  assert.equal(project.diagrams.activity.nodes[0].x, activity.nodes[0].x);
  assert.equal(project.diagrams.activity.meta.source, 'a.b');
  assert.ok(project.diagrams['state-machine'].meta.source);
  assert.deepEqual(project.diagrams['state-machine'].metadata.referenceDefinitions, definitions);
  assert.notEqual(project.diagrams.sequence.diagramId, initial.diagrams.sequence.diagramId);
  assert.equal(project.activeDiagram, 'internal-block');
  assert.deepEqual(project.diagrams['block-definition'], bdd);
  assert.deepEqual(project.diagrams['interaction-overview'], iod);
  assert.deepEqual(project.diagrams['internal-block'], ibd);

  // Clearing browser storage verifies that reference definitions travel with the project file.
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.locator('#sample-select option').first().waitFor({ state: 'attached' });
  page.once('dialog', (dialog) => dialog.accept());
  await open('task6.project.json', project);
  await notice('Opened project');
  const reopened = await saveProject();
  assert.deepEqual(withoutTimestamp(reopened), withoutTimestamp(project));
  const modelId = project.diagrams['state-machine'].metadata.modelId;
  assert.deepEqual(await page.evaluate(
    (id) => JSON.parse(localStorage.getItem('smd:reference-registry:' + encodeURIComponent(id))).definitions,
    modelId,
  ), definitions);

  const broken = structuredClone(project);
  broken.diagrams.activity = {};
  broken.diagrams['state-machine'].nodes[0].x += 90;
  await open('broken.project.json', broken);
  await notice('Invalid Activity layout snapshot');
  assert.deepEqual(withoutTimestamp(await saveProject()), withoutTimestamp(project));

  page.once('dialog', (dialog) => dialog.dismiss());
  await open('cancelled.project.json', initial);
  assert.deepEqual(withoutTimestamp(await saveProject()), withoutTimestamp(project));

  // The version 1 drawing added to the Structure Library: unresolved names, both forms kept in the project.
  await tab('Internal Block Diagram').click();
  await workspace.getByRole('button', { name: 'Add this drawing to the library' }).click();
  const shared = page.getByRole('region', { name: 'Shared IBD workspace' });
  await shared.getByRole('region', { name: 'Unresolved v1 names' }).waitFor();
  const adopted = await saveProject();
  const library = adopted.diagrams['block-definition'];
  assert.equal(library.version, 2);
  assert.equal(library.ibdContexts[0].connectors[0].id, 'connector-1');
  assert.deepEqual(library.ibdContexts[0].partGeometry[ibd.parts[0].id], { x: ibd.parts[0].x, y: ibd.parts[0].y });
  assert.deepEqual({ ...adopted.diagrams['internal-block'], mnsUseLegacy: undefined }, { ...ibd, mnsUseLegacy: undefined });
  page.once('dialog', (dialog) => dialog.accept());
  await open('adopted.project.json', adopted);
  await notice('adopted.project.json');
  assert.deepEqual((await saveProject()).diagrams['block-definition'], library);

  assert.deepEqual(errors, []);
  console.log('PASS project round trip, six diagram formats, IBD editing, dragged layout, reference registry, and malformed/cancelled opening.');
} finally {
  try {
    await browser?.close();
  } finally {
    await new Promise((resolve) => server.httpServer.close(resolve));
  }
}
