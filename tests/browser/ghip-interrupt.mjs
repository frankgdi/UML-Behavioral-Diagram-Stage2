// npm run build && node tests/browser/ghip-interrupt.mjs (requires playwright-core)
import { chromium } from 'playwright-core';
import { preview } from 'vite';
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';

const server = await preview({ preview: { host: '127.0.0.1', port: 0 } });
let browser;
try {
  browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
  const page = await browser.newPage({ viewport: { width: 1500, height: 940 } });
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('dialog', d => d.accept());
  await page.goto('http://127.0.0.1:' + server.httpServer.address().port);
  await page.getByRole('tab', { name: /^Activity Diagram/ }).click();
  const ws = page.locator('.activity-workspace');
  await ws.locator('#sample-select').selectOption({ label: 'Two exits, one interrupt' });
  const marked = ws.locator('#canvas path[data-kind="interrupt"]');
  const check = async id => {
    await ws.locator('#canvas path[data-kind="interrupt"][data-edge="' + id + '"]').waitFor();
    assert.equal(await marked.count(), 1);
  };
  await check('e3');
  const frame = ws.locator('#canvas .region-hit[data-id="r1"]');
  const box = await frame.boundingBox();
  await page.mouse.click(box.x + box.width / 3, box.y + 1);
  await ws.locator('[data-field="interruptExit"]').selectOption('e2');
  await check('e2');
  const [download] = await Promise.all([page.waitForEvent('download'), ws.locator('[data-save-json]').click()]);
  const data = await readFile(await download.path());
  const saved = JSON.parse(data);
  assert.equal(saved.meta.source.context.interruptExits[0].edgeId, 'e2');
  assert.ok(!saved.meta.sourceStale);
  await ws.locator('#sample-select').selectOption({ label: 'Two exits, one interrupt' });
  await check('e3');
  await page.getByLabel('Open File (Smart)').setInputFiles({ name: 'interrupt.json', mimeType: 'application/json', buffer: data });
  await check('e2');
  await ws.locator('[data-action="process-algebra"]').click();
  await ws.locator('#pa-example').selectOption('current');
  assert.equal(JSON.parse(await ws.locator('#pa-context').inputValue()).interruptExits[0].edgeId, 'e2');
  await ws.locator('#pa-load').click();
  await ws.locator('#pa-dialog').waitFor({ state: 'hidden' });
  await check('e2');
  assert.deepEqual(errors, []);
  console.log('PASS GHIP region selection, reassignment, JSON reopen and fresh PA projection');
} finally {
  await browser?.close();
  await server.close();
}
