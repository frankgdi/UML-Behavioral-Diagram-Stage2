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
 const server = await vite.createServer({server:{host:'127.0.0.1',port:5185},logLevel:'error'});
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
 const smd='state-machine';
 const canvas=()=>l('.smd-frame svg.diagram-canvas');
 const element=sel=>canvas().locator(sel).first();
 const region=id=>element('[data-region-id="'+id+'"]');
 const node=id=>element('[data-node-id="'+id+'"]');
 const label=()=>element('[data-edge-label-id="last"]');
 const root=()=>l('[aria-label="聚焦區域"]');
 const depth=()=>l('[aria-label="展開深度"]');
 const names=['01 • Overview','02 • Recovery','03 • Last attempt','04 • Logging'];
 const near=(a,b,msg)=>assert(Math.abs(a-b)<=1,msg+' '+a+' vs '+b);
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
 async function drag(x,y,dx,dy) {
  await p.mouse.move(x,y);await p.mouse.down();await p.mouse.move(x+dx,y+dy,{steps:9});await p.mouse.up();await delay(170);
 }
 async function move(item,dx,dy) {
  const box=await item.boundingBox();assert(box);
  await drag(box.x+box.width/2,box.y+box.height/2,dx,dy);
 }
 async function camera() {
  return canvas().evaluate(svg=>{
   const box=svg.getBoundingClientRect(),g=svg.querySelector(':scope > g[transform]');
   const {a:scale,e:x,f:y}=g.getCTM();
   const el=selector=>{
    const n=svg.querySelector(selector);
    if(!n)return null;
    const b=n.getBoundingClientRect();
    return {x:b.x-box.x,y:b.y-box.y,w:b.width,h:b.height};
   };
   return {x,y,scale,w:box.width,h:box.height, label:el('[data-edge-label-id=last]'),
    send:el('[data-node-id=send]'), stop:el('[data-node-id=stop]'),
    line:svg.querySelector('[data-edge-id=last] .edge-hit')?.getAttribute('d'),
    regions:[...svg.querySelectorAll('[data-region-id]')].map(r=>r.dataset.regionId),
    nodes:[...svg.querySelectorAll('[data-node-id]')].map(r=>r.dataset.nodeId)};
  });
 }
 async function frame(x,y,scale) {
  const box=await canvas().boundingBox(),before=await camera();
  await p.mouse.move(box.x+box.width*.5,box.y+box.height*.5);
  await p.mouse.wheel(0,-Math.log(scale/before.scale)/.0015);await delay(220);
  const now=await camera();
  const dx=box.width/2-x*now.scale-now.x,dy=box.height/2-y*now.scale-now.y;
  const point=await canvas().evaluate(svg=>{
   const box=svg.getBoundingClientRect();
   for(const a of [.33,.4,.6,.45,.2,.8])for(const b of [.3,.5,.7,.6]){
    const x=box.x+a*box.width,y=box.y+b*box.height;
    const hit=document.elementFromPoint(x,y);
    if(hit===svg||hit?.matches('[data-region-id] rect'))return [x,y];
   }
  });
  assert(point);
  if(Math.hypot(dx,dy)>4)await drag(...point,dx,dy);
 }
 async function menu(item,command) {
  const box=await item.boundingBox();
  await p.mouse.click(box.x+box.width/2,box.y+3,{button:'right'});
  await p.getByRole('menuitem',{name:command,exact:true}).click();await delay(160);
 }
 const comparisons=[];
 async function verify(i,expected) {
  const v=await camera();
  const deltas=['send','stop','label'].map(key=>Math.hypot(v[key].x-expected[key].x,v[key].y-expected[key].y));
  assert(Math.max(...deltas)<=1);
  comparisons.push({name:names[i],observed:v,errorPx:{send:deltas[0],stop:deltas[1],label:deltas[2]}});
  for(const key of ['regions','nodes','line'])assert.deepEqual(v[key],expected[key]);
  for (const key of ['send','stop','label']) for (const axis of ['x','y','w','h']) near(v[key][axis],expected[key][axis],key+axis);
  for (const key of ['x','y','scale','w','h'])assert.equal(v[key],expected[key]);
  assert.equal(await root().inputValue(),i===0?'':'recovery');
  assert.equal(await depth().inputValue(),i===0?'':'2');
  assert.equal(await node('logging').count(),1);
  assert.equal(await node('append').count(),0);
  assert.equal(await region('controller').count(),i===0?1:0);
  assert.equal(await node('telemetry').count(),i===0?1:0);
  assert.equal(await region('attempt').count(),1);
  assert.equal(await region('retry').count(),1);
  assert.deepEqual(await camera(),v);
  console.log('PASS',names[i],v.w,v.h,'scale',v.scale,'pan',v.x,v.y,'label',v.label.x,v.label.y);
 }
 const restart=async file=>{await p.close();await init();await load(path.join(dir,file+'.json'))};
 try {
  await server.listen();
  b=await chromium.launch({executablePath:process.env.CHROME_PATH||'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
  console.log('Chrome',b.version());
  await init();
  const legacy=await save('legacy');
  const source=JSON.parse(fs.readFileSync('examples/named-views/recovery.smd.json','utf8'));
  legacy.diagrams[smd]=source;
  fs.writeFileSync(path.join(dir,'input.json'),JSON.stringify(legacy));
  await load(path.join(dir,'input.json'));
  await frame(850,400,.80);
  await move(label(),12,-10);
  const before=[await camera()];
  const main=await canvas().boundingBox();
  const right=await region('shutdown').boundingBox();
  assert(right.x < main.x+main.width && right.x+right.width > main.x+main.width);
  await add(0);
  await menu(region('recovery'),'Focus Region');
  await depth().selectOption('2');await delay(220);
  await frame(950,413,1.13);
  before.push(await camera());await add(1);
  await frame(949,304,1.77);
  before.push(await camera());await add(2);
  const last=before[2];
  assert(last.label.x>0&&last.label.x+last.label.w<last.w&&last.label.y>0&&last.label.y+last.label.h<last.h);
  assert(last.send.x>0&&last.stop.x+last.stop.w<last.w);
  assert(last.line);assert(!last.regions.includes('controller'));
  const project=await save('Recovery');
  assert.deepEqual(project.views.map(v=>v.name),names.slice(0,3));
  assert.equal(new Set(project.views.map(v=>v.revisionId)).size,1);
  const sm=project.revisions.find(r=>r.kind===smd).drawing;
  const edge=sm.edges.find(e=>e.id==='last');
  assert.notDeepEqual(edge.labelAnchor,source.edges.find(e=>e.id==='last').labelAnchor);
  assert.deepEqual(edge.waypoints,source.edges.find(e=>e.id==='last').waypoints);
  assert.deepEqual(sm.metadata.referenceDefinitions,source.metadata.referenceDefinitions);
  assert.equal(sm.nodes.length,source.nodes.length);
  assert.equal(sm.edges.length,source.edges.length);
  assert.equal(sm.regions.length,source.regions.length);
  console.log('Manual anchor',edge.labelAnchor,'route',edge.waypoints);
  await restart('Recovery');
  await verify(2,before[2]);
  for(const i of [2,0,1,2]) {
   await open(i);await delay(300);await verify(i,before[i]);
   await shot('0'+(i+1));
  }
  await panel(true);await shot('views');await panel(false);
  await p.getByRole('tab',{name:/Activity Diagram/}).click();await delay(300);
  await p.getByRole('tab',{name:/State Machine Diagram/}).click();await delay(600);
  await verify(2,last);await delay(350);await verify(2,last);
  console.log('PASS same canvas after tab switch and settle');
  await p.setViewportSize({width:1700,height:810});await delay(380);
  await open(2);let v=await camera();
  assert.equal(v.scale,last.scale);
  near((v.w/2-v.x)/v.scale,(last.w/2-last.x)/last.scale,'center x');
  near((v.h/2-v.y)/v.scale,(last.h/2-last.y)/last.scale,'center y');
  console.log('PASS keep center',v.w,v.h,v.scale);
  await shot('center');
  await click('原始取景');await delay(350);
  let exact=await camera();
  assert(exact.w<v.w-100);
  near(exact.w/exact.scale,last.w/last.scale,'extent width');
  near(exact.h/exact.scale,last.h/last.scale,'extent height');
  near(exact.x/exact.scale,last.x/last.scale,'extent x');
  near(exact.y/exact.scale,last.y/last.scale,'extent y');
  console.log('PASS original extent',exact.w,exact.h,exact.scale);
  await shot('extent');
  await p.setViewportSize({width:1250,height:1060});await delay(400);
  const narrow=await camera();
  near(narrow.w/narrow.scale,last.w/last.scale,'narrow width');
  near(narrow.h/narrow.scale,last.h/last.scale,'narrow height');
  assert(narrow.h<(await l('.smd-area').boundingBox()).height-100);
  console.log('PASS vertical margins',narrow.w,narrow.h,narrow.scale);
  await shot('narrow');
  await p.setViewportSize({width:1700,height:1060});await delay(250);await click('原始取景');
  await open(2);await verify(2,last);
  const box=await canvas().boundingBox();
  await drag(box.x+box.width*.46,box.y+box.height*.8,0,-465);
  assert((await node('logging').boundingBox()).y<box.y+box.height);
  await menu(node('logging'),'Expand Region');
  await move(node('append'),26,8);
  await add(3);
  await shot('04');
  const fourth=await save('Recovery-4');
  assert.deepEqual(fourth.views.slice(0,3),project.views);
  const revision=fourth.revisions.find(r=>r.revisionId===fourth.views[3].revisionId);
  assert.notEqual(revision.drawing.nodes.find(n=>n.id==='append').x,sm.nodes.find(n=>n.id==='append').x);
  assert.equal(fourth.views.length,4);
  await restart('Recovery-4');
  assert.equal(await node('append').count(),1);
  await open(2,true);await verify(2,before[2]);
  await open(0);await verify(0,before[0]);await open(1);await verify(1,before[1]);
  await click('↑ 上層');assert.equal(await root().inputValue(),'controller');
  await click('↑ 上層');assert.equal(await root().inputValue(),'');
  assert.equal(await region('shutdown').count(),1);
  console.log('PASS fourth view, original three, parent and top level');
  const background=structuredClone(project);
  background.activeDiagram='sequence';
  fs.writeFileSync(path.join(dir,'hidden.json'),JSON.stringify(background));
  await restart('hidden');
  await p.getByRole('tab',{name:/State Machine Diagram/}).click(); await delay(650);
  await verify(2,last);
  await open(1);
  await depth().selectOption('1');
  assert.equal(await node('attempt').count(),1);
  await depth().selectOption('2');
  assert.equal(await region('attempt').count(),1);
  assert.equal(await node('logging').count(),1);
  console.log('PASS hidden initial tab and depth exceptions');
  await open(0);
  const r=await region('recovery').boundingBox();
  await p.mouse.click(r.x+42,r.y+5);await p.keyboard.press('Delete');await delay(250);
  assert.equal(await region('recovery').count(),0);
  const removed=await save('without-recovery');
  assert.deepEqual(removed.views,project.views);
  assert(!removed.revisions.find(r=>r.revisionId===removed.diagrams[smd].revisionId).drawing.regions.some(r=>r.id==='recovery'));
  await restart('without-recovery');
  await open(2,true);await verify(2,last);
  console.log('PASS deleted Recovery retained in historical copy');
  console.log('Max landmark error (CSS px)',Math.max(...comparisons.flatMap(c=>Object.values(c.errorPx))));
  assert.deepEqual(errors,[]);
  fs.writeFileSync(path.join(dir,'measurements.json'),JSON.stringify({before,comparisons,keepCenter:v,originalExtent:exact,narrow},null,2));
  console.log('PASS');
 }catch(e){console.error(e);process.exitCode=1;if(p&&!p.isClosed()){console.log(await l('.nv-panel,.nv-dialog,.global-banner,.status-bar').allTextContents());await shot('failure')}}
 finally{await b?.close();await server.close()}
})();
