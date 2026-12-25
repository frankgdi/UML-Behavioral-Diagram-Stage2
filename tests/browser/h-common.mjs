import {chromium} from 'playwright-core';
import {preview} from 'vite';
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
const server=await preview({preview:{host:'127.0.0.1',port:0}});
const browser=await chromium.launch({executablePath:process.env.CHROME_PATH});
try {
 const page=await browser.newPage();
 const errors=[];
 page.context().on('page',p=>p.on('pageerror',e=>errors.push(e.message)));
 await page.goto('http://127.0.0.1:'+server.httpServer.address().port);
 await page.getByRole('tab',{name:/^Activity Diagram/}).click();
 const box=page.locator('.process-inspector:has(#process-target-select)');
 await box.locator('summary').first().click();
 await box.locator('#process-target-select').selectOption('AD');
 await box.locator('details summary').first().click();
 for(const expr of ['(loop(2,4)[ok]: i1 . C)','([expansion[parallel]]: i1 . C)','([interrupt[i2:i3 . C]]: i1 . C)','i1 alt[g1,g2] i2 alt[g3] i3','ref Prepare']){
  await box.getByLabel('Process expression').fill(expr);
  await box.getByLabel('Optional model/check context (JSON)').fill(JSON.stringify(expr.startsWith('ref')?{definitions:{Prepare:{kind:'AD',source:'i1 . C'}}}:{}));
  const [p]=await Promise.all([page.context().waitForEvent('page',{timeout:9000}),box.getByRole('button',{name:'Generate preview'}).click()]);
  const ad=p.locator('.activity-workspace');
  await ad.locator('#canvas .node-hit').first().waitFor({timeout:12000});
  const [f]=await Promise.all([p.waitForEvent('download'),ad.locator('[data-save-json]').click()]);
  const d=JSON.parse(await readFile(await f.path()));
  console.log(expr,JSON.stringify([d.nodes.map(n=>n.label),d.edges.map(e=>[e.label,e.name,e.kind,e.constraint]),d.regions.map(r=>[r.kind,r.mode])]));
  assert.ok(d.nodes.length);
  if(expr.includes('loop')) assert.ok(d.edges.some(e=>e.label==='[ok]' && e.constraint==='{min = 2, max = 4}'));
  if(expr.includes('expansion')) assert.ok(d.regions.some(r=>r.kind==='expansion' && r.mode==='parallel'));
  if(expr.includes('interrupt')) {
   assert.ok(d.regions.some(r=>r.kind==='interruptible'));
   assert.equal(d.edges.filter(e=>e.kind==='interrupt').length,1);
   assert.ok(d.nodes.some(n=>n.label==='i2'));
  }
  if(expr.includes('alt')) {
   const choice=d.nodes.find(n=>n.type==='decision');
   assert.deepEqual(d.edges.filter(e=>e.from===choice.id).map(e=>e.label).sort(),['[g1]','[g2]','[g3]']);
  }
  if(expr.startsWith('ref')) assert.ok(d.nodes.some(n=>n.label==='Prepare'));
  const [svg]=await Promise.all([p.waitForEvent('download'),ad.locator('[data-action=export-svg]').click()]);
  const xml=await readFile(await svg.path(),'utf8');
  assert.match(xml,/<svg/);
  assert.doesNotMatch(xml,/NaN|undefined/);
  await p.close();
 }
 assert.deepEqual(errors,[]);
}finally{await browser.close();await server.close();}
