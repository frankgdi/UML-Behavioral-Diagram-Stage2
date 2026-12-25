// IBD task (Groups Q / T / L) browser acceptance on the integrated app.
// Run with the dev server on port 5173:  npm run dev   then   node tests/integration/ibd-task.browser.mjs
import { chromium } from 'playwright';
import assert from 'node:assert/strict';
import { readFile, mkdir } from 'node:fs/promises';
const out = 'test-evidence/ibd-task'; await mkdir(out, { recursive: true });
const browser = await chromium.launch({executablePath:process.env.CHROME_PATH, headless: true });
const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, acceptDownloads: true });
const errors = []; page.on('pageerror', (e) => errors.push(e.message)); page.on('console', (m) => m.type() === 'error' && !m.location().url.endsWith('/favicon.ico') && errors.push(m.text())); page.on('dialog', (d) => d.accept());
const step = (s) => console.log('ok -', s);
async function saved() {
  const dl = page.waitForEvent('download'); await page.getByRole('button', { name: 'Save Project' }).click();
  const p = out + '/p.json'; await (await dl).saveAs(p); return JSON.parse(await readFile(p, 'utf8')).diagrams['block-definition'];
}
try {
  await page.goto('http://127.0.0.1:5173', { waitUntil: 'networkidle' });
  await page.getByRole('tab', { name: /Block Definition Diagram/ }).click();
  await page.getByRole('button', { name: 'Open Library BDD' }).click();
  await page.getByRole('button', { name: 'Load Station example' }).click();
  await page.getByRole('tab', { name: /Internal Block Diagram/ }).click();
  const ibd = page.getByRole('region', { name: 'Shared IBD workspace' });
  const canvas = ibd.getByLabel('Shared IBD canvas');
  for (const n of ['Part left : Sensor', 'Part right : Sensor', 'Part control : Controller']) await ibd.getByRole('button', { name: n }).waitFor();
  assert.equal(await ibd.getByRole('button', { name: /^Port data : SampleLink/ }).count(), 2);
  assert.equal(await ibd.getByRole('button', { name: /^Connector/ }).count(), 2);
  step('worked example: 3 parts, 2 occurrences of data, 2 connectors');

  // Rename the port declaration from one occurrence: both occurrences change.
  await ibd.getByRole('button', { name: /^Port data : SampleLink/ }).first().locator('.ibd-port-hit').click();
  await ibd.getByLabel('Port name', { exact: true }).fill('samples'); await ibd.getByLabel('Port name', { exact: true }).press('Enter');
  await ibd.getByRole('button', { name: /^Port samples : SampleLink/ }).nth(1).waitFor();
  step('rename declaration updates both sensors');

  // Port side, then hide in view / show again.
  await ibd.getByRole('button', { name: /^Port samples : SampleLink/ }).first().locator('.ibd-port-hit').click();
  await ibd.getByLabel('Port side').selectOption('left');
  await ibd.getByRole('button', { name: /^Port samples : SampleLink/ }).nth(1).locator('.ibd-port-hit').click();
  await ibd.getByRole('button', { name: 'Hide in View' }).click();
  assert.equal(await ibd.getByRole('button', { name: /^Port samples : SampleLink/ }).count(), 1);
  assert.equal(await ibd.getByRole('button', { name: /^Connector/ }).count(), 1);
  await canvas.click({ position: { x: 30, y: 30 } });
  await ibd.getByRole('button', { name: /^Show / }).click();
  assert.equal(await ibd.getByRole('button', { name: /^Connector/ }).count(), 2);
  step('port side, hide in this view and show again');

  // Add a part by clicking the canvas, rename it.
  await ibd.getByRole('button', { name: 'Add Part', exact: true }).click();
  const box = await canvas.boundingBox();
  await canvas.click({ position: { x: box.width - 260, y: box.height - 160 } });
  await ibd.getByLabel('Part name', { exact: true }).fill('logger'); await ibd.getByLabel('Part name', { exact: true }).press('Enter');
  await ibd.getByRole('button', { name: /^Part logger : / }).waitFor();
  await ibd.getByRole('button', { name: 'Part logger : Sensor' }).waitFor();
  // A block cannot contain itself: the edit is refused with an alert and nothing changes.
  await ibd.getByLabel('Part type', { exact: true }).selectOption({ label: 'System::Station' });
  await ibd.getByRole('alert').filter({ hasText: 'cannot contain itself' }).waitFor();
  await ibd.getByRole('button', { name: 'Part logger : Sensor' }).waitFor();
  step('add part on canvas (default type avoids a composition cycle), rename it; a cycle is refused');

  // Connector from right sensor to the new part.
  await ibd.getByRole('button', { name: 'Add Connector', exact: true }).click();
  await ibd.getByRole('button', { name: 'Part right : Sensor' }).locator('rect').first().click();
  await ibd.getByRole('button', { name: /^Part logger : / }).locator('rect').first().click();
  assert.equal(await ibd.getByRole('button', { name: /^Connector/ }).count(), 3);
  await ibd.getByLabel('Connector name').fill('log'); await ibd.getByLabel('Connector name').press('Enter');
  step('add connector between two parts');

  // Item flow on the first connector.
  await ibd.getByRole('button', { name: /^Connector/ }).first().focus(); await page.keyboard.press('Enter');
  await ibd.getByLabel('Conveyed type').selectOption({ index: 1 });
  await ibd.getByRole('button', { name: 'Add item flow' }).click();
  await ibd.getByRole('button', { name: /^Item flow/ }).first().waitFor();
  step('add item flow');

  // Drag the control part (screen delta / scale = world delta stored in the view).
  const control = ibd.getByRole('button', { name: 'Part control : Controller' }).locator('rect').first();
  const xy = () => control.evaluate((r) => [Number(r.getAttribute('x')), Number(r.getAttribute('y'))]);
  const scale = Number((await ibd.locator('svg[aria-label="Shared IBD canvas"] > g').first().getAttribute('transform')).match(/scale\(([^)]+)\)/)[1]);
  const before = await xy();
  const cb = await control.boundingBox();
  await page.mouse.move(cb.x + cb.width / 2, cb.y + 10); await page.mouse.down();
  await page.mouse.move(cb.x + cb.width / 2 + 60, cb.y + 70, { steps: 6 }); await page.mouse.up();
  const after = await xy();
  assert.ok(Math.abs(after[0] - before[0] - 60 / scale) < 1 && Math.abs(after[1] - before[1] - 60 / scale) < 1, `part moved ${before} -> ${after}`);
  step('drag part');

  // Delete asks first; Cancel keeps it; Confirm removes; Undo restores.
  await ibd.getByRole('button', { name: /^Part logger : / }).locator('rect').first().click();
  await page.keyboard.press('Delete');
  const dialog = ibd.getByRole('alertdialog', { name: 'Confirm removal' }); await dialog.waitFor();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await ibd.getByRole('button', { name: /^Part logger : / }).waitFor();
  await page.keyboard.press('Delete'); await dialog.getByRole('button', { name: 'Confirm' }).click();
  assert.equal(await ibd.getByRole('button', { name: /^Part logger : / }).count(), 0);
  assert.equal(await ibd.getByRole('button', { name: /^Connector/ }).count(), 2);
  await ibd.getByRole('button', { name: 'Undo shared edit' }).click();
  await ibd.getByRole('button', { name: /^Part logger : / }).waitFor();
  await ibd.locator('.ibd-notice[role=status]').filter({ hasText: 'Undone.' }).waitFor();
  step('delete with impact confirmation, then undo');

  // Typing in a field never deletes the selection.
  await ibd.getByRole('button', { name: /^Part logger : / }).locator('rect').first().click();
  const nameField = ibd.getByLabel('Part name', { exact: true });
  await nameField.press('Home'); await nameField.press('Delete');
  assert.equal(await ibd.getByRole('alertdialog').count(), 0);
  assert.equal(await nameField.inputValue(), 'ogger');
  await nameField.fill('logger'); await nameField.press('Enter');
  await ibd.getByRole('button', { name: /^Part logger : / }).waitFor();
  step('Delete inside an input is ignored');

  // Persisted in the canonical library.
  const lib = await saved();
  assert.equal(lib.version, 2);
  assert.equal(lib.features.find((f) => f.id === 'P1').name, 'samples');
  const ctx = lib.ibdContexts[0];
  assert.equal(ctx.connectors.length, 3);
  assert.equal(ctx.connectors.find((c) => c.name === 'log') !== undefined, true);
  assert.equal(ctx.connectors[0].itemFlows.length, 1);
  assert.equal(Object.values(ctx.portSides).filter((s) => s === 'left').length, 1);
  assert.ok(ctx.partGeometry.R3, 'control geometry saved');
  assert.ok(lib.features.some((f) => f.name === 'logger' && f.kind === 'part'));
  step('saved project carries every edit in the canonical library');

  // Reload in a clean page.
  const fresh = await browser.newPage({ viewport: { width: 1600, height: 1000 } }); fresh.on('pageerror', (e) => errors.push(e.message)); fresh.on('dialog', (d) => d.accept());
  await fresh.goto('http://127.0.0.1:5173', { waitUntil: 'networkidle' });
  await fresh.locator('.activity-workspace #canvas .hits').first().waitFor({state:'attached'});
  await fresh.locator('.app-header input[type=file]').setInputFiles(out + '/p.json');
  const fi = fresh.getByRole('region', { name: 'Shared IBD workspace' });
  await fi.getByRole('button', { name: /^Part logger : / }).waitFor();
  assert.equal(await fi.getByRole('button', { name: /^Item flow/ }).count(), 1);
  step('reopen project restores parts, connectors and item flows');

  // SVG export.
  const dl = page.waitForEvent('download'); await ibd.getByRole('button', { name: 'Export IBD SVG' }).click();
  const svgPath = out + '/ibd.svg'; await (await dl).saveAs(svgPath);
  const svg = await readFile(svgPath, 'utf8');
  assert.match(svg, /logger/); assert.doesNotMatch(svg, /role="button"/);
  step('SVG export');
  await page.screenshot({ path: out + '/ibd.png' });
  assert.deepEqual(errors, []);
  console.log('PASS IBD task editor in the integrated app');
} finally { await browser.close(); }
