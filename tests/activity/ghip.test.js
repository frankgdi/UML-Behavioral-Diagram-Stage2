import { expect, it } from 'vitest';
import { loadActivityLib } from './loadActivityLib';
const U = loadActivityLib('uml-bridge.js');
const M = loadActivityLib('model.js');
const svg = doc => U.exportSVG(M.toDrawing(doc));
const project = (pa, ctx, layout = 'smart') => M.prepare(U.fromProcessAlgebra(pa, ctx, layout)).doc;
const example = (name, layout) => {
  const ex = U.examples().find(x => x.name.startsWith(name));
  return project(ex.pa, ex.context, layout);
};
function regenerate(doc, edit, layout) {
  const before = M.clone(doc);
  edit(doc);
  expect(U.recordChanges(before, doc)).toBe(true);
  const saved = M.prepare(M.serialize(doc)).doc;
  const src = saved.meta.source;
  expect(JSON.stringify(src.context.activityEdits)).not.toMatch(/"(x|y|waypoints|width|height)":/);
  return project(src.processAlgebra, src.context, layout);
}

for (const layout of ['smart', 'structured']) {
  it('nested recovery ' + layout, () => {
    const doc = example('Nested recovery', layout);
    expect(svg(doc)).toContain('data-region-interrupt="r2"');
    const next = regenerate(doc, d => { d.regions.find(r => r.id === 'r2').label = 'Protected'; }, layout);
    expect(svg(next)).toContain('data-region-interrupt="r2"');
    const handler = next.edges.find(e => e.kind === 'exception');
    expect(next.nodes.find(n => n.id === handler.to).pins).toContainEqual(expect.objectContaining({type:'Fault',role:'exception'}));
    expect(next.edges.find(e => e.from === next.nodes.find(n => n.interaction === 'i2').id).kind).toBe('control');
    expect(next.nodes.find(n => n.type === 'call').ref).toBe('Recover');
  });

  it('branching ' + layout, () => {
    const doc = example('Three choices', layout);
    expect(doc.edges.filter(e => e.label).map(e => e.label)).toEqual(['[yes]','[no]','[else]']);
    const next = regenerate(doc, d => {
      d.nodes.find(n => n.type === 'join').joinSpec = 'both';
      d.edges.find(e => e.label === '[yes]').label = '[approved]';
    }, layout);
    for (const kind of ['flowFinal','activityFinal']) {
      const end = next.nodes.find(n => n.type === kind);
      expect(next.edges.some(e => e.from === end.id)).toBe(false);
    }
    expect(svg(next)).toContain('both');
    expect(svg(next)).toContain('[approved]');
  });

  it('data and expansion ' + layout, () => {
    const doc = example('Orders expansion', layout);
    const second = doc.nodes.find(n => n.usageId === 'second');
    expect(doc.notes[0].attachTo).toBe(second.id);
    const next = regenerate(doc, d => {
      M.setPins(d, second.id, [{...second.pins[0], name:'changed', streaming:true}]);
      d.regions[0].mode = 'stream';
      Object.assign(d.edges.find(e => e.sourcePin === second.pins[0].id), {
        weight:'2', selection:'pick', transformation:'convert', sourceType:'Order', resultType:'Record', rateKind:'discrete', rate:'3', units:'Hz',
      });
    }, layout);
    expect(next.nodes.filter(n => n.type === 'centralBuffer')).toHaveLength(1);
    expect(next.edges.filter(e => e.kind === 'object')).toHaveLength(3);
    expect(next.edges.find(e => e.sourcePin === second.pins[0].id).weight).toBe('2');
    for (const t of ['changed','«stream»','weight=2','pick','convert','discrete','data-expansion="outOrders"','data-expansion="inOrders"']) expect(svg(next)).toContain(t);
  });

  it('partitions ' + layout, () => {
    const doc = example('Allocated partitions', layout);
    const next = regenerate(doc, d => {
      M.moveLane(d, 'p2', 1);
      M.laneById(d, 'p2').name = 'Client';
    }, layout);
    expect(M.laneById(next, 'p2')).toMatchObject({name:'Client',allocation:'B1',order:1});
    expect(next.nodes.find(n => n.interaction === 'i2')).toMatchObject({dimensions:{Role:'Warehouse',Phase:'Delivery'},excluded:{Role:['Customer']}});
    expect(svg(next)).toContain('«allocate»');
  });
}

