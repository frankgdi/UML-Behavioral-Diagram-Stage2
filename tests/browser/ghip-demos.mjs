// npm run build && CHROME_PATH=/path/to/chromium node tests/browser/ghip-demos.mjs
import { chromium } from 'playwright-core';
import { preview } from 'vite';
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';

const server = await preview({preview:{host:'127.0.0.1',port:0}});
const browser = await chromium.launch({executablePath:process.env.CHROME_PATH});
try {
  const page = await browser.newPage({viewport:{width:1600,height:1000}});
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', e => { console.error(e.message); errors.push(e.message); });
  page.on('dialog', dialog => dialog.accept());
  await page.goto('http://127.0.0.1:' + server.httpServer.address().port);
  await page.getByRole('tab',{name:/^Activity Diagram/}).click();
  const ws = page.locator('.activity-workspace');
  const choose = label => ws.locator('#sample-select').selectOption({label});
  const download = async selector => {
    const [file] = await Promise.all([page.waitForEvent('download'),ws.locator(selector).click()]);
    return readFile(await file.path());
  };
  const save = async () => JSON.parse(await download('[data-save-json]'));
  async function check(label, verify) {
    const doc = await save();
    assert.ok(!doc.meta.sourceStale);
    await choose('Two exits, one interrupt');
    await page.getByLabel('Open File (Smart)').setInputFiles({name:label+'.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(doc))});

    await page.locator('.global-banner').filter({hasText:label+'.json'}).waitFor();
    await ws.locator('[data-action="process-algebra"]').click();
    await ws.locator('#pa-example').selectOption('current');
    await ws.locator('#pa-load').click();
    await ws.locator('#pa-dialog').waitFor({state:'hidden'});
    const fresh = await save();
    const svg = String(await download('[data-action="export-svg"]'));
    assert.deepEqual(fresh.meta.source.context, doc.meta.source.context);
    verify(fresh, svg);
    console.log('PASS',label);
  }
  const region = async id => {
    await ws.locator('.region-hit[data-id="'+id+'"]').waitFor();
    const box = await ws.locator('.region-hit[data-id="'+id+'"]').boundingBox();
    await page.mouse.click(box.x+box.width/3,box.y+1);
    await ws.locator('.ad-bindings summary').click();
  };
  const change = async (selector,value) => {
    const input = ws.locator(selector);
    await input.fill(value);
    await input.press('Tab');
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true)))));
  };
  await choose('Nested recovery');
  await region('r2');
  await ws.locator('[data-cmd="fold-region"]').click();
  assert.equal(await ws.locator('.node-hit[data-id="n1"]').count(), 0);
  await ws.locator('[data-cmd="fold-region"]').click();
  await ws.locator('.node-hit[data-id="n1"]').waitFor();
  await change('[data-field="label"]','Protected work');
  await check('Nested recovery',(doc, svg) => {
    assert.ok(doc.regions.some(r=>r.regionInterrupt && r.label==='Protected work'));
    assert.match(svg,/data-region-interrupt="r2"/);
    assert.ok(doc.edges.some(e=>e.kind==='exception'));
  });
  await choose('Three choices and conditional join');
  const branch = await save();
  const join = branch.nodes.find(n=>n.type==='join');
  await ws.locator('.node-hit[data-id="'+join.id+'"]').click();
  await change('[data-field="joinSpec"]','both');
  const id = branch.edges.find(e=>e.label==='[yes]').id;
  const pos = await ws.locator('.edge-hit[data-id="'+id+'"]').evaluate(path=>{
    const p=path.getPointAtLength(path.getTotalLength()/2).matrixTransform(path.getScreenCTM());
    return [p.x,p.y];
  });
  await page.mouse.click(...pos);
  assert.equal(await ws.locator('[data-field="label"]').inputValue(),'[yes]');
  await change('[data-field="label"]','[approved]');
  assert.equal((await save()).edges.find(e=>e.id===id).label,'[approved]');
  await check('Branching',(doc,svg)=>{
    assert.match(svg,/approved/);
    assert.match(svg,/both/);
    assert.ok(doc.nodes.some(n=>n.joinSpec==='both'));
  });
  await choose('Orders expansion and shared buffer');
  await ws.locator('.node-hit[data-id="n2"]').click();
  await change('[data-field="pins"]','out changed : Order');
  await region('r1');
  await ws.locator('[data-model="mode"]').selectOption('stream');
  await check('Data and expansion',(doc,svg)=>{
    assert.match(svg,/changed/);
    assert.match(svg,/«stream»/);
    assert.ok(doc.edges.some(e=>e.sourcePin===doc.nodes.find(n=>n.id==='n2').pins[0].id));
  });
  await choose('Allocated partitions');
  await ws.locator('.lane-header[data-id="p2"]').click();
  await change('[data-field="name"]','Client');
  await ws.locator('[data-cmd="lane-right"]').click();
  await check('Allocated partitions',(doc,svg)=>{
    assert.ok(doc.lanes.some(l=>l.name==='Client' && l.order===1 && l.allocation==='B1'));
    assert.match(svg,/allocate/);
  });
  assert.deepEqual(errors,[]);
} finally {
  await browser.close();
  await server.close();
}
