// Run from the project root with Playwright and Chrome. Set CHROME_PATH or CHECK_DIR if needed.
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const {pathToFileURL} = require('node:url');
const {chromium} = require(process.env.PLAYWRIGHT_PATH || require.resolve('playwright', {
 paths: [process.cwd(),path.dirname(process.execPath)]
}));
const dir = path.resolve(process.env.CHECK_DIR || fs.mkdtempSync(path.join(require('node:os').tmpdir(),'named-views-')));
console.log('Browser evidence',dir);
fs.mkdirSync(dir,{recursive:true});
(async () => {
 const vite = await import(pathToFileURL(path.resolve('node_modules/vite/dist/node/index.js')).href);
 const server = await vite.createServer({server:{host:'127.0.0.1',port:5178},logLevel:'error'});
 let b,p;
 const errors=[];
 const btn = name => p.getByRole('button',{name,exact:true});
 const click = name => btn(name).click();
 const l = selector => p.locator(selector);
 const submit = () => l('.nv-dialog button[type=submit]').click();
 const shot = name => p.screenshot({path:path.join(dir,name+'.png')});
 const delay = ms => p.waitForTimeout(ms);
 async function init() {
  p=await b.newPage({viewport:{width:1700,height:1073},acceptDownloads:true});
  p.on('pageerror',e=>{console.error(e.message);errors.push(e.message)});
  p.on('dialog',d=>d.accept());
  p.setDefaultTimeout(20000);
  await p.goto(server.resolvedUrls.local[0]);
  await l('svg.diagram-canvas [data-node-id]').first().waitFor();
  await l('.activity-workspace #canvas .hits').first().waitFor({state:'attached'});
  await delay(400);
 }
 async function save(name) {
  const [dl]=await Promise.all([p.waitForEvent('download'),click('Save Project')]);
  const file=path.join(dir,name+'.json');
  await dl.saveAs(file);
  await delay(120);
  if(await btn('關閉通知').count()) await click('關閉通知');
  const j=JSON.parse(fs.readFileSync(file,'utf8'));
  console.log(name,j.version,j.views?.map(v=>v.name),j.revisions?.length,'revisions',j.parked?.length,'parked');
  return j;
 }
 async function load(file) {
  await l('.header-actions input[type=file]').setInputFiles(file);
  await l('.global-banner').first().waitFor();
  console.log(await l('.global-banner').first().textContent());
  assert.equal(await l('.global-banner.is-error').count(),0);
  if(await btn('關閉通知').count()) await click('關閉通知');
  await delay(350);
 }
 async function create(name) {
  await l('.nv-create').click();
  await l('.nv-dialog input').fill(name);
  await submit();
 }
 async function manage(name,op) {
  const more=btn('管理 '+name);
  if(await more.getAttribute('aria-expanded')!=='true') await more.click();
  await click(op);
 }
 async function zoom(sel='svg.diagram-canvas') {
  const box=await l(sel).first().boundingBox();
  await p.mouse.move(box.x+box.width*.45,box.y+box.height*.48);
  await p.mouse.wheel(0,-150);
  await delay(300);
 }
 const open=name=>click('Open View · '+name);
 const tab=name=>p.getByRole('tab',{name:new RegExp(name)}).click();
 const smd='state-machine';
 const x=j=>j.revisions.find(r=>r.revisionId===j.diagrams[smd].revisionId).drawing.nodes.find(n=>n.id==='sample').x;
 try {
  await server.listen();
  b=await chromium.launch({executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
  console.log('Chrome',b.version());
  await init();
  const old=await save('legacy');
  assert.equal(old.version,1);
  await l('.nv-trigger').click();
  await create('A');await zoom();await create('B');await zoom();await create('C');
  await create('   ');await l('.nv-error').waitFor();await p.keyboard.press('Escape');await l('.nv-dialog').waitFor({state:'detached'});
  await create(' A ');await btn('取代同名視圖').waitFor();await click('取消');
  const start=await save('start');
  assert.equal(start.views.length,3);assert.equal(start.revisions.length,3);
  assert.notEqual(start.views[0].camera.scale,start.views[1].camera.scale);
  await open('A');await delay(150);
  const opened=await save('opened');
  assert.deepEqual(opened.views,start.views);
  assert.deepEqual(opened.diagrams[smd].camera,start.views[0].camera);
  await create('C');await click('取代同名視圖');
  const replaced=await save('replaced');
  assert.deepEqual(replaced.views[2],{...start.views[2],camera:start.views[0].camera});
  await manage('B','Rename');await l('.nv-dialog input').fill('A');await submit();await l('.nv-error').waitFor();
  await l('.nv-dialog input').fill('細節');await submit();
  await manage('C','Delete');await click('取消');await btn('Open View · C').waitFor();
  await manage('C','Delete');await submit();
  await open('細節');await zoom();await manage('A','Update View');await submit();
  const changed=await save('changed');
  assert.equal(changed.views.length,2);
  assert.deepEqual(changed.views[1],{...start.views[1],name:'細節'});
  assert.notDeepEqual(changed.views[0].camera,start.views[0].camera);
  assert.deepEqual({...changed.views[0],camera:start.views[0].camera},start.views[0]);
  await p.close();await init();await load(path.join(dir,'changed.json'));
  assert.deepEqual(await save('changed-reopened'),changed);
  console.log('PASS update, rename, delete on three IDs after reopening');
  await l('.nv-trigger').click();
  await open('細節');await delay(300);
  const node=l('svg.diagram-canvas [data-node-id=sample]').first();
  const box=await node.boundingBox();console.log('sample',box);
  const cx=box.x+box.width/2,cy=box.y+box.height/2;
  await p.mouse.move(cx,cy);await p.mouse.down();await p.mouse.move(cx+35,cy,{steps:8});await p.mouse.up();await delay(180);
  await open('A');await btn('開啟可編輯副本').waitFor();await click('取消');
  const moved=await save('moved');
  assert.notEqual(x(moved),x(changed));assert.deepEqual(moved.views,changed.views);
  await open('A');await click('開啟可編輯副本');await delay(230);
  const parked=await save('parked');assert.equal(parked.parked.length,1);assert.equal(x(parked),x(changed));
  await p.close();await init();await load(path.join(dir,'parked.json'));await l('.nv-trigger').click();
  await l('.nv-return').first().click();await click('返回暫存工作');await delay(230);
  const restored=await save('restored');assert.equal(x(restored),x(moved));assert.deepEqual(restored.views,changed.views);
  await manage('細節','Update View');await submit();await delay(100);
  await shot('panel');
  for (const [title,sel,name,kind] of [['Sequence Diagram','.sequence-canvas-host svg','SD','sequence'],['Activity Diagram','.activity-workspace #canvas','AD','activity']]) {
   await tab(title);await delay(400);
   await create(name);await zoom(sel);await create(name+' 2');
   await open(name);await delay(200);
   assert.equal(await l('.nv-dialog').count(),0);
   const j=await save(name);
   assert.deepEqual(j.diagrams[kind].camera,j.views.find(v=>v.name===name).camera);
   assert.notEqual(j.views.at(-1).camera.scale,j.views.at(-2).camera.scale);
  }
  const final=await save('project');
  await p.close();await init();await load(path.join(dir,'project.json'));
  const again=await save('reopened');assert.deepEqual(again,final);
  await l('.nv-trigger').click();await open('AD 2');await delay(200);assert.equal(await l('.nv-dialog').count(),0);
  await open('AD');await delay(150);
  const browse=l('.activity-workspace .node-hit[data-id=browse]').first();
  const pos=await browse.boundingBox();
  const midX=pos.x+pos.width/2,midY=pos.y+pos.height/2;
  await p.mouse.move(midX,midY);await p.mouse.down();await p.mouse.move(midX+20,midY,{steps:8});await p.mouse.up();await delay(200);
  const undo=l('.activity-workspace [data-action=undo]');
  assert(await undo.isEnabled());
  const movedPos=await browse.boundingBox();assert.notEqual(movedPos.x,pos.x);
  await open('AD');await click('開啟可編輯副本');await delay(150);
  assert(!await undo.isEnabled());
  await l('.nv-return').first().click();await click('返回暫存工作');await delay(150);
  assert(await undo.isEnabled());
  assert.equal((await browse.boundingBox()).x,movedPos.x);
  await undo.click();await delay(200);
  assert.equal((await browse.boundingBox()).x,pos.x);console.log('AD undo after resume: OK');
  await tab('Sequence Diagram');await delay(200);await open('SD 2');await delay(200);assert.equal(await l('.nv-dialog').count(),0);
  await tab('State Machine Diagram');await delay(300);await open('細節');await delay(150);assert.equal(await l('.nv-dialog').count(),0);
  await zoom();await tab('Sequence Diagram');await delay(200);
  const background=await save('background');
  assert.notEqual(background.diagrams[smd].camera.scale,again.diagrams[smd].camera.scale);
  assert.deepEqual(background.views,again.views);
  const broken=structuredClone(background);broken.views[0].revisionId='not-present';
  await l('.header-actions input[type=file]').setInputFiles({name:'broken.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(broken))});
  await l('.global-banner.is-error').waitFor();await click('關閉通知');
  assert.deepEqual(await save('after-error'),background);
  console.log('Hidden tab camera and failed load: OK');
  await load(path.join(dir,'legacy.json'));assert.equal((await save('legacy-again')).version,1);
  const example=path.resolve(process.env.SAMPLE_PATH||'examples/named-views/final/Final.project.json');
  await load(example);
  const roundtrip=await save('roundtrip');
  assert.deepEqual(roundtrip,JSON.parse(fs.readFileSync(example,'utf8')));
  assert.deepEqual(errors,[]);console.log('PASS');
 } catch(e) {console.error(e);process.exitCode=1;if(p&&!p.isClosed()){console.log(await l('.nv-panel,.nv-dialog,.global-banner').allTextContents());await shot('failure')}}
 finally {await b?.close();await server.close()}
})();
