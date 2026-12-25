// Run from the project root with Playwright and Chrome. Set CHROME_PATH or CHECK_DIR if needed.
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const {pathToFileURL} = require('node:url');
const {chromium} = require(process.env.PLAYWRIGHT_PATH || require.resolve('playwright', {
 paths: [process.cwd(),path.dirname(process.execPath)]
}));
const dir = path.resolve(process.env.CHECK_DIR || fs.mkdtempSync(path.join(require('node:os').tmpdir(),'sd-views-')));
console.log('Browser evidence',dir);
fs.mkdirSync(dir,{recursive:true});
(async () => {
 const vite = await import(pathToFileURL(path.resolve('node_modules/vite/dist/node/index.js')).href);
 const server = await vite.createServer({server:{host:'127.0.0.1',port:5186},logLevel:'error'});
 let b,p;
 const errors=[];
 const btn = name => p.getByRole('button',{name,exact:true});
 const click = name => btn(name).click();
 const l = selector => p.locator(selector);
 const submit = () => l('.nv-dialog button[type=submit]').click();
 const shot = name => p.screenshot({path:path.join(dir,name+'.png')});
 const delay = ms => p.waitForTimeout(ms);
 async function init() {
  p=await b.newPage({viewport:{width:1700,height:1060},acceptDownloads:true});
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
 const kind='sequence';
 const svg=()=>l('.sequence-workspace svg.dsd-svg-canvas');
 const root=[['diagram','checkout']];
 const first=[...root,['ref','payment-ref']],second=[...root,['ref','payment-ref-2']];
 const sub=[...second,['ref','authorize-ref']],loop=[...sub,['fragment','auth-loop']];
 const names=['01 • Overview','02 • Payment (second)','03 • Authorization'];
 const depth=()=>l('[aria-label="循序圖展開深度"]');
 const choose=path=>l('[aria-label="定位引用"]').selectOption(JSON.stringify(path));
 const sidebar=()=>l('.sequence-workspace .sd-context');
 const frame=path=>svg().locator("[data-frame-key='"+JSON.stringify(path)+"']");
 const mode=path=>frame(path).evaluate(el=>el.parentElement.getAttribute('data-display-mode'));
 const full=j=>j.revisions.find(r=>r.revisionId===j.diagrams.sequence.revisionId);
 const capture=()=>svg().evaluate(s=>{
  const c=s.getBoundingClientRect(),g=s.querySelector('.dsd-viewport');
  const geom=el=>{const r=el.getBoundingClientRect();return [r.x-c.x,r.y-c.y,r.width,r.height]};
  return {size:[c.width,c.height],transform:g.getAttribute('transform'),
   frames:[...g.querySelectorAll('[data-frame-key]')].map(el=>[el.dataset.frameKey,el.parentElement.getAttribute('data-display-mode'),geom(el)]),
   selected:g.querySelector('[data-hierarchy-selected=true]')?.dataset.frameKey||null,
   lifelines:[...g.querySelectorAll('.dsd-lifeline-header')].map(geom),
   bindings:[...g.querySelectorAll('[data-parent-lifeline]')].map(el=>el.getAttribute('data-parent-lifeline'))}
 });
 async function panel(value) {
  if(Boolean(await l('.nv-panel').count())!==value)await l('.nv-trigger').click();
 }
 async function add(i) {
  await panel(true);await create(names[i]);await panel(false);await delay(200);
 }
 async function open(i,copy=false) {
  await panel(true);await click('Open View · '+names[i]);
  if(copy)await click('開啟可編輯副本');
  assert.equal(await l('.nv-dialog').count(),0);
  await panel(false);await delay(360);
 }
 async function context(path) {
  assert.equal((await capture()).selected,JSON.stringify(path));
  const items=sidebar().locator('article');
  assert.deepEqual(await items.evaluateAll(nodes=>nodes.map(n=>n.dataset.occurrence)),path.slice(1).map(q=>q[1]));
  return await sidebar().innerText();
 }
 async function menu(path,cmd) {
  const box=await frame(path).boundingBox(),area=await svg().boundingBox();
  let x=box.x+box.width*.47,y=box.y+1;
  if(y<area.y){ x=box.x+1; y=box.y+box.height*.46; }
  assert(y>=area.y&&y<=area.y+area.height&&x>=area.x&&x<=area.x+area.width,'Frame outside canvas: '+path);
  await p.mouse.click(x,y,{button:'right'});
  if(cmd)await click(cmd);
  await delay(170);
 }
 async function drag(x,y,dx,dy) {
  await p.mouse.move(x,y);await p.mouse.down();await p.mouse.move(x+dx,y+dy,{steps:7});await p.mouse.up();await delay(160);
 }
 async function zoom(factor) {
  const box=await svg().boundingBox();
  await p.mouse.move(box.x+box.width*.5,box.y+box.height*.5);
  await p.mouse.wheel(0,-Math.log(factor)/.002);await delay(300);
 }
 async function restart(file){
  await p.close();await init();await load(path.join(dir,file+'.json'));
 }
 async function verify(expected,path) {
  const actual=await capture();
  assert.deepEqual(actual,expected);
  if(path){
   const text=await context(path);
   assert.match(text,/Processor → Order/);assert.match(text,/Gateway → Ledger/);
   assert.match(text,/Referenced from: Checkout/);
   assert.equal(await mode(first),'collapsed');
   assert.equal(await mode(second),'expanded');
   assert.equal(await depth().inputValue(),'3');
   if(path.length===3)assert.match(text,/Authorizer → Gateway/);
  } else {
   assert.equal(await sidebar().count(),0);
   assert.equal(await depth().inputValue(),'2');
  }
  console.log('PASS',actual.selected||'overview',actual.transform,actual.frames.length,'frames',actual.lifelines.length,'lifelines');
  return actual;
 }
 try {
  await server.listen();
  b=await chromium.launch({executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
  console.log('Chrome',b.version());
  await init();
  const legacy=await save('legacy');
  legacy.diagrams.sequence=JSON.parse(fs.readFileSync('examples/named-views/checkout.sd.json','utf8'));
  legacy.activeDiagram=kind;
  fs.writeFileSync(path.join(dir,'input.json'),JSON.stringify(legacy));
  await load(path.join(dir,'input.json'));
  await depth().selectOption('2');await click('Fit to View');await delay(230);
  const overview=await capture();
  assert.deepEqual(overview.bindings,['Payment','Bank','Order','Ledger']);
  await add(0);await shot('01');
  await choose(first);await delay(170);
  assert.match(await context(first),/Processor → Payment/);
  assert.match(await context(first),/Gateway → Bank/);
  await click('↑ 上層');assert.deepEqual(await capture(),overview);
  const header=await svg().locator('[data-id=Ledger] .dsd-lifeline-header').first().boundingBox();
  await drag(header.x+header.width/2,header.y+header.height/2,48,0);
  await depth().selectOption('3');
  await menu(first,'Collapse');await menu(second,'Locate in Hierarchy');
  await click('右移 Gateway');await click('右移 Gateway');
  await zoom(1.85);
  const viewBox=await svg().boundingBox();
  await drag(viewBox.x+viewBox.width-12,viewBox.y+viewBox.height-20,-22,10);
  const detail=await capture();
  await verify(detail,second);await add(1);await shot('02');
  const project=await save('Checkout');
  assert.deepEqual(project.views.map(v=>v.name),names.slice(0,2));
  const a=project.revisions.find(r=>r.revisionId===project.views[0].revisionId),d=full(project);
  assert.notEqual(a.drawing.lifelines[3].x,d.drawing.lifelines[3].x);
  assert.equal(a.localLayouts.payment.lifelines[1].x+40,d.localLayouts.payment.lifelines[1].x);
  assert.deepEqual(a.drawing.interactionDefinitions,d.drawing.interactionDefinitions);
  assert.deepEqual(project.views[1].display.focusPath,second);
  await menu(sub,'Locate in Hierarchy');
  await zoom(1.94);
  const nested=await capture();
  await verify(nested,sub);
  await add(2);await shot('03');
  const withNested=await save('Checkout-nested');
  assert.deepEqual(withNested.views.slice(0,2),project.views);
  assert.equal(withNested.views[1].revisionId,withNested.views[2].revisionId);
  await click('↑ 上層');await verify(detail,second);
  await menu(second,'Collapse');
  await depth().selectOption('1');
  await zoom(.65);
  await open(1);await verify(detail,second);
  await restart('Checkout');
  const afterDetail=await verify(detail,second);
  const roundtrip=await save('reopened');
  assert.deepEqual(roundtrip.views,project.views);
  assert.deepEqual(roundtrip.revisions,project.revisions);
  await open(0,true);const afterOverview=await verify(overview);
  await open(1,true);await verify(detail,second);
  await restart('Checkout-nested');
  const afterNested=await verify(nested,sub);
  await svg().focus();await p.keyboard.press('Backspace');await verify(detail,second);
  await open(2);await verify(nested,sub);
  await click('↑ 上層');await verify(detail,second);
  await menu(sub,'Collapse');await menu(second,'Collapse');await menu(second,'Expand');
  assert.equal(await mode(sub),'collapsed');console.log('PASS hidden parent exceptions');
  await open(1);await verify(detail,second);
  await menu(loop,'Locate in Hierarchy');assert.match(await context(loop),/auth-loop/);
  await click('↑ 上層');assert.match(await context(sub),/authorize-ref/);
  await open(1);await verify(detail,second);
  await menu(second);
  const [child]=await Promise.all([p.context().waitForEvent('page'),click('Open in New Window')]);
  await child.locator('[data-occurrence="payment-ref-2"]').waitFor({timeout:8000});
  assert.match(await child.locator('.sd-context').innerText(),/Gateway → Ledger/);
  const parent=p;p=child;await delay(650);
  await add(1);
  const childFile=await save('Child');assert.deepEqual(childFile.views[0].display.focusPath,second);
  await child.close();p=parent;
  await restart('Child');
  assert.match(await sidebar().innerText(),/Processor → Order/);
  assert.match(await sidebar().innerText(),/Gateway → Ledger/);
  console.log('PASS child window roundtrip');
  await click('↑ 上層');await delay(250);
  assert.match(await context(second),/Gateway → Ledger/);
  console.log('PASS detached child returns to origin');
  const bad=structuredClone(withNested);bad.views[2].display.focusPath[2][1]='missing';
  const before=await capture();
  await l('.header-actions input[type=file]').setInputFiles({name:'bad.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(bad))});
  await l('.global-banner.is-error').waitFor();assert.deepEqual(await capture(),before);
  console.log('PASS invalid nested path rejected atomically');
  assert.deepEqual(errors,[]);
  fs.writeFileSync(path.join(dir,'measurements.json'),JSON.stringify({overview,detail,nested,afterOverview,afterDetail,afterNested},null,2));
  console.log('PASS');
 }catch(e){console.error(e);process.exitCode=1;if(p&&!p.isClosed()){console.log(await l('.nv-panel,.nv-dialog,.global-banner,.sequence-workspace .status-bar,.sd-context').allTextContents());await shot('failure')}}
 finally{await b?.close();await server.close()}
})();
