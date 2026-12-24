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
  await page.getByRole('tab', { name: /^Block Definition Diagram/ }).click();
  await page.getByText('Open Library BDD', { exact: true }).click();
  await page.getByText('Load Station example', { exact: true }).click();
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
  // GHIP integration checks
  const [svgFile] = await Promise.all([page.waitForEvent('download'), ws.locator('[data-action="export-svg"]').click()]);
  const svg = await readFile(await svgFile.path(), 'utf8');
  const paths = svg.match(/<path\b[^>]*data-kind="interrupt"[^>]*>/g) ?? [];
  assert.equal(paths.length, 1);
  assert.match(paths[0], /data-edge="e2"/);
  assert.equal(paths[0].match(/ d="([^"]+)"/)[1], await marked.getAttribute('d'));
  console.log('PASS exported SVG');

  await page.getByText('Process Algebra · syntax and diagram compatibility').click();
  await page.locator('#process-target-select').selectOption('AD');
  const cases = [
    ['Handler = i2\nMain = ([interrupt[e: ref Handler]]: i1)', /Compatible with the selected diagram\.$/],
    ['Main = ([interrupt[e: ref Handler]]: i1)\nHandler = entry(i2 : i3)', /cannot display.*Reference path: AD:Handler/s],
    ['Main = i1\nHandler = entry(i2 : i3)', /Compatible.*Warning.*not referenced/s],
  ];
  for (const [source, expected] of cases) {
    await page.getByLabel('Process expression').fill(source);
    await page.getByRole('button', {name:'Check',exact:true}).click();
    assert.match(await page.locator('.process-inspector:has(#process-target-select) [aria-live]').innerText(), expected);
  }
  await page.getByText('Process Algebra · syntax and diagram compatibility').click();
  await page.locator('.nv-trigger').click();
  await page.locator('.nv-create').click();
  await page.getByLabel('視圖名稱').fill('GHIP interrupt');
  await page.getByLabel('視圖名稱').press('Enter');
  const save = async () => {
    const [file] = await Promise.all([page.waitForEvent('download'),page.locator('.nv-footer button').click()]);
    return readFile(await file.path());
  };
  const project = await save();
  const before = JSON.parse(project);
  assert.ok(before.views.some(v => v.kind === 'activity' && v.name === 'GHIP interrupt'));
  assert.ok(before.sharedLibraries.structure.definitions.some(d => d.name === 'Station'));
  // Hold the editor script until Smart Open receives the file on a cold start.
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  await page.route('**/activity-lib/editor.js', async route => {
    await gate;
    await route.continue();
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByLabel('Open File (Smart)').setInputFiles({name:'test.project.json',mimeType:'application/json',buffer:project});
  release();
  await check('e2');
  await page.locator('.nv-trigger').click();
  await page.getByText('GHIP interrupt',{exact:true}).first().waitFor();
  const after = JSON.parse(await save());
  assert.deepEqual(after.views, before.views);
  assert.deepEqual(after.sharedLibraries.structure, before.sharedLibraries.structure);
  const revision = after.revisions.find(r => r.revisionId === after.diagrams.activity.revisionId);
  assert.equal(revision.process.source.context.interruptExits[0].edgeId, 'e2');
  assert.deepEqual(revision.drawing.edges.filter(e => e.kind === 'interrupt').map(e => e.id), ['e2']);
  assert.deepEqual(errors, []);
  console.log('PASS GHIP region selection, reassignment, JSON reopen and fresh PA projection');
} finally {
  await browser?.close();
  await server.close();
}
