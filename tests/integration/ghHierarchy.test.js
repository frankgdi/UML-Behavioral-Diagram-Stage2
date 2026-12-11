import { test } from 'vitest';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const ctx=vm.createContext({console});
ctx.self=ctx;
for(const f of [
  'pad/text','pad/parser','pad/symbols','pad/model','pad/geometry','pad/builder','pad/layout','pad/renderer','pad/api','pad/examples',
  'layout-engine','uml-bridge','model','hierarchy','hierarchy-samples','samples'
])vm.runInContext(fs.readFileSync(new URL('../../public/activity-lib/'+f+'.js',import.meta.url),'utf8'),ctx,{filename:f+'.js'});
const H=ctx.ActivityHierarchy,M=ctx.ActivityModel,fixtures=ctx.ActivityHierarchySamples;
const equal=(a,b)=>assert.deepEqual(JSON.parse(JSON.stringify(a===undefined?null:a)),JSON.parse(JSON.stringify(b===undefined?null:b)));
const load=name=>H.prepare(fixtures.find(f=>f.name===name)).doc;
const mode=(v,path,m)=>{v.modes[JSON.stringify(path)]=m;};
const plain=x=>JSON.parse(JSON.stringify(x));

test('all six GH acceptance diagrams load and retain every original edge and definition',()=>{
  for(const f of fixtures) {
    const r=H.prepare(f).doc;
    assert.equal(r.edges.length,f.edges.length);
    for(const [id,g] of Object.entries(f.meta.hierarchy.activities)) {
      const actual=H.library(r)[id];
      equal(actual.nodes.map(n=>n.id),g.nodes.map(n=>n.id));
      equal(actual.edges.map(e=>[e.id,e.from,e.to]),g.edges.map(e=>[e.id,e.from,e.to]));
    }
    for(const e of r.edges) {
      const orig=f.edges.find(x=>x.id===e.id);
      equal(e.sourceEndpoint,orig.sourceEndpoint);
      equal(e.targetEndpoint,orig.targetEndpoint);
      assert.equal(H.edgeKind(e),orig.flowKind);
    }
  }
});
test('normal/faded/hidden use identical geometry; collapse has actual action size; compact smaller',()=>{
  const r=load('gh-sequential'),v=H.newView(),node=M.nodeById(r,'sub'),before=JSON.stringify(r);
  const entries={};
  for(const m of H.MODES){mode(v,['sub'],m);entries[m]=H.scene(r,v).children.get('sub');}
  for(const m of ['faded','hidden']) equal(entries[m].box,entries.normal.box);
  assert.equal(entries.collapsed.box.width,node.width);
  assert.equal(entries.collapsed.box.height,node.height);
  assert.equal(entries.hidden.child,null);
  assert.equal(entries.collapsed.child,null);
  assert.ok(entries.faded.child);
  assert.ok(entries.compact.box.width<entries.normal.box.width);
  assert.ok(entries.compact.transform.k<entries.normal.transform.k);
  assert.equal(JSON.stringify(r),before);
});
test('depth hotkeys reveal three levels while preserving viewport and underlying graph',()=>{
  const r=load('gh-nested'),v=H.newView({viewport:{x:11,y:23,k:5}}),before=JSON.stringify(r);
  H.setDepth(r,v,[],1);assert.equal(H.scene(r,v).children.get('sub').child,null);
  H.setDepth(r,v,[],2);assert.equal(H.scene(r,v).children.get('sub').child.children.get('payment').child,null);
  H.setDepth(r,v,[],3);const tree=H.scene(r,v).children.get('sub');
  const nested=tree.child.children.get('payment');
  assert.ok(nested.child.graph.nodes.some(n=>n.id==='authorize'));
  assert.ok(tree.transform.k*nested.transform.k<tree.transform.k);
  equal(v.viewport,{x:11,y:23,k:5});
  assert.equal(JSON.stringify(r),before);
});
test('manual nested choices survive parent collapse and expansion',()=>{
  const r=load('gh-nested'),v=H.newView();
  mode(v,['sub'],'normal');mode(v,['sub','payment'],'faded');
  mode(v,['sub'],'collapsed');assert.equal(H.scene(r,v).children.get('sub').child,null);
  mode(v,['sub'],'normal');assert.equal(H.scene(r,v).children.get('sub').child.children.get('payment').mode,'faded');
});
test('boundary flows keep separate IDs, types and exact inner endpoints in all modes',()=>{
  const r=load('gh-multiple-boundary'),v=H.newView(),original=plain(r.edges);
  for(const m of H.MODES) {
    mode(v,['sub'],m);
    const sc=H.scene(r,v),entry=sc.children.get('sub');
    assert.equal(sc.projected.edges.length,6);
    assert.equal(sc.projected.edges.filter(e=>H.edgeKind(e)==='object').length,2);
    for(const e of sc.projected.edges){
      const pts=M.edgePoints(sc.projected,e);
      assert.ok(pts.length>=2);assert.ok(pts.every(p=>Number.isFinite(p.x)&&Number.isFinite(p.y)));
    }
    const continuations=H.continuations(sc,entry);
    assert.equal(continuations.length,entry.child?6:0);
    for(const l of continuations){equal(l.edge,original.find(e=>e.id===l.edge.id));assert.ok(Number.isFinite(l.inner.x));}
  }
  equal(r.edges,original);
});
test('external placeholders refer to original directions, endpoint IDs and external nodes',()=>{
  const r=load('gh-multiple-boundary'),links=H.externalConnections(r,['sub']);
  assert.equal(links.length,6);
  assert.equal(links.filter(l=>l.side==='target').length,3);
  assert.equal(links.filter(l=>l.side==='source').length,3);
  assert.equal(links.filter(l=>H.edgeKind(l.edge)==='object').length,2);
  for(const l of links) {
    assert.strictEqual(l.edge,r.edges.find(e=>e.id===l.edge.id));
    assert.strictEqual(l.externalNode,M.nodeById(r,l.side==='target'?l.edge.from:l.edge.to));
    assert.ok(M.nodeById(H.graphAt(r,['sub']),l.endpoint.nodeId));
  }
});
test('normalization retains semantic distinctions between StructuredActivityNode, CallBehaviorAction and ObjectNode',()=>{
  const r=load('gh-nested');
  assert.equal(M.nodeById(r,'sub').semanticType,'StructuredActivityNode');
  assert.equal(M.nodeById(H.graphAt(r,['sub']),'payment').semanticType,'CallBehaviorAction');
  assert.equal(M.nodeById(load('gh-object-flow'),'data').semanticType,'ObjectNode');
});
test('save/reopen restores local node positions, edge waypoints, view state and original boundary IDs',()=>{
  const r=load('gh-nested'),g=H.graphAt(r,['sub','payment']);
  M.moveNode(g,'authorize',92,115);
  const v=H.newView({depth:3,viewport:{x:22,y:56,k:8},external:false});
  mode(v,['sub'],'compact');mode(v,['sub','payment'],'hidden');
  r.meta.hierarchyView=v;
  const saved=H.serialize(r),restored=H.prepare(saved).doc;
  equal(restored.meta.hierarchyView,v);
  for(const [id,old] of Object.entries(H.library(r))){
    const after=H.library(restored)[id];
    equal(after.nodes,old.nodes);
    equal(after.edges,old.edges);
  }
  equal(restored.edges,r.edges);
});
test('two different viewing contexts have independent navigation over one activity definition',()=>{
  const r=load('gh-nested'),parent=H.newView(),child=H.newView();
  H.setDepth(r,parent,[],3);H.setDepth(r,child,['sub'],1);
  child.external=false;child.viewport={x:1,y:2,k:4};
  assert.equal(parent.external,true);
  assert.equal(H.getMode(parent,['sub'],'payment'),'compact');
  assert.equal(H.getMode(child,['sub'],'payment'),'collapsed');
  assert.strictEqual(H.scene(r,child,['sub']).graph,H.library(r).sub);
});
test('ordinary nodes do not gain hierarchy and invalid references / cycles fail closed',()=>{
  const r=load('gh-sequential');assert.equal(H.childId(r,r.nodes[0]),null);
  const invalid=plain(fixtures[0]);invalid.nodes[1].subactivityId='missing';assert.throws(()=>H.prepare(invalid),/Unknown subactivity/);
  const cycle=plain(fixtures[0]);cycle.meta.hierarchy.activities.sub.nodes[0].subactivityId='sub';assert.throws(()=>H.prepare(cycle),/Cyclic hierarchy/);
  const endpoint=plain(fixtures[0]);endpoint.edges[0].targetEndpoint.nodeId='missing';assert.throws(()=>H.prepare(endpoint),/Invalid boundary endpoint/);
});
test('shared referenced activity has separate occurrence modes without duplicated definitions',()=>{
  const f=plain(fixtures[0]);f.nodes.push({...f.nodes[1],id:'sub2',x:800});
  const r=H.prepare(f).doc,v=H.newView();mode(v,['sub'],'compact');mode(v,['sub2'],'normal');
  assert.strictEqual(H.graphAt(r,['sub']),H.graphAt(r,['sub2']));
  const sc=H.scene(r,v);assert.equal(sc.children.get('sub').mode,'compact');assert.equal(sc.children.get('sub2').mode,'normal');
});
test('saving from child view preserves unrelated shared edits and parent view preferences',()=>{
  const base=load('gh-nested'),local=plain(base),remote=plain(base);
  M.moveNode(H.library(local).payment,'authorize',95,110);
  M.moveNode(remote,'receive',85,385);
  remote.meta.hierarchyView=H.newView({depth:3,viewport:{x:7,y:8,k:2}});
  const merged=H.mergeSaved(base,local,remote,{childView:true});
  equal(merged.nodes,remote.nodes);
  equal(merged.meta.hierarchy.activities.payment.nodes,local.meta.hierarchy.activities.payment.nodes);
  equal(merged.meta.hierarchyView,remote.meta.hierarchyView);
  H.validate(merged);
});

