// Run from the project root with Playwright and Chrome. Set CHROME_PATH or CHECK_DIR if needed.
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const {pathToFileURL} = require('node:url');
const {chromium} = require(process.env.PLAYWRIGHT_PATH || require.resolve('playwright', {
 paths: [process.cwd(),path.dirname(process.execPath)]
}));
const dir = path.resolve(process.env.CHECK_DIR || fs.mkdtempSync(path.join(require('node:os').tmpdir(),'ad-views-')));
console.log('Browser evidence',dir);
fs.mkdirSync(dir,{recursive:true});
(async () => {
 const vite = await import(pathToFileURL(path.resolve('node_modules/vite/dist/node/index.js')).href);
 const server = await vite.createServer({server:{host:'127.0.0.1',port:5187},logLevel:'error'});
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
 async function panel(show) {
  if (Boolean(await l('.nv-panel').count())!==show) await l('.nv-trigger').click();
 }
 async function add(i) {
  await panel(true);await create(names[i]);await panel(false);await delay(120);
 }
 async function open(i,copy=false) {
  await panel(true);await click('Open View · '+names[i]);
  if(copy) await click('開啟可編輯副本');
  assert.equal(await l('.nv-dialog').count(),0);
  await panel(false);await delay(200);
 }
 const names=['01 • 泳道總覽','02 • 付款細節'];
 const ad=s=>l('.activity-workspace '+s).first();
 const canvas=()=>ad('#canvas');
 const tab=()=>p.getByRole('tab',{name:/^Activity Diagram/}).click();
 async function drag(x,y,dx,dy,button='left'){
  await p.mouse.move(x,y);await p.mouse.down({button});await p.mouse.move(x+dx,y+dy,{steps:9});await p.mouse.up({button});await delay(160);
 }
 async function move(s,dx,dy){
  const a=await ad(s).boundingBox();assert(a,s);await drag(a.x+a.width/2,a.y+a.height/2,dx,dy);
 }
 async function border(id,cmd){
  const xy=await ad('.hierarchy-hit[data-id="'+id+'"]').evaluate(el=>{
   const r=el.getBoundingClientRect(),c=el.ownerSVGElement.getBoundingClientRect();
   for(const t of [.31,.62,.48,.82,.18,.07,.93])for(const [x,y] of [[r.left+t*r.width,r.top],[r.left,r.top+t*r.height],[r.right,r.top+t*r.height],[r.left+t*r.width,r.bottom]]){
    if(x<c.left+1||x>c.right-1||y<c.top+1||y>c.bottom-1)continue;
    if(document.elementFromPoint(x,y)===el)return [x,y];
   }
  });
  assert(xy,'no hit on '+id);
  await p.mouse.click(...xy,{button:'right'});
  await p.getByRole('menuitem',{name:cmd,exact:true}).click();await delay(150);
 }
 const measure=()=>canvas().evaluate(svg=>{
  const box=svg.getBoundingClientRect();
  const ids=s=>Array.from(svg.querySelectorAll(s),n=>n.dataset.id);
  const rect=n=>{const r=n.getBoundingClientRect();return [r.left-box.left,r.top-box.top,r.width,r.height]};
  return {size:[box.width,box.height],camera:svg.querySelector('#vp').getAttribute('transform'),
   lanes:Array.from(svg.querySelectorAll('.lane-body'),rect),nodes:ids('.node-hit'),edges:ids('.edge-hit'),
   frames:ids('.hierarchy-hit'),collapsed:Array.from(svg.querySelectorAll('.hierarchy-collapsed-label'),n=>n.textContent),
   route:svg.querySelector('.edge-hit[data-id=e1]')?.getAttribute('d')??null,
   A3:rect(svg.querySelector('.node-hit[data-id=A3]')),region:ids('.region-hit'),notes:ids('.note-hit'),
   root:document.querySelector('#activity-root').textContent,depth:document.querySelector('#activity-depth').value,
   parent:!document.querySelector('[data-action=hierarchy-back]').disabled};
 });
 async function restart(name,size){
  await p.close();await init();
  if(size)await p.setViewportSize(size);
  await load(path.join(dir,name+'.json'));
 }
 const drawing=(j,v)=>j.revisions.find(r=>r.revisionId===v.revisionId).drawing;
 try {
  await server.listen();
  b=await chromium.launch({executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
  await init();await tab();await load(path.resolve('examples/named-views/orders.ad.json'));
  const overview=await measure();console.log('Overview',overview);
  assert.equal(overview.nodes.length,7);assert.equal(overview.lanes.length,3);assert.equal(overview.parent,false);
  assert.equal(overview.region.length,1);assert.equal(overview.notes.length,1);
  await add(0);
  await border('processing','Focus Subactivity');
  await ad('#activity-depth').selectOption('1');
  await border('receipt','Collapse Subactivity');
  await move('.node-hit[data-id=A3]',0,28);
  const hit=await ad('.edge-hit[data-id=e1]').boundingBox();
  await p.mouse.click(hit.x+hit.width/2,hit.y+hit.height/2);await delay(120);
  await move('.seg-handle.v[data-id=e1]',54,0);
  const {x,y,width:w,height:h}=await canvas().boundingBox();
  await p.mouse.move(x+w*.45,y+h*.48);await p.mouse.wheel(0,-110);await delay(220);
  const z=await measure(),last=z.lanes[2];
  await drag(x+w*.5,y+h*.5,w+80-last[0]-last[2],48,'middle');
  const detail=await measure();console.log('Detail',detail);
  assert.deepEqual(detail.nodes,['A2','A3','A6','A7']);
  assert.deepEqual(detail.frames,['processing','receipt','notice']);assert.equal(detail.parent,true);
  assert.equal(detail.region.length,0);assert.equal(detail.notes.length,1);
  assert(detail.lanes[2][0]<w && detail.lanes[2][0]+detail.lanes[2][2]>w);
  await add(1);
  const project=await save('Orders');
  const [v1,v2]=project.views;
  assert.notEqual(v1.revisionId,v2.revisionId);
  assert.deepEqual(v2.display,{rootId:'processing',depth:1,expansion:{receipt:false}});
  const d1=drawing(project,v1),d2=drawing(project,v2);
  const route=d=>d.edges.find(e=>e.id==='e1');
  assert(!route(d1).manual);assert(route(d2).manual);assert(route(d2).waypoints.length>=2);
  assert.notEqual(d1.nodes[2].y,d2.nodes[2].y);
  for (const key of ['lanes','regions','notes']) assert.deepEqual(d1[key],d2[key]);
  await restart('Orders');
  const afterDetail=await measure();assert.deepEqual(afterDetail,detail);
  const again=await save('reopened');assert.deepEqual(again,project);
  await shot('02');
  await open(0,true);
  const afterOverview=await measure();assert.deepEqual(afterOverview,overview);
  await shot('01');
  const old=await save('old');
  assert.deepEqual(drawing(old,old.diagrams.activity),d1);
  await panel(true);await l('.nv-return').first().click();await click('返回暫存工作');await panel(false);await delay(220);
  assert.deepEqual(await measure(),detail);
  await click('Parent Subactivity');await delay(180);
  const parent=await measure();assert.equal(parent.root,'聚焦 · 訂單處理');
  assert.deepEqual(parent.nodes,['A1','A2','A3']);await shot('03');
  await border('notice','Expand Subactivity');
  await border('processing','Collapse Subactivity');
  await border('processing','Expand Subactivity');
  assert.deepEqual((await measure()).nodes,['A1','A2','A3','A6','A7']);
  await click('Parent Subactivity');assert(await btn('Parent Subactivity').isDisabled());
  await click('Show All Subactivities');assert.deepEqual((await measure()).nodes,overview.nodes);
  await open(1);assert.deepEqual(await measure(),detail);
  await p.getByRole('tab',{name:/^State Machine Diagram/}).click();await delay(180);
  await save('hidden');await restart('hidden',{width:1360,height:900});await tab();await delay(500);
  const narrow=await measure(),small=await save('narrow');
  for(const key of ['nodes','edges','frames','root','route','depth'])assert.deepEqual(narrow[key],detail[key]);
  const camera=small.diagrams.activity.camera;
  assert.equal(camera.scale,v2.camera.scale);
  assert.notEqual(camera.canvas.width,v2.camera.canvas.width);
  for(const axis of ['x','y'])assert(Math.abs(camera.center[axis]-v2.camera.center[axis])<1e-6);
  await p.setViewportSize({width:1700,height:1060});await delay(400);assert.deepEqual(await measure(),detail);
  await border('receipt','Remove Subactivity');
  const removed=await measure();
  assert(!removed.frames.includes('receipt'));
  assert.deepEqual(removed.nodes,['A2','A3','A4','A5','A6','A7']);
  const newer=await save('Orders-ungrouped');
  assert.deepEqual(newer.views,project.views);
  const d3=drawing(newer,newer.diagrams.activity);
  assert(!d3.hierarchies.some(h=>h.id==='receipt'));
  for(const key of ['nodes','edges','regions','notes','lanes'])assert.deepEqual(d2[key],d3[key]);
  await restart('Orders-ungrouped');assert.deepEqual(await measure(),removed);
  await open(1,true);assert.deepEqual(await measure(),detail);
  await panel(true);await l('.nv-return').first().click();await click('返回暫存工作');await panel(false);await delay(200);
  assert.deepEqual(await measure(),removed);
  console.log('PASS removed group retained only in its historical version');
  assert.deepEqual(errors,[]);
  fs.writeFileSync(path.join(dir,'measurements.json'),JSON.stringify({overview,afterOverview,detail,afterDetail,parent,narrow,camera,removed},null,2));
  console.log('PASS Chrome',b.version(),'full project, two views, routes, parent, hidden tab, resize');
 }catch(e){console.error(e);process.exitCode=1;if(p&&!p.isClosed()){console.log(await l('.nv-panel,.nv-dialog,.global-banner,#toast').allTextContents());await shot('failure')}}
 finally{await b?.close();await server.close()}
})();
