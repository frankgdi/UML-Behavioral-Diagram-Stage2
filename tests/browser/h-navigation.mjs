import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {chromium} from 'playwright-core';
import {preview} from 'vite';
const server=await preview({preview:{host:'127.0.0.1',port:0}});
const browser=await chromium.launch({executablePath:process.env.CHROME_PATH});
const errors=[];
try{
 const ctx=await browser.newContext({viewport:{width:1650,height:1020}});
 ctx.setDefaultTimeout(5500);
 ctx.on('page',p=>{p.on('dialog',d=>d.accept());p.on('pageerror',e=>{errors.push(e.message);console.log('ERROR',e.message)})});
 const p=await ctx.newPage();
 await p.goto('http://127.0.0.1:'+server.httpServer.address().port);
 await p.getByRole('tab',{name:/^Activity Diagram/}).click();
 const ws=p.locator('.activity-workspace'),svg=ws.locator('#canvas');
 await svg.locator('.hits').waitFor({state:'attached'});
 const open=async(name,buf)=>{
  await p.getByLabel('Open File (Smart)').setInputFiles({name,mimeType:'application/json',buffer:buf});
  const notice=p.locator('.global-banner').filter({hasText:name});
  await notice.waitFor();
  assert.ok(!(await notice.evaluate(e=>e.classList.contains('is-error'))),await notice.innerText());
  await p.waitForTimeout(150);
 };
 const save=async()=>{
  const [dl]=await Promise.all([p.waitForEvent('download'),ws.locator('[data-save-json]').click()]);
  return JSON.parse(await readFile(await dl.path(),'utf8'));
 };
 const graph=d=>[d.nodes,d.edges,d.hierarchies];
 const frame=(page,id)=>page.locator((page===p?'.activity-workspace #canvas ':'')+'.hierarchy-hit[data-id="'+id+'"]');
 async function menu(page,id,label){
  const xy=await frame(page,id).evaluate(el=>{
   const r=el.getBoundingClientRect();
   for(let f=.1;f<=.91;f+=.05)for(const pt of [[r.left+r.width*f,r.top+1],[r.left+1,r.top+r.height*f],[r.right-1,r.top+r.height*f],[r.left+r.width*f,r.bottom-1]])
    if(document.elementFromPoint(...pt)===el)return pt;
   return null;
  });
  assert.ok(xy,id+' '+label);
  await page.mouse.click(...xy,{button:'right'});
  await page.locator(page===p?'.hierarchy-menu button':'aside button').filter({hasText:label}).click();
 }
 async function child(page,id){
  const [w]=await Promise.all([ctx.waitForEvent('page'),menu(page,id,'Open in New Window')]);
  await w.locator('svg #vp').waitFor({state:'attached'});
  return w;
 }
 const view=()=>svg.locator('#vp').getAttribute('transform');
 const count=()=>svg.locator('.node-hit').count();
 for(const name of ['sequential','decision','parallel','object-flow','multiple-boundary','nested']){
  await open(name+'.json',await readFile('examples/gh-navigation/'+name+'.json'));
  const base=await save(),g=graph(base);
  assert.equal(await count(),base.nodes.length);
  const outer=frame(p,'Order'),normal=await outer.boundingBox();
  await menu(p,'Order','Collapse Subactivity');
  assert.ok((await outer.boundingBox()).width<normal.width);
  assert.equal(await svg.locator('[data-hierarchy=Order]').evaluate(el=>getComputedStyle(el).strokeWidth),'4px');
  if(name==='multiple-boundary'){
   const r=await outer.boundingBox();
   await p.mouse.move(r.x+r.width/2,r.y+r.height/2);await p.mouse.down();
   await p.mouse.move(r.x+r.width/2+35,r.y+r.height/2+42,{steps:6});await p.mouse.up();
   assert.ok((await outer.boundingBox()).x>r.x+25);
   assert.deepEqual(graph(await save()),g);
  }
  const ids=base.hierarchies[0].memberNodes;
  for(const edge of base.edges.filter(e=>ids.includes(e.from)!==ids.includes(e.to))){
   const path=svg.locator('[data-edge="'+edge.id+'"]');
   assert.deepEqual(await path.evaluate(el=>[el.dataset.source,el.dataset.target,el.dataset.flow]),[edge.from,edge.to,edge.kind]);
  }
  await menu(p,'Order','Expand Subactivity');
  assert.deepEqual(graph(await save()),g);
  await menu(p,'Order','Fade Contents');
  assert.ok(await svg.locator('[data-layer=nodes] > g[style*="opacity"]').count());
  assert.equal(await svg.locator('[data-hierarchy=Order]').evaluate(el=>getComputedStyle(el).strokeDasharray),'none');
  await menu(p,'Order','Hide Contents');
  assert.equal(await count(),base.nodes.length-ids.length);
  assert.deepEqual(await outer.boundingBox(),normal);
  await menu(p,'Order','Restore Normal Display');
  assert.equal(await count(),base.nodes.length);
  assert.notEqual(await svg.locator('[data-hierarchy=Order]').evaluate(el=>getComputedStyle(el).strokeDasharray),'none');
  if(name==='sequential'){
   const b=await svg.boundingBox(),initial=await view();
   await p.mouse.move(b.x+100,b.y+100);
   await p.mouse.down();await p.mouse.move(b.x+135,b.y+130,{steps:6});await p.mouse.up();
   assert.notEqual(await view(),initial);
   await ws.locator('[data-action=fit]').click();
   const n=svg.locator('.node-hit[data-id=Read]'),r=await n.boundingBox();
   await p.mouse.move(r.x+20,r.y+15);await p.mouse.down();
   await p.mouse.move(r.x+20,r.y+52,{steps:6});await p.mouse.up();
   assert.notEqual((await save()).nodes.find(n=>n.id==='Read').y,base.nodes.find(n=>n.id==='Read').y);
   await ws.locator('[data-action=undo]').click();
  }
  if(name==='multiple-boundary'){
   const before=await view();
   const w=await child(p,'Order');
   assert.equal(await w.locator('[data-external]').count(),6);
   assert.equal(await w.locator('[data-external][data-flow=object]').count(),2);
   assert.equal(await w.locator('[data-direction=in]').count(),3);
   assert.equal(await w.locator('[data-direction=out]').count(),3);
   await w.getByLabel('Show External Connections').uncheck();
   assert.equal(await w.locator('[data-external]').count(),0);
   const original=await w.locator('#vp').getAttribute('transform');
   await w.locator('svg').focus();await w.keyboard.press('Control+=');
   const childView=await w.locator('#vp').getAttribute('transform');
   assert.notEqual(original,childView);
   await w.close();assert.equal(await view(),before);
   const file=await save();
   await open('window.json',Buffer.from(JSON.stringify(file)));
   const restored=await child(p,'Order');
   assert.equal(await restored.getByLabel('Show External Connections').isChecked(),false);
   assert.equal(await restored.locator('#vp').getAttribute('transform'),childView);
   await restored.close();
   assert.deepEqual(graph(await save()),g);
  }
  if(name==='nested'){
   await svg.focus();
   const initial=await view();
   for(const [n,expected] of [[1,1],[2,2],[3,3]]){
    await p.keyboard.press(String(n));
    assert.equal(await svg.locator('.hierarchy-frame').count(),expected);
    assert.equal(await view(),initial);
   }
   await menu(p,'Card','Restore Normal Display');
   await svg.focus();
   await p.keyboard.press('Control+=');
   const zoomed=await view();
   await p.keyboard.press('2');assert.equal(await view(),zoomed);
   await p.keyboard.press('3');assert.equal(await view(),zoomed);
   await p.keyboard.press('Control+-');
   await menu(p,'Card','Restore Normal Display');
   const target=svg.locator('[data-layer=nodes] > [data-id=Pay]');
   const size=(await target.boundingBox()).width;
   await svg.focus();await p.keyboard.press('Control+=');
   assert.ok((await target.boundingBox()).width>size);
   await p.keyboard.press('Control+-');assert.equal(await view(),initial);
   const b=await svg.boundingBox();
   await p.mouse.move(b.x+b.width/2,b.y+b.height/2);await p.mouse.wheel(0,-140);
   await p.waitForTimeout(180);assert.notEqual(await view(),initial);
   await ws.locator('[data-action=fit]').click();
   const w=await child(p,'Order'),sub=await child(w,'Payment');
   assert.equal(await sub.locator('header strong').innerText(),'Payment');
   await sub.close();await w.close();
   await menu(p,'Order','Expand Compactly');
   const saved=await save();
   await open('restored.json',Buffer.from(JSON.stringify(saved)));
   assert.deepEqual(graph(await save()),g);
   assert.equal(await outer.getAttribute('data-mode'),'compact');
  }
  console.log('PASS',name);
 }
 assert.deepEqual(errors,[]);
}finally{await browser.close();await server.close()}