test('GH projected graphs use native PrettyAD node and flow rendering',()=>{
  const r=load('gh-object-flow'),v=H.newView();
  H.setDepth(r,v,[],2);
  const scene=H.scene(r,v);
  const m=ctx.ActivityUML.toPadModel(scene.projected,e=>M.edgePoints(scene.projected,e));
  assert.equal(m.edges.filter(e=>e.kind==='object').length,2);
  assert.ok(m.nodes.some(n=>n.kind==='object'));
  assert.match(ctx.ActivityUML.drawingMarkup(m),/<path/);
  assert.match(ctx.ActivityUML.drawingMarkup(m),/Receive/);
});

// DOM-contract harness mounts the real Stage 2 Activity engine, not a second
// standalone editor. Tests exercise handlers, generated SVG and saved JSON.
function boot({active=true,query='',store=new Map()}={}) {
  const elements=new Map(), handlers=new Map(), windowHandlers=new Map(), opened=[];
  const el=selector=>{
    if(elements.has(selector))return elements.get(selector);
    const out={innerHTML:'',textContent:'',value:'',checked:selector==='#opt-lanes',hidden:false,dataset:{},style:{},classList:{add(){},remove(){},toggle(){}},
      addEventListener(event,cb){handlers.set(selector+':'+event,cb);},dispatchEvent(event){handlers.get(selector+':'+event.type)?.(event);},focus(){doc.activeElement=out;},
      getBoundingClientRect(){return {left:0,top:0,width:1100,height:780};},setAttribute(k,v){out[k]=v;},querySelector(){return el('#vp');},querySelectorAll(){return [];},contains(){return true;},tagName:selector==='#canvas'?'svg':'DIV',setPointerCapture(){},releasePointerCapture(){}};
    elements.set(selector,out);return out;
  };
  const doc={querySelector:el,querySelectorAll(){return [];},activeElement:null,elementFromPoint(){return null;}};
  const st={safeName:x=>x||'untitled',save:async(name,data)=>{store.set(name,plain(data));return {name,where:['test']};},load:async name=>{if(!store.has(name))throw Error('missing');return plain(store.get(name));}};
  const runtime=vm.createContext({document:doc,ActivityLayout:ctx.ActivityLayout,ActivityModel:M,ActivityUML:ctx.ActivityUML,ActivitySamples:ctx.ActivitySamples,ActivityStorage:st,ActivityHierarchy:H,ActivityHierarchySamples:fixtures,location:{search:query,href:'http://localhost/'+query},URLSearchParams,URL,Event,console,performance,innerWidth:1200,innerHeight:900,requestAnimationFrame:cb=>cb(),setTimeout:()=>0,clearTimeout(){},confirm:()=>true,
    addEventListener:(t,cb)=>windowHandlers.set(t,cb),removeEventListener:(t)=>windowHandlers.delete(t),sessionStorage:{getItem(){return null;},setItem(){}},
    open(){const popup={location:{href:''},close(){}};opened.push(popup);return popup;}
  });
  runtime.window=runtime;
  vm.runInContext(fs.readFileSync(new URL('../../public/activity-lib/editor.js',import.meta.url),'utf8'),runtime);
  const editor=runtime.mountActivityEditor({querySelector:el,querySelectorAll(){return [];}},{isActive:()=>active});
  function selectSample(name){el('#sample-select').value=name;handlers.get('#sample-select:change')();}
  function mode(path,cmd){
    handlers.get('#canvas:contextmenu')({clientX:200,clientY:200,target:{closest:()=>({dataset:{ghPath:JSON.stringify(path)}})},preventDefault(){}});
    assert.equal(el('#gh-menu').hidden,false);
    el('#gh-menu').onclick({target:{dataset:{ghModeCommand:cmd}}});
  }
  function toolbar(action){handlers.get('.toolbar:click')({target:{closest:()=>({dataset:{action}})}});}
  return {editor,el,handlers,windowHandlers,selectSample,mode,toolbar,store,opened};
}
const tick=()=>new Promise(resolve=>setTimeout(resolve,0));
test('Stage 2 Activity editor mounts flat graph and GH examples in existing sample menu',()=>{
  const b=boot();
  assert.match(b.el('#canvas').innerHTML,/<svg|<g/);
  assert.equal(b.el('#gh-controls').hidden,true);
  assert.match(b.el('#sample-select').innerHTML,/GH 6/);
  b.selectSample('gh-nested');
  assert.equal(b.el('#gh-controls').hidden,false);
  assert.match(b.el('#canvas').innerHTML,/data-gh-mode="collapsed"/);
  b.windowHandlers.get('keydown')({key:'3',preventDefault(){}});
  assert.match(b.el('#canvas').innerHTML,/Authorize/);
  assert.equal((b.el('#canvas').innerHTML.match(/data-gh-mode="compact"/g)||[]).length,2);
  b.selectSample('order-fulfilment');
  assert.equal(b.el('#gh-controls').hidden,true);
  assert.doesNotMatch(b.el('#canvas').innerHTML,/data-gh-mode/);
  b.editor.destroy();
});
test('GH right-click commands, depth and persisted viewport work through Stage 2 handlers',async()=>{
  const b=boot();b.selectSample('gh-object-flow');
  for(const m of ['normal','faded','hidden','collapsed','compact']) {
    b.mode(['sub'],m);
    assert.equal(b.el('#gh-menu').hidden,true);
    assert.match(b.el('#canvas').innerHTML,new RegExp('data-gh-mode="'+m+'"'));
  }
  b.windowHandlers.get('keydown')({key:'3',preventDefault(){}});
  b.windowHandlers.get('keydown')({key:'=',ctrlKey:true,preventDefault(){}});
  b.toolbar('save');await tick();
  const saved=b.store.get('gh-object-flow');assert.ok(saved);
  assert.equal(saved.meta.hierarchyView.depth,3);
  assert.ok(saved.meta.hierarchyView.viewport.k>0);
  assert.equal(saved.edges.filter(e=>e.kind==='object').length,2);
  assert.ok(b.editor.importJsonText(JSON.stringify(saved),'gh-object-flow.json'));
  assert.match(b.el('#canvas').innerHTML,/data-gh-mode="compact"/);
  b.editor.destroy();
});
test('child window is opened with a saved shared graph and shows six actual boundary flows',async()=>{
  const b=boot();b.selectSample('gh-multiple-boundary');
  b.mode(['sub'],'window');await tick();
  assert.equal(b.opened.length,1);assert.match(b.opened[0].location.href,/gh-child=/);
  const child=boot({query:new URL(b.opened[0].location.href).search,store:b.store});await tick();
  assert.match(child.el('#gh-context').textContent,/Child: sub/);
  assert.equal((child.el('#canvas').innerHTML.match(/data-gh-external=/g)||[]).length,6);
  child.el('#gh-external').checked=false;
  child.handlers.get('#gh-external:change')();
  assert.doesNotMatch(child.el('#canvas').innerHTML,/data-gh-external=/);
  assert.equal(b.el('#gh-external').checked,true);
  child.editor.destroy();b.editor.destroy();
});
test('inactive Activity editor does not handle GH shortcuts',()=>{
  const b=boot({active:false});b.selectSample('gh-nested');
  b.windowHandlers.get('keydown')({key:'3',preventDefault(){throw Error('inactive listener intercepted key');}});
  assert.match(b.el('#canvas').innerHTML,/data-gh-mode="collapsed"/);b.editor.destroy();
});