it('bare and compound operands', () => {
  for (const op of ['.', 'strict', '>>']) {
    const doc = project('(i1 par i2) ' + op + ' i3', {});
    const join = doc.nodes.find(n => n.type === 'join');
    expect(doc.edges.find(e => e.from === join.id).to).toBe(doc.nodes.find(n => n.interaction === 'i3').id);
  }
});
it('rejects duplicate usage identities, keeps repeated actions separate', () => {
  const uses = [1,2].map(occurrence => ({ id:'duplicate', interaction:'i1', occurrence }));
  expect(() => project('i1 >> i1', {uses})).toThrow(/Duplicate usage/);
});
it('direct creation', () => {
  const doc = project('i1', {});
  const next = regenerate(doc, d => {
    const added = M.addNode(d,{type:'action',label:'Added'});
    M.addEdge(d, d.nodes.find(n => n.interaction).id, added.id, {name:'new flow'});
  });
  expect(svg(next)).toContain('Added');
  expect(next.edges.some(e => e.to === next.nodes.find(n => n.label === 'Added').id)).toBe(true);
});

import library from '../../examples/group-c-libraries/LibraryExample.json';
it('library references and occurrence sites', () => {
  const main = U.libraryExample(library, 'P1');
  const ref = project(main.pa, main.context).nodes.find(n => n.ref);
  expect(ref.targetProcessId).toBe('P2');
  const ex = U.libraryExample(library, ref.targetProcessId);
  const doc = project(ex.pa, ex.context);
  const actions = doc.nodes.filter(n => n.usageId);
  expect(actions.map(n => n.usageId)).toEqual(['S1','S2','S3']);
  expect(actions[1]).toMatchObject({conditionId:'C2', operationRefId:'OP1', bindings:{roleId:'right'}});
  expect(actions[2]).toMatchObject({conditionId:'C1', usageRecordId:'U1', occurrence:2});
});

it('weak operands retain only declared dependencies', () => {
  const doc = project('i1 seq i2 seq i3', { dependencies:[{from:'i1#1',to:'i3#1'}] });
  const actions = doc.nodes.filter(n=>n.weakSequence);
  expect(actions.map(n=>n.weakSequence.operand)).toEqual([0,1,2]);
  const ids = actions.map(n=>n.id);
  expect(doc.edges.filter(e=>ids.includes(e.from) && ids.includes(e.to)).map(e=>[e.from,e.to])).toEqual([[ids[0],ids[2]]]);
});
it('combined join and fork', () => {
  const pa = 'fork(i1,i2) >> join[ready] >> fork(i3,i4) >> join';
  const id = project(pa,{}).nodes.find(n=>n.joinSpec).id;
  const doc = project(pa,{combinedBars:[id]});
  expect(doc.edges.filter(e=>e.to === id)).toHaveLength(2);
  expect(doc.edges.filter(e=>e.from === id)).toHaveLength(2);
  expect(doc.nodes.find(n=>n.id===id).combinedFork).toBeTruthy();
  expect(svg(doc)).toContain('ready');
});
it('folding nested regions leaves original edges intact',()=>{
  const doc = example('Nested recovery');
  const before = svg(doc);
  const r = doc.regions.find(r=>r.kind==='interruptible');
  r.collapsed=true;
  expect(svg(doc)).toContain('[+]');
  expect(M.foldRegions(doc).nodes.length).toBeLessThan(doc.nodes.length);
  r.collapsed=false;
  expect(svg(doc).replace(/pad-[0-9]+/g,'pad')).toEqual(before.replace(/pad-[0-9]+/g,'pad'));
});
it('structured loop and conditional model',()=>{
  const doc = project('i1 >> i2 >> i3',{structuredNodes:[
    { id:'inner', members:['i2#1'], structuredKind:'conditional', clauses:[{test:'ok',body:['n2']}],results:['value'] },
    { id:'outer', members:['i1#1','inner','i3#1'], structuredKind:'loop',setup:'n1',test:'ready',body:['inner','n3'],variables:['index'],testPosition:'before' },
  ]});
  const next = regenerate(doc,d=>{d.regions[1].testPosition='after';});
  expect(next.regions[0].clauses[0].test).toBe('ok');
  expect(next.regions[1].testPosition).toBe('after');
  expect(svg(next)).toContain('«loop»');
  expect(svg(next)).toContain('«conditional»');
});
it.each(['read','write','add','remove','clear','createLink','destroyLink','readLink','clearLink','createObject','destroyObject','value','variable'])('specialized %s',actionKind=>{
  const doc=project('i1',{interactions:{i1:{actionKind,feature:'stock',association:'A1',ends:['left','right'],target:'order',inputs:[{name:'value',type:'Order',streaming:true,rateKind:'continuous',rate:'1',units:'Hz'}]}}});
  const next=regenerate(doc,d=>{d.nodes[0].target='customer';});
  expect(next.nodes[0]).toMatchObject({actionKind,feature:'stock',association:'A1',ends:['left','right'],target:'customer'});
  expect(svg(next)).toContain(actionKind);
  expect(svg(next)).toContain('continuous');
});
it('signal time operation and call bindings',()=>{
  const doc=project('i1 >> i2 >> i3 >> i4',{interactions:{
    i1:{kind:'send',signal:'Start',payload:'job',target:'station'},
    i2:{kind:'acceptTime',time:'PT3M'},i3:{operation:'print',bindings:{count:2}},
    i4:{kind:'call',behavior:'Invoice',bindings:{record:'bill'}},
  }});
  const next=regenerate(doc,d=>{d.nodes[0].target='station2';});
  expect(next.nodes.slice(0,4)).toMatchObject([{signal:'Start',payload:'job',target:'station2'},{time:'PT3M'},{operation:'print',bindings:{count:2}},{behavior:'Invoice',bindings:{record:'bill'}}]);
});
it('decision input roles and probability',()=>{
  const doc=project('i1 >> (i2 alt[yes,no] i3)',{});
  const next=regenerate(doc,d=>{
    const id=d.nodes.find(n=>n.type==='decision').id;
    d.nodes.find(n=>n.id===id).decisionInput='valid';
    d.edges.find(e=>e.to===id).decisionInputFlow=true;
    d.edges.find(e=>e.from===id).probability='0.5';
  });
  for (const label of ['valid','decisionInputFlow','probability=0.5','[yes]']) expect(svg(next)).toContain(label);
});

