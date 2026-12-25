// Run from the project root with Playwright and Chrome. Set CHROME_PATH or CHECK_DIR if needed.
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const {pathToFileURL} = require('node:url');
const {chromium} = require(process.env.PLAYWRIGHT_PATH || require.resolve('playwright', {
 paths: [process.cwd(),path.dirname(process.execPath)]
}));
const dir = path.resolve(process.env.CHECK_DIR || fs.mkdtempSync(path.join(require('node:os').tmpdir(),'portable-views-')));
console.log('Browser evidence',dir);
fs.mkdirSync(dir,{recursive:true});
(async () => {
 const vite = await import(pathToFileURL(path.resolve('node_modules/vite/dist/node/index.js')).href);
 const server = await vite.createServer({server:{host:'127.0.0.1',port:5188},logLevel:'error'});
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
 async function panel(show) {
  if (Boolean(await l('.nv-panel').count())!==show) await l('.nv-trigger').click();
 }
 const source=path.resolve('examples/named-views/Presentation.project.json');
 const project=JSON.parse(fs.readFileSync(source,'utf8'));
 const view=id=>project.views.find(v=>v.id===id);
 const file=(value,name='picked.view.json')=>({name,mimeType:'application/json',buffer:Buffer.from(typeof value==='string'?value:JSON.stringify(value))});
 const smart=payload=>l('input[aria-label="Open File (Smart)"]').setInputFiles(payload);
 const modal=()=>l('dialog.nv-dialog');
 const closeNotice=async()=>{if(await btn('關閉通知').count())await click('關閉通知')};
 const tab=async name=>{await p.getByRole('tab',{name:new RegExp('^'+name)}).click();await delay(260)};
 const fresh=async()=>{if(p)await p.close();await init();assert.equal(await p.evaluate(()=>localStorage.getItem('smd:reference-registry:d-machine')),null)};
 const importFile=async val=>{await closeNotice();await smart(file(val));await modal().waitFor();};
 async function confirm(name){
  await click(name);await modal().waitFor({state:'hidden'});await delay(350);
  assert.equal(await l('.global-banner.is-error').count(),0);await closeNotice();
 }
 async function exported(id,key){
  const v=view(id);
  await panel(true);await click('管理 '+v.name);await click('Export View');
  const [download]=await Promise.all([p.waitForEvent('download'),click('下載視圖檔')]);
  const dest=path.join(dir,key+'.view.json');
  await download.saveAs(dest);await panel(false);
  const data=JSON.parse(fs.readFileSync(dest,'utf8'));
  assert.deepEqual(data,{format:'uml-named-view',version:1,view:v});
  console.log(key,fs.statSync(dest).size,'bytes');
  return data;
 }
 async function fail(payload,reason){
  await closeNotice();await smart(payload);await l('.global-banner.is-error').waitFor();
  const msg=await l('.global-banner.is-error').innerText();assert.match(msg,reason);console.log('Rejected',msg);
  await closeNotice();
 }
 const rev=(doc,kind)=>doc.revisions.find(r=>r.revisionId===doc.diagrams[kind].revisionId);
 async function standalone(key,title,fields) {
  const download=async suffix=>{
   const [dl]=await Promise.all([p.waitForEvent('download'),l('button[data-save-json]:visible').click()]);
   const dest=path.join(dir,key+suffix+'.json');await dl.saveAs(dest);
   return JSON.parse(fs.readFileSync(dest,'utf8'));
  };
  await fresh();await load(source);await tab(title);
  const raw=await download('-standalone');
  assert(!raw.views && !raw.revisions);
  await fresh();await load(path.join(dir,key+'-standalone.json'));
  const reopened=await download('-reexport');
  assert.equal(reopened.format,raw.format);
  for(const field of fields)assert.deepEqual(reopened[field],raw[field],key+' / '+field);
  console.log('PASS standalone',key,fields.join(', '));
 }
 const locate=payload=>l('input[aria-label="尋找專案…"]').setInputFiles(payload);
 const history=async id=>{
  const v=view(id);await importFile({format:'uml-named-view',version:1,view:v});
  await confirm('開啟視圖');
  const j=await save(id);
  assert.equal(j.diagrams[v.kind].revisionId,v.revisionId);
  assert.deepEqual(rev(j,v.kind),project.revisions.find(r=>r.revisionId===v.revisionId));
  assert.deepEqual(j.views,project.views);
  return j;
 };
 try{
  await server.listen();
  b=await chromium.launch({executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
  await fresh();await load(source);
  const original=await save('original-project');
  assert.deepEqual(original,project);
  const ad=await exported('a-layout','AD');
  await tab('Sequence Diagram');const sd=await exported('q-second','SD');
  await tab('State Machine Diagram');const smd=await exported('s-focus','SMD');
  await fresh();await importFile(ad);await shot('locate');
  await locate(file({...project,projectId:'unrelated'},'wrong.project.json'));
  await modal().locator('[role=alert]').waitFor();
  await locate(source);await confirm('開啟專案與視圖');
  assert.equal(await l('#activity-root').textContent(),'聚焦 · Processing');
  assert.equal(await l('.activity-workspace .hierarchy-collapsed-label').count(),1);
  assert.equal(await l('.activity-workspace .node-hit').count(),2);
  const first=await save('located');
  assert.equal(first.diagrams.activity.revisionId,'a2');assert.equal(first.parked[0].work.revisionId,'a3');
  await importFile(sd);await confirm('開啟視圖');
  const second=await save('payment');
  assert.deepEqual(second.diagrams.sequence.display.focusPath,sd.view.display.focusPath);
  assert.deepEqual(rev(second,'sequence').drawing.interactionDefinitions,rev(project,'sequence').drawing.interactionDefinitions);
  await importFile(smd);await confirm('開啟視圖');
  const third=await save('monitor');
  assert.deepEqual(third.diagrams['state-machine'].display,smd.view.display);
  await history('eq-view');const edits=await history('eq-edited');await history('s-overview');
  for(const k of ['interaction-overview','block-definition','internal-block']) assert.deepEqual(edits.diagrams[k],project.diagrams[k]);
  assert.deepEqual(edits.sharedLibraries,project.sharedLibraries);
  console.log('PASS clean profile, embedded definitions, current/stale/absent equations and other diagrams');
  await fresh();await load(path.join(dir,'eq-edited.json'));await history('eq-view');await history('eq-edited');
  await fresh();await load(source);
  await panel(true);await create('未存的畫面');await panel(false);
  const node=l('.activity-workspace .node-hit[data-id=A3]');
  const box=await node.boundingBox();
  await p.mouse.move(box.x+box.width/2,box.y+box.height/2);await p.mouse.down();
  await p.mouse.move(box.x+box.width/2+25,box.y+box.height/2,{steps:7});await p.mouse.up();await delay(220);
  const moved=await node.boundingBox();assert.notEqual(moved.x,box.x);
  await fail(file('{'),/JSON/);
  await fail(file({...ad,version:88}),/版本/);
  await fail(file({...ad,view:{...ad.view,camera:{...ad.view.camera,scale:0}}}),/倍率/);
  await fail(file({...ad,view:{...ad.view,revisionId:'a3'}}),/區域/);
  await fail(file({...sd,view:{...sd.view,display:{...sd.view.display,focusPath:[['diagram','nonsense']]}}}),/引用/);
  const bad=structuredClone(project);bad.revisions.find(r=>r.revisionId==='a1').drawing.edges[0].from='absent';
  await fail(file(bad,'damaged.project.json'),/歷史版本|連線/);
  for(const patch of [{projectId:'wrong-project'},{revisionId:'lost-version'}]){
   await importFile({...ad,view:{...ad.view,...patch}});
   assert((await modal().innerText()).includes(Object.values(patch)[0]));await click('取消');
  }
  assert.deepEqual(await node.boundingBox(),moved);assert(await l('.activity-workspace [data-action=undo]').isEnabled());
  assert.equal(await l('.nv-trigger i').count(),1);
  const safe=await save('preserved');assert.equal(safe.views.at(-1).name,'未存的畫面');
  console.log('PASS rejected files left unsaved drag, undo history and view intact');
  const clean=structuredClone(project);clean.views=clean.views.filter(v=>v.id!==ad.view.id);
  await fresh();await load(file(clean,'base.project.json'));
  await panel(true);const picker=p.waitForEvent('filechooser');await click('Import View…');
  await (await picker).setFiles(file(ad));await confirm('匯入並開啟');
  const added=await save('added');assert.deepEqual(added.views.at(-1),ad.view);
  await importFile(ad);await confirm('開啟視圖');assert.deepEqual((await save('same')).views,added.views);
  const conflict={...ad,view:{...ad.view,name:'另一個名稱'}};
  await importFile(conflict);await shot('conflict');await confirm('另存並開啟');
  const copy=await save('copy');assert.notEqual(copy.views.at(-1).id,ad.view.id);
  await importFile(conflict);await confirm('取代並開啟');
  const replaced=await save('replaced');
  assert.equal(replaced.views.find(v=>v.id===ad.view.id).name,'另一個名稱');
  assert.deepEqual(replaced.views.filter(v=>v.id!==ad.view.id),copy.views.filter(v=>v.id!==ad.view.id));
  await fresh();const partial=structuredClone(project);
  partial.views=partial.views.filter(v=>v.revisionId!=='a2');partial.revisions=partial.revisions.filter(r=>r.revisionId!=='a2');
  await load(file(partial,'partial.project.json'));await importFile(ad);await locate(source);await confirm('匯入並開啟');
  const recovered=await save('recovered');assert.equal(recovered.views.length,partial.views.length+1);
  assert.deepEqual(rev(recovered,'activity'),project.revisions.find(r=>r.revisionId==='a2'));
  await standalone('SMD','State Machine Diagram',['nodes','edges','regions','metadata']);
  await standalone('SD','Sequence Diagram',['lifelines','messages','fragments','references','interactionDefinitions','navigation']);
  await standalone('AD','Activity Diagram',['lanes','nodes','edges','hierarchies','regions','notes']);
  assert.deepEqual(errors,[]);
  console.log('PASS conflicts, locate only missing revision and full three-editor presentation in Chrome',b.version());
 }catch(e){console.error(e);process.exitCode=1;if(p&&!p.isClosed()){console.log(await l('.nv-panel,.nv-dialog,.global-banner,#toast').allTextContents());await shot('failure')}}
 finally{await b?.close();await server.close()}
})();