test('dragging a nested node edits child-local geometry and undo restores it',async()=>{
  const b=boot();b.selectSample('gh-sequential');b.mode(['sub'],'normal');
  b.toolbar('save');await tick();
  const before=b.store.get('gh-sequential');
  const target={closest(sel){return sel==='[data-gh-node-path]'?{dataset:{ghNodePath:'["sub","validate"]'}}:null;}};
  b.handlers.get('#canvas:pointerdown')({button:0,clientX:500,clientY:300,pointerId:1,target});
  b.handlers.get('#canvas:pointermove')({clientX:540,clientY:340});
  b.handlers.get('#canvas:pointerup')({});
  b.toolbar('save');await tick();
  const moved=b.store.get('gh-sequential');assert.notEqual(moved.meta.hierarchy.activities.sub.nodes[0].x,before.meta.hierarchy.activities.sub.nodes[0].x);
  equal(moved.nodes,before.nodes);
  b.toolbar('undo');b.toolbar('save');await tick();
  equal(b.store.get('gh-sequential').meta.hierarchy.activities.sub.nodes,before.meta.hierarchy.activities.sub.nodes);
  b.editor.destroy();
});
test('parent save after a child-window save does not overwrite unrelated child edits',async()=>{
  const b=boot();b.selectSample('gh-sequential');b.mode(['sub'],'window');await tick();
  const saved=plain(b.store.get('gh-sequential'));
  const changed=H.prepare(saved).doc;M.moveNode(H.library(changed).sub,'validate',170,120);
  b.store.set('gh-sequential',H.serialize(changed));
  b.mode(['sub'],'faded');b.toolbar('save');await tick();
  const merged=b.store.get('gh-sequential');
  assert.equal(merged.meta.hierarchy.activities.sub.nodes[0].x,170);
  assert.equal(merged.meta.hierarchyView.modes['["sub"]'],'faded');
  b.editor.destroy();
});
