// End-to-end controls, JSON and fresh source projection. Run after npm run build.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';
import { preview } from 'vite';

const server = await preview({preview:{host:'127.0.0.1',port:0}});
const browser = await chromium.launch({executablePath:process.env.CHROME_PATH});
try {
  const page = await browser.newPage({viewport:{width:1580,height:1020}});
  page.setDefaultTimeout(15000);
  const errors=[];
  page.on('pageerror',e=>{ errors.push(e.message); console.error(e.message); });
  page.on('dialog',d=>d.accept());
  await page.goto('http://127.0.0.1:'+server.httpServer.address().port);
  await page.getByRole('tab',{name:/^Activity Diagram/}).click();
  const ws=page.locator('.activity-workspace');
  const el=s=>ws.locator(s);
  const click=s=>el(s).click();
  const sample=label=>el('#sample-select').selectOption({label});
  const pick=(type,id)=>el('[data-pick]').selectOption(type+':'+id);
  async function input(selector,value) {
    const control=el(selector);
    if (await control.evaluate(x=>x.tagName==='SELECT')) await control.selectOption(String(value));
    else {
      await control.fill(typeof value==='object'?JSON.stringify(value):String(value));
      await control.blur();
    }
  }
  const field=(name,value)=>input('[data-field="'+name+'"]',value);
  async function properties(values,pin) {
    if(!await el('.ad-bindings').evaluate(d=>d.open)) await click('.ad-bindings summary');
    for(const [k,v] of Object.entries(values)) {
      await input('[data-model="'+k+'"]'+(pin==null?':not([data-pin-index])':'[data-pin-index="'+pin+'"]'),v);
    }
  }
  async function download(selector) {
    const [d]=await Promise.all([page.waitForEvent('download'),click(selector)]);
    return readFile(await d.path());
  }
  const save=async()=>JSON.parse(await download('[data-save-json]'));
  async function generate(pa,context={}) {
    await click('[data-action="process-algebra"]');
    if (pa) {
      await el('#pa-example').selectOption('');
      await el('#pa-source').fill(pa);
      await el('#pa-context').fill(JSON.stringify(context));
    } else await el('#pa-example').selectOption('current');
    await click('#pa-load');
    if(await el('#pa-dialog').isVisible()) throw Error(await el('#pa-error').innerText());
  }
  let serial=0;
  async function cycle(title,verify) {
    const before=await save();
    assert.ok(!before.meta.sourceStale,title);
    const name='matrix-'+(++serial)+'.json';
    await sample('T1 Basic sequential flow');
    await page.getByLabel('Open File (Smart)').setInputFiles({name,mimeType:'application/json',buffer:Buffer.from(JSON.stringify(before))});
    await page.locator('.global-banner').filter({hasText:name}).waitFor();
    const reopened=await save();
    assert.deepEqual(reopened.meta.source,before.meta.source);
    await generate();
    await page.locator("dialog[open]").waitFor({state:"hidden"});
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    const fresh=await save();
    assert.deepEqual(fresh.meta.source,before.meta.source);
    for(const doc of [before,reopened,fresh]) {
      for(const k of ['nodes','edges','regions','lanes','notes']) {
        const ids=doc[k].map(x=>x.id);
        assert.equal(ids.length,new Set(ids).size);
        assert.deepEqual(ids.sort(),before[k].map(x=>x.id).sort());
      }
      verify(doc);
    }
    const svg=String(await download('[data-action="export-svg"]'));
    for(const n of fresh.nodes) assert.ok(svg.includes('data-id="'+n.id+'"'),title+' node '+n.id);
    for(const e of fresh.edges) assert.ok(svg.includes('data-edge="'+e.id+'"'),title+' edge '+e.id);
    assert.doesNotMatch(svg,/NaN|undefined/);
    console.log('PASS',title);
    return svg;
  }

  await sample('Loop with bounds and guard');
  const loop=(await save()).nodes.find(n=>n.loop);
  await pick('node',loop.id);
  for(const [k,v] of Object.entries({guard:'tryAgain',min:2,max:7})) await input('[data-loop="'+k+'"]',v);
  await click('[data-cmd="apply-loop"]');
  const loopSvg=await cycle('23 loop unit',d=>{
    const edge=d.edges.find(e=>e.id===loop.loop.test);
    assert.equal(edge.label,'[tryAgain]');
    assert.equal(edge.constraint,'{min = 2, max = 7}');
    assert.ok(d.edges.some(e=>e.from===loop.id && e.label==='[else]'));
    assert.ok(d.edges.some(e=>loop.loop.members.includes(e.from)&&e.to===loop.loop.merge));
  });
  assert.match(loopSvg,/tryAgain/);
  assert.match(loopSvg,/max = 7/);

  await generate('i1 >> i2 >> (i3 alt[yes,no] i4)');
  const choices=await save();
  const decision=choices.nodes.find(n=>n.type==='decision');
  await pick('node',decision.id);
  await properties({decisionInput:'validOrder'});
  await pick('node','n1');
  await click('[data-cmd="connect-from"]');
  await click('.node-hit[data-id="'+decision.id+'"]');
  const newEdge=(await save()).edges.find(e=>e.from==='n1'&&e.to===decision.id);
  await pick('edge',newEdge.id);
  await properties({decisionInputFlow:true});
  await input('[data-endpoint="from"]','n2');
  await field('name','inputValue');
  await field('constraint','{positive}');
  const option=choices.edges.find(e=>e.label==='[yes]');
  await pick('edge',option.id);
  await properties({probability:'0.7',weight:'3'});
  const choiceSvg=await cycle('16 17 32 34–36 63 64 68 reconnect and decision',d=>{
    const e=d.edges.find(e=>e.id===newEdge.id);
    assert.equal(e.from,'n2'); assert.equal(e.to,decision.id);
    assert.equal(e.decisionInputFlow,true);
    assert.equal(e.name,'inputValue'); assert.equal(e.constraint,'{positive}');
    assert.equal(d.nodes.find(n=>n.id===decision.id).decisionInput,'validOrder');
    assert.ok(d.nodes.some(n=>n.type==='merge'));
    const outcome=d.edges.find(x=>x.id===option.id);
    assert.deepEqual([outcome.label,outcome.probability,outcome.weight],['[yes]','0.7','3']);
  });
  for(const word of ['inputValue','positive','validOrder','decisionInputFlow','probability=0.7']) assert.ok(choiceSvg.includes(word),word);
  await generate('([interrupt[i1: ref Recover]]: i1) >> i2',{
    interactions:{i1:'Check',i2:'Continue'},
    uses:[{interaction:'i1',occurrence:1,id:'callA'},{interaction:'i1',occurrence:2,id:'callB'}],
  });
  const repeated=await save();
  const first=repeated.nodes.find(n=>n.usageId==='callA');
  const second=repeated.nodes.find(n=>n.usageId==='callB');
  const exit=repeated.edges.find(e=>e.from===first.id);
  assert.equal(repeated.edges.find(e=>e.kind==='interrupt').from,second.id);
  await pick('region','r1');
  await field('interruptExit',exit.id);
  const interruptSvg=await cycle('51–53 two uses, one interrupt',d=>{
    assert.deepEqual(d.edges.filter(e=>e.kind==='interrupt').map(e=>e.from),[first.id]);
    assert.equal(d.edges.length,repeated.edges.length);
    assert.equal(d.meta.source.context.interruptExits[0].triggerId,second.id);
  });
  assert.equal(interruptSvg.match(/data-kind="interrupt"/g).length,1);

  await sample('Orders expansion and shared buffer');
  await pick('region','r1');
  await properties({mode:'iterative'});
  await properties({collection:'Invoices',element:'Invoice'},0);
  await properties({collection:'Receipts',element:'Receipt'},1);
  const expansion=await cycle('41 42 expansion bindings',d=>{
    assert.equal(d.regions[0].mode,'iterative');
    assert.deepEqual(d.regions[0].pins.map(p=>[p.collection,p.element]),[['Invoices','Invoice'],['Receipts','Receipt']]);
  });
  assert.match(expansion,/«iterative»/); assert.match(expansion,/data-expansion="outOrders"/);
  await sample('Nested recovery');
  await pick('region','r2');
  await properties({regionInterrupt:''});
  assert.ok(!String(await download('[data-action="export-svg"]')).includes('data-region-interrupt='));
  await properties({regionInterrupt:true});
  const handlers=await save();
  const accept=handlers.nodes.find(n=>n.interaction==='i2');
  const cancel=handlers.nodes.find(n=>n.interaction==='i4');
  await pick('node',accept.id);
  await properties({event:'reportReady'});
  await pick('node',cancel.id);
  await properties({event:'cancelOrder'});
  const recovery=await cycle('51 52 54–56 region and distinct handlers',d=>{
    assert.equal(d.nodes.find(n=>n.id===accept.id).event,'reportReady');
    assert.equal(d.nodes.find(n=>n.id===cancel.id).event,'cancelOrder');
    assert.ok(d.edges.some(e=>e.from===accept.id&&e.kind==='control'));
    assert.ok(d.edges.some(e=>e.from===cancel.id&&e.kind==='interrupt'));
    assert.ok(d.edges.some(e=>e.kind==='exception'&&e.targetPin));
  });
  assert.match(recovery,/data-region-interrupt="r2"/);

  await sample('T1 Basic sequential flow');
  const original=await save();
  const blank=await el('#canvas .lane-body').first().evaluate(rect=>{
    const r=rect.getBoundingClientRect(), box=rect.closest('svg').getBoundingClientRect();
    for(let y=Math.max(r.top,box.top)+45;y<Math.min(r.bottom,box.bottom);y+=10)
      for(let x=Math.max(r.left,box.left)+35;x<Math.min(r.right,box.right);x+=10)
        if(document.elementFromPoint(x,y)===rect) return [x,y];
    throw Error('No available canvas space');
  });
  await click('[data-action="mode-add-node"]');
  await page.mouse.click(...blank);
  await field('label','Extra action');
  const addition=(await save()).nodes.find(n=>n.label==='Extra action');
  assert.ok(addition);
  await cycle('direct UI creation',d=>assert.equal(d.nodes.length,original.nodes.length+1));
  await pick('node',addition.id);
  await click('#props [data-cmd="delete"]');
  await cycle('direct UI deletion',d=>assert.deepEqual(d.nodes.map(n=>n.id),original.nodes.map(n=>n.id)));

  await page.getByText('Shared Libraries',{exact:true}).click();
  await page.getByRole('button',{name:/Preview Station example/}).click();
  await page.getByRole('button',{name:'Commit import'}).click();
  await page.getByText('Shared Libraries',{exact:true}).click();
  await click('[data-action="process-algebra"]');
  await el('#pa-example').selectOption('library:P1');
  await click('#pa-load');
  await pick('node','n1');
  await click('[data-cmd="open-ref"]');
  assert.equal(await el('#pa-example').inputValue(),'library:P2');
  await click('#pa-load');
  await pick('node','n3');
  await properties({bindings:{roleId:'right'}});
  await cycle('3 8 9 navigate Process Library and edit specific occurrence',d=>{
    const uses=d.nodes.filter(n=>n.usageId);
    assert.deepEqual(uses.map(n=>n.usageId),['S1','S2','S3']);
    assert.deepEqual(uses.map(n=>n.bindings.roleId),['left','right','right']);
    assert.ok(uses.every(n=>n.operationRefId==='OP1'));
  });

  await generate('i1 seq i2 seq i3',{dependencies:[{from:'i1#1',to:'i3#1'}]});
  await pick('node','n2');
  await field('label','Independent');
  await cycle('15 weak sequencing',d=>{
    assert.equal(d.nodes.find(n=>n.id==='n2').label,'Independent');
    assert.ok(d.edges.some(e=>e.from==='n1'&&e.to==='n3'));
    assert.ok(!d.edges.some(e=>e.from==='n1'&&e.to==='n2'));
  });
  await generate('((i1 . 0) par i2 par i3) >> ([activityFinal]: i4 . ◉)');
  await pick('node','n1');
  await field('label','Stop locally');
  await cycle('11 12 18 local termination',d=>{
    for(const type of ['flowFinal','activityFinal']){
      const end=d.nodes.find(n=>n.type===type);
      assert.ok(!d.edges.some(e=>e.from===end.id));
    }
    const joinId=d.nodes.find(n=>n.type==='join').id;
    assert.equal(d.edges.filter(e=>e.to===joinId).length,2);
  });
  const bars='fork(i1,i2) >> join[ready] >> fork(i3,i4) >> join';
  await generate(bars);
  const combined=(await save()).nodes.find(n=>n.joinSpec).id;
  await generate(bars,{combinedBars:[combined]});
  await pick('node',combined);
  await field('joinSpec','bothReady');
  const barSvg=await cycle('19–22 combined bar',d=>{
    assert.ok(d.nodes.find(n=>n.id===combined).combinedFork);
    assert.equal(d.edges.filter(e=>e.from===combined).length,2);
    assert.equal(d.edges.filter(e=>e.to===combined).length,2);
  });
  assert.match(barSvg,/bothReady/);

  await sample('Object node between pins');
  const data=await save();
  const port=data.nodes.find(n=>n.interaction==='i2');
  await pick('node',port.id);
  await field('pins','in received : Document @left');
  await pick('node','n2');
  await field('label','Submission');
  await field('state','reviewed');
  await field('objectType','Document');
  await click('[data-cmd="add-note"]');
  await field('text','Independent review');
  await field('attachTo',port.id);
  const dataSvg=await cycle('24–28 33 37 input pin and note',d=>{
    const p=d.nodes.find(n=>n.id===port.id).pins[0];
    assert.equal(p.name,'received'); assert.equal(p.type,'Document');
    assert.equal(p.id,port.pins[0].id);
    assert.ok(d.edges.some(e=>e.targetPin===p.id));
    assert.ok(d.notes.some(n=>n.attachTo===port.id&&n.text==='Independent review'));
  });
  for(const t of ['Submission','reviewed','Document','received']) assert.ok(dataSvg.includes(t),t);
  await sample('Data store and central buffer');
  await pick('node','n2');
  await field('label','Archive');
  await properties({selection:'selectNewest'});
  await pick('node','n4');
  await field('label','Queue');
  const storeSvg=await cycle('29 30 61 object identities',d=>{
    assert.ok(d.nodes.some(n=>n.type==='dataStore'&&n.selection==='selectNewest'));
    assert.ok(d.nodes.some(n=>n.type==='centralBuffer'&&n.label==='Queue'));
    assert.equal(d.edges.filter(e=>e.kind==='object').length,4);
  });
  for(const word of ['Archive','Queue','selectNewest']) assert.ok(storeSvg.includes(word),word);
  await generate('o1 >> i1 >> o2',{interactions:{o1:{kind:'object',type:'Order',parameter:'start',parameterDirection:'in'},o2:{kind:'object',type:'Order',parameter:'out',parameterDirection:'out'}}});
  await pick('node','n1');
  await properties({parameter:'orderInput',streaming:true,rateKind:'continuous',rate:'3',units:'Hz'});
  const parameterSvg=await cycle('31 65 66 boundary parameter',d=>{
    const n=d.nodes.find(x=>x.parameter==='orderInput');
    assert.ok(n.streaming); assert.equal(n.parameterDirection,'in');
    assert.equal(n.rateKind,'continuous');
  });
  assert.match(parameterSvg,/data-activity-frame/);
  await generate('i1 >> i2 >> i3',{structuredNodes:[
    {id:'inner',members:['i2#1'],structuredKind:'conditional',clauses:[{test:'ok',body:['n2']}],results:['value']},
    {id:'outer',members:['i1#1','inner','i3#1'],structuredKind:'loop',setup:'n1',body:['inner'],test:'ready',variables:['x'],testPosition:'before'},
  ]});
  await pick('region','inner');
  await properties({clauses:[{test:'valid',body:['n2']}],results:['record']});
  await pick('region','outer');
  await field('label','Fulfillment');
  await properties({setup:'prepare',test:'again',body:['inner','n3'],variables:['y'],testPosition:'after'});
  const regionSvg=await cycle('38–40 structured activities',d=>{
    const inner=d.regions.find(r=>r.id==='inner'),outer=d.regions.find(r=>r.id==='outer');
    assert.deepEqual(inner.clauses,[{test:'valid',body:['n2']}]);
    assert.deepEqual(inner.results,['record']);
    assert.deepEqual([outer.setup,outer.test,outer.testPosition],['prepare','again','after']);
    assert.deepEqual(outer.variables,['y']); assert.deepEqual(outer.body,['inner','n3']);
    assert.ok(outer.members.includes(inner.id));
  });
  for(const word of ['conditional','loop','Fulfillment']) assert.ok(regionSvg.includes(word),word);

  await sample('Object partitions: swimlanes[object]');
  const roles=await save();
  const buyer=roles.lanes.find(l=>l.objectRef==='Buyer');
  await pick('lane',buyer.id);
  await field('name','Purchasing');
  const laneSvg=await cycle('47 object lane',d=>{
    assert.equal(d.lanes.find(l=>l.id===buyer.id).objectRef,'Buyer');
  });
  assert.match(laneSvg,/Purchasing/);
  await generate('([swimlanes["A","B"]]: ([inlane["A","B"]]: i1))');
  await pick('node','n1');
  await properties({memberships:['p2','p1']});
  await cycle('45 simultaneous memberships',d=>assert.deepEqual(d.nodes[0].memberships,['p2','p1']));
  const kinds=['read','write','add','remove','clear','createLink','destroyLink','readLink','clearLink','createObject','destroyObject','value','variable'];
  const ids=kinds.map((_,i)=>'i'+(i+1));
  await generate(ids.join(' >> '),{interactions:Object.fromEntries(ids.map((id,i)=>[id,{
    label:'Command '+i, kind:kinds[i], inputs:['value : Integer'], outputs:['result : Boolean'],
  }]))});
  for(let i=0;i<kinds.length;i++) {
    await pick('node','n'+(i+1));
    const kind=kinds[i];
    await properties({actionKind:kind+'Temp'});
    await properties({actionKind:kind,target:'object'+i,bindings:{value:'input'+i}});
    if (i<5) await properties({feature:'stock'+i});
    else if (i<9) await properties({association:'A'+i,ends:['from','to']});
    else await properties({behavior:'B'+i});
  }
  await pick('node','n1');
  await properties({streaming:true,rateKind:'continuous',rate:'4',units:'Hz'},0);
  await properties({streaming:true,rateKind:'discrete',rate:'2',units:'Hz'},1);
  const specSvg=await cycle('57–59 65–67 all specialized operations and pin rates',d=>{
    kinds.forEach((kind,i)=>{
      const n=d.nodes.find(n=>n.interaction===ids[i]);
      assert.equal(n.actionKind,kind); assert.equal(n.target,'object'+i);
      assert.equal(n.bindings.value,'input'+i);
      assert.equal(n.pins[0].type,'Integer'); assert.equal(n.pins[1].type,'Boolean');
      if(i<5) assert.equal(n.feature,'stock'+i);
      else if(i<9) {assert.equal(n.association,'A'+i);assert.deepEqual(n.ends,['from','to']);}
      else assert.equal(n.behavior,'B'+i);
    });
    assert.deepEqual(d.nodes[0].pins.map(p=>[p.streaming,p.rateKind,p.rate,p.units]),[[true,'continuous','4','Hz'],[true,'discrete','2','Hz']]);
  });
  for(const word of [...kinds,'continuous','discrete']) assert.ok(specSvg.includes(word),word);

  await generate('i1 >> i2 >> i3 >> i4 >> i5 >> ref Billing',{interactions:{
    i1:{label:'Start'},i2:{kind:'call'},i3:{kind:'send'},i4:{kind:'accept'},i5:{kind:'acceptTime'},
  }});
  const edits=[{operation:'run',bindings:{amount:10}},{behavior:'CallOrder',bindings:{order:'id'}},
    {signal:'Sent',payload:'receipt',target:'customer'},{event:'Received',bindings:{event:'delivery'}},
    {time:'PT1H',event:'timeout'},{ref:'Invoice'}];
  for(let i=0;i<edits.length;i++) {
    await pick('node','n'+(i+1));
    if(!i) await field('label','Begin');
    await properties(edits[i]);
  }
  const actionSvg=await cycle('1–6 8–10 13 14 action identities and bindings',d=>{
    edits.forEach((entry,i)=>{
      const n=d.nodes.find(n=>n.id==='n'+(i+1));
      for(const [key,value] of Object.entries(entry)) assert.deepEqual(n[key],value);
      if(i<5) assert.equal(n.interaction,'i'+(i+1));
    });
    assert.equal(d.nodes.find(n=>n.interaction==='i1').label,'Begin');
    assert.equal(d.nodes.filter(n=>n.type==='initial').length,1);
    assert.equal(d.nodes.filter(n=>n.type==='connector').length,1);
  });
  assert.match(actionSvg,/Begin/);

  await sample('T10 Exception handling');
  const exception=await save();
  const raise=exception.nodes.find(n=>n.type==='raise');
  await pick('node',raise.id);
  await properties({exception:'CardFailure'});
  await field('label','raise CardFailure');
  const catchEdge=exception.edges.find(e=>e.kind==='exception');
  await pick('edge',catchEdge.id);
  await field('name','CardFailure');
  const catchSvg=await cycle('7 56 raise and catch',d=>{
    assert.equal(d.nodes.find(n=>n.id===raise.id).exception,'CardFailure');
    const e=d.edges.find(e=>e.id===catchEdge.id);
    assert.equal(e.name,'CardFailure'); assert.equal(e.kind,'exception');
    assert.ok(d.nodes.find(n=>n.id===e.to).pins.some(p=>p.id===e.targetPin && p.type==='CardFailure'));
    assert.ok(d.nodes.find(n=>n.id===raise.id).pins.some(p=>p.type==='CardFailure'));
  });
  assert.match(catchSvg,/CardFailure/);

  assert.deepEqual(errors,[]);
} finally {
  await browser.close();
  await server.close();
}