it('boundary parameters and typed state',()=>{
  const doc = project('o1 >> i1 >> o2',{interactions:{
    o1:{kind:'object',parameter:'p1',parameterDirection:'in',type:'Order',state:'new'},
    o2:{kind:'object',parameter:'p2',parameterDirection:'out',type:'Order',state:'done'},
  }});
  const next = regenerate(doc,d=>{d.nodes[0].state='pending';});
  const model = M.toDrawing(next);
  expect(model.nodes[0].x).toBe(model.activityFrame.x);
  expect(model.nodes[2].x).toBe(model.activityFrame.x+model.activityFrame.width);
  expect(svg(next)).toContain('pending');
  expect(svg(next)).toContain('data-activity-frame');
});
it('nested headers and object partitions',()=>{
  expect(svg(example('Nested partitions'))).toContain('data-parent=');
  const doc = example('Object partitions');
  expect(doc.lanes.some(l=>l.name.includes('Buyer'))).toBe(true);
});
it('ambiguous note binding fails explicitly',()=>{
  expect(()=>project('i1 >> i1',{notes:[{text:'which?',attachTo:'i1'}]})).toThrow(/ambiguous/);
});
it('condition references are not interrupt designations',()=>{
  const ex=U.examples().find(e=>e.name==='Two exits, one interrupt');
  const ctx={interactions:ex.context.interactions,uses:[{id:'cancel',interaction:'i3',occurrence:1,triggers:[{observedEdge:'e2',interruptExit:'e3'}]}]};
  const doc=project(ex.pa,ctx);
  expect(doc.edges.filter(e=>e.kind==='interrupt').map(e=>e.id)).toEqual(['e3']);
  expect(doc.nodes.find(n=>n.usageId==='cancel').triggers[0].observedEdge).toBe('e2');
});

it('resolves object lanes from usage roles after a structure rename',()=>{
  const ex = U.libraryExample(library,'P2');
  const pa = '([swimlanes[object]]: ' + ex.pa + ')';
  const doc = project(pa,ex.context);
  const render = name => U.exportSVG(M.toDrawing(doc,{structureNames:new Map([['left',name]])}));
  expect(render('Producer')).toContain('Producer');
  expect(render('Warehouse')).toContain('Warehouse');
  expect(doc.lanes.find(l=>l.id===doc.nodes.find(n=>n.usageId==='S3').lane).objectRef).toBe('left');
});
it('keeps two nested parent identities distinct from captions',()=>{
  const pa='([swimlanes["A","B"]]: ([inlane["A"]]: ([swimlanes["C","D"]]: ([inlane["C"]]: ([swimlanes["E","F"]]: ([inlane["E"]]: i1) >> ([inlane["F"]]: i2))) >> ([inlane["D"]]: i3))) >> ([inlane["B"]]: i4))';
  const doc=project(pa,{});
  const ids=doc.lanes.find(l=>l.name==='E').ancestors.map(a=>a.id);
  expect(ids).toHaveLength(2);
  const next=regenerate(doc,d=>{
    for(const lane of d.lanes) for(const a of lane.ancestors) if(a.id===ids[1]) a.name='Inner';
  });
  expect(next.lanes.find(l=>l.name==='F').ancestors.map(a=>a.id)).toEqual(ids);
  expect(svg(next)).toContain('Inner');
});
it('retains explicit simultaneous ordinary memberships and rejects conflicting exclusions',()=>{
  const pa='([swimlanes["A","B"]]: ([inlane["A","B"]]: i1))';
  const doc=project(pa,{});
  const next=regenerate(doc,d=>{d.nodes[0].label='Shared';});
  expect(next.nodes[0].memberships).toEqual(['p1','p2']);
  expect(()=>project(pa.replace('inlane["A","B"]','inlane["A","B"],notinlane["B"]'),{})).toThrow(/same partition/);
});
