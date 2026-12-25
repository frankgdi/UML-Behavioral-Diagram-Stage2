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

  const diagram = {
    format: 'sequence-diagram',
    version: 1,
    diagramId: 'o3-lifeline-classification',
    lifelines: [
      { id: 'A', label: 'Sender', x: 160 },
      { id: 'B', label: 'Receiver', x: 390 },
    ],
    messages: [
      { id: 'm1', interaction: 'send', label: 'Send', sender: 'A', receiver: 'B', type: 'sync', y: 160 },
    ],
    fragments: [],
    meta: {
      name: 'Flow',
      source: 'Flow = (send . C)',
      context: { interactions: { send: { from: 'A', to: 'B' } } },
    },
  };
  const openDiagram = async () => {
    const [smartOpen] = await Promise.all([
      page.waitForEvent('filechooser'),
      page.getByRole('button', { name: 'Open File (Smart)' }).click(),
    ]);
    await smartOpen.setFiles({
      name: 'o3-lifeline-classification.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(diagram)),
    });
  };
  await openDiagram();

  const workspace = page.locator('.workspace-slot:not([hidden])');
  const header = (id) => workspace.locator(`[data-lifeline-id="${id}"] .dsd-lifeline-header`);
  await header('A').waitFor();
  const save = async () => {
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      workspace.locator('[data-save-json]').click(),
    ]);
    return JSON.parse(await readFile(await download.path(), 'utf8'));
  };
  const before = await save();
  assert.deepEqual(before.lifelines.map(({ id }) => id), ['A', 'B']);
  assert.notEqual(before.meta.sourceStale, true);

  const sender = await header('A').boundingBox();
  const receiver = await header('B').boundingBox();
  const y = sender.y + sender.height / 2;
  await page.mouse.move(sender.x + sender.width / 2, y);
  await page.mouse.down();
  await page.mouse.move(receiver.x + receiver.width / 2 + 90, y, { steps: 8 });
  await page.mouse.up();

  const afterDrag = await save();
  assert.deepEqual(afterDrag.lifelines.map(({ id }) => id), ['B', 'A']);
  assert.ok(afterDrag.lifelines[1].x > afterDrag.lifelines[0].x);
  assert.deepEqual(afterDrag.messages, before.messages);
  assert.equal(afterDrag.meta.source, before.meta.source);
  assert.notEqual(afterDrag.meta.sourceStale, true, 'Crossing another lifeline must keep the PA source usable.');
  console.log('SD lifeline crossing preserves message endpoints and the PA source.');

  await header('A').dblclick();
  const editor = workspace.locator('.dsd-element-modal:visible');
  await editor.getByLabel('Display label').fill('Updated sender');
  await editor.getByRole('button', { name: 'Update Lifeline' }).click();
  const afterEdit = await save();
  assert.equal(afterEdit.lifelines.find(({ id }) => id === 'A').label, 'Updated sender');
  const positions = ({ lifelines }) => lifelines.map(({ id, x }) => [id, x]);
  assert.deepEqual(positions(afterEdit), positions(afterDrag));
  assert.deepEqual(afterEdit.messages, afterDrag.messages);
  assert.equal(afterEdit.meta.sourceStale, true, 'Editing a lifeline label must mark the PA source stale.');
  console.log('SD lifeline property editing marks the PA source stale.');

  await page.reload();
  await openDiagram();
  await header('A').waitFor();
  const beforeAdd = await save();
  assert.notEqual(beforeAdd.meta.sourceStale, true);

  await workspace.getByRole('button', { name: '+ Lifeline', exact: true }).click();
  await editor.getByLabel('Lifeline ID').fill('C');
  await editor.getByLabel('Display label').fill('Observer');
  await editor.getByRole('button', { name: 'Add Lifeline', exact: true }).click();
  const afterAdd = await save();
  assert.deepEqual(afterAdd.lifelines.map(({ id }) => id), ['A', 'B', 'C']);
  const added = afterAdd.lifelines[2];
  assert.equal(added.label, 'Observer');
  assert.ok(added.x > Math.max(...beforeAdd.lifelines.map(({ x }) => x)));
  assert.deepEqual(afterAdd.messages, beforeAdd.messages);
  assert.equal(afterAdd.meta.sourceStale, true, 'Adding a lifeline changes both participants and layout.');
  console.log('SD lifeline creation changes behavior and layout and marks the PA source stale.');
} finally {
  try { await browser?.close(); }
  finally { await new Promise((resolve) => server.httpServer.close(resolve)); }
}
