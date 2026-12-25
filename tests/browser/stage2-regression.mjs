
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { preview } from 'vite';

const { chromium } = createRequire(import.meta.url)('playwright-core');
const server = await preview({ preview: { host: '127.0.0.1', port: 0 } });
const evidence = process.env.FO_BROWSER_EVIDENCE;
let browser;
try {
  browser = await chromium.launch({ ...(process.env.CHROME_PATH ? {executablePath:process.env.CHROME_PATH} : {channel:process.env.O3_BROWSER_CHANNEL || 'msedge'}), headless:true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 950 } });
  page.setDefaultTimeout(10_000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.addInitScript(() => {
    const append = HTMLBodyElement.prototype.append;
    HTMLBodyElement.prototype.append = function (...nodes) {
      append.apply(this, nodes);
      for (const node of nodes) {
        if (node.id !== 'smd-print-frame') continue;
        node.contentWindow.focus = () => {};
        node.contentWindow.print = () => {
          window.submachinePrint = node.contentDocument.querySelector('svg')?.outerHTML;
          node.contentWindow.dispatchEvent(new Event('afterprint'));
        };
      }
    };
  });
  await page.goto('http://127.0.0.1:' + server.httpServer.address().port);

  const workspace = page.locator('.workspace-slot:not([hidden])');
  const button = (name) => workspace.getByRole('button', { name, exact: true });
  const menu = (name) => workspace.getByRole('menuitem', { name, exact: true });
  const node = (id) => workspace.locator('[data-node-id="' + id + '"]');
  const region = (id) => workspace.locator('[data-region-id="' + id + '"]');
  const tab = (name) => page.getByRole('tab', { name: new RegExp('^' + name) });
  const smart = (name, buffer) => page.locator('input[aria-label="Open File (Smart)"]').setInputFiles({
    name, buffer, mimeType: 'application/json',
  });
  const download = async (action) => {
    const [file] = await Promise.all([page.waitForEvent('download'), action()]);
    const path = await file.path();
    assert.ok(path);
    return { name: file.suggestedFilename(), buffer: await readFile(path) };
  };
  const save = async () => JSON.parse((await download(() => button('Save JSON').click())).buffer);
  const svg = async () => {
    const file = await download(() => button('Export SVG').click());
    assert.match(file.name, /\.svg$/);
    const source = file.buffer.toString();
    assert.match(source, /<svg[\s>]/);
    assert.ok(await page.evaluate((text) => !new DOMParser().parseFromString(text, 'image/svg+xml')
      .querySelector('parsererror'), source));
    return source;
  };
  const snapshot = async (name) => {
    if (!evidence) return;
    await mkdir(evidence, { recursive: true });
    await page.screenshot({ path: resolve(evidence, name + '.png') });
  };
  const boundaryMenu = async (id) => {
    const hit = region(id).locator('.region-hit');
    await hit.waitFor();
    const point = await hit.evaluate((shape) => {
      const box = shape.getBBox();
      const screen = new DOMPoint(box.x, box.y + box.height / 2).matrixTransform(shape.getScreenCTM());
      return { x: screen.x, y: screen.y };
    });
    await page.mouse.click(point.x, point.y, { button: 'right' });
  };

  // Legacy F&O document, Smart Open, creation variants, storage, layout and SVG.
  await tab('Sequence Diagram').click();
  const fromFo = JSON.parse(await readFile(new URL('../../docs/o3/modification-demo.json', import.meta.url)));
  fromFo.nodes.push({ id: 'solo', label: 'Standalone', x: 500, y: 250, width: 90, height: 42, regionId: null });
  await smart('fo-legacy.json', Buffer.from(JSON.stringify(fromFo)));
  await node('solo').waitFor();
  await page.getByRole('tab', { name: /^State Machine Diagram/, selected: true }).waitFor();
  await node('solo').locator('.surface').click({ button: 'right' });
  await menu('Create Submachine Rooted Here').click();
  await region('submachine_1').waitFor();
  await boundaryMenu('linear');
  await menu('Create Enclosing Submachine').click();
  await region('submachine_2').waitFor();
  await boundaryMenu('linear');
  await menu('Create Nested Submachine').click();
  await region('submachine_3').waitFor();
  const hierarchy = await save();
  assert.equal(hierarchy.format, 'state-machine-diagram');
  assert.equal(hierarchy.metadata.task2Hierarchy.paStatus, 'pending');
  assert.equal(hierarchy.metadata.task2Hierarchy.entryByRegionId.submachine_1, 'solo');
  assert.equal(hierarchy.regions.find(({ id }) => id === 'linear').parentId, 'submachine_2');
  assert.equal(hierarchy.regions.find(({ id }) => id === 'submachine_3').parentId, 'linear');
  await snapshot('state-machine-hierarchy');
  assert.match(await svg(), /stroke-dasharray="0 5"/);

  // The same menu must expose hierarchy actions and export the newly created hierarchy's scoped drawing.
  await boundaryMenu('linear');
  await menu('Modify Submachine').waitFor();
  await menu('Print Submachine...').click();
  await page.waitForFunction(() => window.submachinePrint);
  const printed = await page.evaluate(() => window.submachinePrint);
  assert.match(printed, /data-region-id="linear"/);
  assert.match(printed, /stroke-dasharray="0 5"/);
  assert.doesNotMatch(printed, /data-node-id="solo"/);
  assert.doesNotMatch(printed, /class="region-hit"/);
  await boundaryMenu('linear');
  const pdf = await download(() => menu('Export Submachine to PDF...').click());
  assert.match(pdf.name, /-submachine-.*\.pdf$/);
  assert.equal(pdf.buffer.subarray(0, 5).toString(), '%PDF-');
  if (evidence) await writeFile(resolve(evidence, 'submachine.pdf'), pdf.buffer);
  assert.deepEqual(await save(), hierarchy);
  console.log('PASS Combined menu: hierarchy commands, scoped print/PDF and unchanged document.');

  await button('Save to Browser').click();
  await button('開啟瀏覽器存檔').click();
  await workspace.getByRole('dialog').getByRole('button', { name: '開啟', exact: true }).click();
  await region('submachine_3').waitFor();
  assert.deepEqual((await save()).metadata, hierarchy.metadata);
  await button('Auto Layout').click();
  await button('Fit to View').click();
  assert.deepEqual((await save()).metadata, hierarchy.metadata);

  // A separate legacy UML graph exercises M&N via Smart Open, drag and re-layout.
  const orthogonal = await readFile(new URL('../../fixtures/uml-orthogonal.smd.json', import.meta.url));
  await smart('uml-orthogonal.smd.json', orthogonal);
  await workspace.locator('line.separator').first().waitFor({ state: 'attached' });
  const beforeDrag = await save();
  const draggable = workspace.locator('.node[data-kind="state"] .surface').first();
  const id = await draggable.evaluate((shape) => shape.closest('[data-node-id]').dataset.nodeId);
  const box = await draggable.boundingBox();
  assert.ok(box);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 28, box.y + box.height / 2, { steps: 5 });
  await page.mouse.up();
  assert.notDeepEqual((await save()).nodes.find((value) => value.id === id),
    beforeDrag.nodes.find((value) => value.id === id));
  await button('Auto Layout').click();
  await workspace.locator('line.separator').first().waitFor({ state: 'attached' });
  assert.match(await svg(), /class="separator"/);
  console.log('PASS State Machine: all three creation paths, legacy Smart Open, pending, browser storage, drag, layout, SVG.');

  await tab('Sequence Diagram').click();
  const seqCanvas = workspace.locator('.sequence-canvas-host svg');
  await seqCanvas.first().waitFor();
  const seq = await download(() => page.keyboard.press('Control+s'));
  assert.equal(JSON.parse(seq.buffer).format, 'sequence-diagram');
  assert.ok(JSON.parse(seq.buffer).lifelines.length > 1);
  await tab('State Machine Diagram').click();
  await smart(seq.name, seq.buffer);
  await page.getByRole('tab', { name: /^Sequence Diagram/, selected: true }).waitFor();
  await button('Auto Layout').click();
  await button('Fit to View').click();
  const seqZoom = workspace.getByLabel('循序圖縮放比例');
  const previousZoom = await seqZoom.textContent();
  await seqCanvas.first().hover();
  await page.mouse.wheel(0, -260);
  await page.waitForFunction((previous) =>
    document.querySelector('[aria-label="循序圖縮放比例"]').textContent !== previous, previousZoom);
  assert.match(await svg(), /<path|<line/);
  await snapshot('sequence-regression');
  console.log('PASS Sequence: Ctrl+S, Smart Open round trip, layout, fit, wheel zoom, SVG.');

  await tab('Activity Diagram').click();
  const activityCanvas = workspace.getByLabel('Activity diagram canvas');
  await activityCanvas.waitFor();
  const activityPresets = workspace.getByLabel('活動圖範例');
  await activityPresets.locator('option').nth(1).waitFor({ state: 'attached' });
  const activity = await download(() => page.keyboard.press('Control+s'));
  const activityJson = JSON.parse(activity.buffer);
  assert.equal(activityJson.format, 'activity-diagram-layout');
  await tab('Sequence Diagram').click();
  await smart(activity.name, activity.buffer);
  await page.getByRole('tab', { name: /^Activity Diagram/, selected: true }).waitFor();
  await button('Auto Layout').click();
  await button('Fit to View').click();
  await workspace.locator('[data-action="add-lane"]').click();
  await workspace.locator('[data-action="undo"]').click();
  assert.match(await svg(), /<rect|<path/);
  await snapshot('activity-regression');
  console.log('PASS Activity: Ctrl+S, Smart Open round trip, layout, fit, add lane/undo, SVG.');
  assert.deepEqual(errors, []);
} finally {
  await browser?.close();
  await new Promise((resolve) => server.httpServer.close(resolve));
}
