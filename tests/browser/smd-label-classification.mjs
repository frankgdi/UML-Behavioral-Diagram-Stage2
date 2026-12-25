import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { preview } from 'vite';

const { chromium } = createRequire(import.meta.url)('playwright-core');
const server = await preview({ preview: { host: '127.0.0.1', port: 0 } });
let browser;
try {
  browser = await chromium.launch({ ...(process.env.CHROME_PATH ? {executablePath:process.env.CHROME_PATH} : {channel:process.env.O3_BROWSER_CHANNEL || 'msedge'}), headless:true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 950 } });
  await page.goto('http://127.0.0.1:' + server.httpServer.address().port);

  const fixture = JSON.parse(await readFile(
    new URL('../../fixtures/rs-order-conversion.smd.json', import.meta.url), 'utf8',
  ));
  const edgeId = 'o3-test-label';
  const edge = fixture.edges.find(({ source, target }) => source === 'join' && target === 'ship');
  Object.assign(edge, {
    id: edgeId,
    guard: 'ready',
    effect: 'dispatch',
    labelStyle: { fontSize: 14 },
    interaction: {
      condition: { triggers: [], localGuard: 'ready' },
      wrapper: {},
      behavior: { name: 'dispatch', signature: 'dispatch(order)' },
    },
  });
  const [smartOpen] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByRole('button', { name: 'Open File (Smart)' }).click(),
  ]);
  await smartOpen.setFiles({
    name: 'o3-label-classification.smd.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(fixture)),
  });

  const workspace = page.locator('.workspace-slot:not([hidden])');
  const label = workspace.locator(`[data-edge-label-id="${edgeId}"]`);
  await label.waitFor();

  const save = async () => {
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      workspace.locator('[data-save-json]').click(),
    ]);
    return JSON.parse(await readFile(await download.path(), 'utf8'));
  };
  const findEdge = (doc) => doc.edges.find(({ id }) => id === edgeId);
  const before = await save();
  assert.ok(before.meta.source);
  assert.notEqual(before.meta.sourceStale, true);

  const { x, y, width, height } = await label.boundingBox();
  const centerX = x + width / 2;
  const centerY = y + height / 2;
  await page.mouse.move(centerX, centerY);
  await page.mouse.down();
  await page.mouse.move(centerX + 28, centerY + 16, { steps: 4 });
  await page.mouse.up();

  const afterDrag = await save();
  assert.notDeepEqual(findEdge(afterDrag).labelAnchor, findEdge(before).labelAnchor);
  assert.equal(afterDrag.meta.source, before.meta.source);
  assert.notEqual(afterDrag.meta.sourceStale, true, 'Dragging a transition label must keep the PA source usable.');
  console.log('SMD transition label drag preserves the PA source.');

  const labelControls = workspace.getByRole('region', { name: 'Transition Label Controls' });
  await labelControls.getByRole('button', { name: /Format Label/ }).click();
  const format = page.getByRole('dialog', { name: 'Format Transition Label' });
  await format.getByLabel(/Font Weight/).selectOption('bold');
  await format.getByRole('button', { name: '完成' }).click();
  const afterStyle = await save();
  assert.equal(findEdge(afterStyle).labelStyle.fontWeight, 'bold');
  assert.notEqual(afterStyle.meta.sourceStale, true, 'Changing font weight must keep the PA source usable.');

  await labelControls.getByRole('button', { name: /Format Label/ }).click();
  await format.getByLabel(/Automatic: one action per line/).uncheck();
  await format.getByLabel(/條件之後換行/).check();
  await format.getByRole('button', { name: '完成' }).click();
  const afterBreaks = await save();
  assert.deepEqual(findEdge(afterBreaks).labelLineBreaks, ['afterCondition']);
  assert.notEqual(afterBreaks.meta.sourceStale, true, 'Changing line breaks must keep the PA source usable.');

  await labelControls.getByRole('combobox').selectOption('signature');
  const afterDisplayMode = await save();
  assert.equal(findEdge(afterDisplayMode).labelDisplayMode, 'signature');
  assert.equal(afterDisplayMode.meta.source, before.meta.source);
  assert.notEqual(afterDisplayMode.meta.sourceStale, true, 'Changing the label display mode must keep the PA source usable.');
  console.log('SMD label formatting, line breaks, and display mode preserve the PA source.');

  const guard = workspace.locator('.inspector').getByLabel('Guard', { exact: true });
  await guard.fill('canDispatch');
  await guard.press('Tab');
  const afterGuardEdit = await save();
  assert.equal(findEdge(afterGuardEdit).guard, 'canDispatch');
  assert.equal(afterGuardEdit.meta.source, before.meta.source);
  assert.equal(afterGuardEdit.meta.sourceStale, true, 'Editing a transition guard must mark the PA source stale.');
  console.log('SMD guard edit marks the PA source stale.');
} finally {
  try { await browser?.close(); }
  finally { await new Promise((resolve) => server.httpServer.close(resolve)); }
}
