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
  await ws.locator('.node-hit[data-id="n1"]').waitFor({state:'detached'});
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
  const flow = (await save()).edges.find(e=>e.sourcePin && e.from==='n2');
  const point = await ws.locator('.edge-hit[data-id="'+flow.id+'"]').evaluate(path=>{
    for(let i=1;i<20;i++) {
      const pt=path.getPointAtLength(path.getTotalLength()*i/20).matrixTransform(path.getScreenCTM());
      if(document.elementFromPoint(pt.x,pt.y)===path) return [pt.x,pt.y];
    }
    throw Error('No exposed segment on the second producer flow');
  });
  await page.mouse.click(...point);
  await ws.locator('.ad-bindings summary').click();
  await change('[data-model="weight"]','2');
  await change('[data-model="transformation"]','convert');
  await check('Data and expansion',(doc,svg)=>{
    assert.match(svg,/changed/);
    assert.match(svg,/weight=2/);
    assert.match(svg,/transformation=convert/);
    assert.equal(doc.edges.find(e=>e.id===flow.id).weight,'2');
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
  const bdd = page.getByRole('tab',{name:/^Block Definition Diagram/});
  const activity = page.getByRole('tab',{name:/^Activity Diagram/});
  await bdd.click();
  await page.getByText('Open Library BDD',{exact:true}).click();
  await page.getByText('Load Station example',{exact:true}).click();
  await activity.click();
  await ws.locator('.lane-header[data-id="p2"]').click();
  await ws.locator('.ad-bindings summary').click();
  await change('[data-model="allocation"]','R1');
  await ws.getByText('«allocate» left',{exact:true}).waitFor();
  await bdd.click();
  const inspector = page.locator('[aria-label="Structured feature inspector"]');
  await inspector.getByRole('button',{name:/^left · .*part/}).click();
  await inspector.getByLabel('Name',{exact:true}).fill('Renamed');
  await inspector.getByRole('button',{name:/^Renamed · .*part/}).waitFor();
  await activity.click();
  await ws.getByText('«allocate» Renamed',{exact:true}).waitFor();
  await check('Structure rename',(doc,svg)=>{
    assert.equal(doc.lanes.find(l=>l.id==='p2').allocation,'R1');
    assert.deepEqual(doc.nodes.find(n=>n.interaction==='i2').excluded.Role,['Customer']);
    assert.match(svg,/«allocate» Renamed/);
  });

  await choose('Nested partitions (named group)');
  const nested = await save();
  const leaf = nested.lanes.find(l=>l.name==='Sales');
  const parent = leaf.ancestors.at(-1).id;
  await ws.locator('.lane-header[data-id="'+leaf.id+'"]').click();
  await change('[data-parent-id="'+parent+'"]','Store');
  await ws.locator('[data-cmd="lane-right"]').click();
  await check('Nested headers',(doc,svg)=>{
    const children=doc.lanes.filter(l=>l.ancestors.some(a=>a.id===parent && a.name==='Store'));
    assert.deepEqual(children.map(l=>l.name),['Warehouse','Sales']);
    assert.equal(doc.nodes.find(n=>n.interaction==='i2').lane,leaf.id);
    assert.match(svg,/>Store</);
  });

  await choose('T13 Nested expressions');
  await ws.locator('[data-action="process-algebra"]').click();
  await ws.locator('#pa-example').selectOption('current');
  const source = ws.locator('#pa-source');
  await source.fill((await source.inputValue()).replace(' alt ', ' alt[card payment accepted,invoice requested] '));
  await ws.locator('#pa-load').click();
  await ws.locator('#pa-dialog').waitFor({state:'hidden'});
  await ws.locator('#canvas .drawing [data-layer="labels"] text').first().waitFor();
  const collisions = await ws.locator('#canvas .drawing').evaluate(root=>{
    const boxes = [...root.querySelectorAll('[data-layer="nodes"] > g')].map(el=>el.getBBox());
    const labels = [...root.querySelectorAll('[data-layer="labels"] text')].map(el=>el.getBBox());
    const overlaps = (a,b)=>Math.min(a.x+a.width,b.x+b.width)>Math.max(a.x,b.x)+1 &&
      Math.min(a.y+a.height,b.y+b.height)>Math.max(a.y,b.y)+1;
    return {nodes:boxes.length,labels:labels.length,collisions:labels.filter((l,i)=>[...boxes,...labels.slice(0,i)].some(b=>overlaps(l,b))).length};
  });
  console.log('Measured', collisions);
  assert.ok(collisions.nodes>=10 && collisions.labels>=2);
  assert.equal(collisions.collisions,0);
  console.log('PASS T13',collisions);
  assert.deepEqual(errors,[]);
} finally {
  await browser.close();
  await server.close();
}
