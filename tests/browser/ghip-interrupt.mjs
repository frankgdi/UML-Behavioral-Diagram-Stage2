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
  const drag = async (x,y,dx,dy) => {
    await page.mouse.move(x,y);
    await page.mouse.down();
    await page.mouse.move(x+dx,y+dy,{steps:8});
    await page.mouse.up();
  };
  const reroute = async (active,delta) => {
    const box = await frame.boundingBox();
    await drag(box.x+box.width/3,box.y+1,delta,6);
    await page.waitForFunction(x=>Math.abs(document.querySelector('.activity-workspace .region-hit').getBoundingClientRect().x-x)>2,box.x);
    for (const id of ['e2','e3']) {
      await ws.locator('[data-pick]').selectOption('edge:'+id);
      const handle = ws.locator('.seg-handle[data-id="'+id+'"]').first();
      const h = await handle.boundingBox();
      const horizontal = await handle.evaluate(el=>el.classList.contains('h'));
      const path = ws.locator('path.edge-hit[data-id="'+id+'"]');
      const before = await path.getAttribute('d');
      await drag(h.x+h.width/2,h.y+h.height/2,horizontal?0:delta,horizontal?delta:0);
      await page.waitForFunction(({id,before})=>document.querySelector('.activity-workspace .edge-hit[data-id="'+id+'"]').getAttribute('d')!==before,{id,before});
    }
    await check(active);
    const [svg] = await Promise.all([page.waitForEvent('download'),ws.locator('[data-action="export-svg"]').click()]);
    const paths = String(await readFile(await svg.path())).match(/<path[^>]*data-kind="interrupt"[^>]*>/g);
    assert.equal(paths.length,1);
    assert.ok(paths[0].includes('data-edge="'+active+'"'));
    assert.match(paths[0],/L[^L]+L[^L]+L[^L]+L/);
  };
  await reroute('e3',12);
  await ws.locator('[data-pick]').selectOption('region:r1');
  await ws.locator('[data-field="interruptExit"]').selectOption('e2');
  await check('e2');
  await reroute('e2',-9);
  const [download] = await Promise.all([page.waitForEvent('download'), ws.locator('[data-save-json]').click()]);
  const data = await readFile(await download.path());
  const saved = JSON.parse(data);
  assert.equal(saved.meta.source.context.interruptExits[0].edgeId, 'e2');
  assert.ok(!saved.meta.sourceStale);
  for (const id of ['e2','e3']) assert.ok(saved.edges.find(e=>e.id===id).manual);
  console.log('PASS both exit drags and boundary moves before and after reassignment');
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
