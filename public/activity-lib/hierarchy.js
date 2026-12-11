/* Hierarchy navigation: model definitions remain unchanged by display operations.
 * A document has a normal root graph and meta.hierarchy.activities (ID -> graph).
 * A hierarchical action references a definition with subactivityId.
 * Parent edges retain from/to and optional sourceEndpoint/targetEndpoint records.
 */
(function(root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./model.js'), require('./layout-engine.js'));
  else root.ActivityHierarchy = factory(root.ActivityModel, root.ActivityLayout);
}(typeof self !== 'undefined' ? self : this, function(M, AL) {
  'use strict';
  const MODES = ['normal','collapsed','faded','hidden','compact'];
  const clone = x => JSON.parse(JSON.stringify(x));
  const own = (o,k) => o && Object.prototype.hasOwnProperty.call(o,k);
  const library = root => root.meta?.hierarchy?.activities || {};
  const rootId = root => root.meta?.hierarchy?.rootId || 'root';
  const childId = (root,n) => n && n.subactivityId != null && own(library(root),String(n.subactivityId)) ? String(n.subactivityId) : null;
  const key = (path,id) => JSON.stringify([...path,String(id)]);
  const getMode = (view,path,id) => MODES.includes(view.modes[key(path,id)]) ? view.modes[key(path,id)] : 'collapsed';
  function newView(saved={}) {
    saved=saved || {};
    return { depth: [1,2,3].includes(saved.depth) ? saved.depth : 1,
      modes: {...(saved.modes || {})}, external: saved.external !== false,
      viewport: saved.viewport && ['x','y','k'].every(k=>Number.isFinite(saved.viewport[k])) && saved.viewport.k>0 ? {...saved.viewport} : null };
  }
  function graphAt(root,path) {
    let graph=root;
    for (const id of path) {
      const child=childId(root, M.nodeById(graph,id));
      if (!child) return null;
      graph=library(root)[child];
    }
    return graph;
  }
  function prepare(input, options) {
    const result=M.prepare(input,options), r=result.doc;
    const src=r.meta.hierarchy;
    if (!src) return result;
    if (!src.activities || typeof src.activities !== 'object' || Array.isArray(src.activities)) throw Error('meta.hierarchy.activities must be an ID-to-graph object');
    if(result.warnings.some(s=>/was dropped|Duplicate node id/i.test(s))) throw Error("Invalid hierarchy graph: "+result.warnings.join("; "));
    const activities=Object.create(null);
    for(const [id,g] of Object.entries(src.activities)) {
      if(id===rootId(r)) throw Error('Duplicate root activity ID: '+id);
      const child=M.prepare(g,options);
      if(child.warnings.some(s=>/was dropped|Duplicate node id/i.test(s))) throw Error("Invalid child graph "+id+": "+child.warnings.join("; "));
      activities[id]=child.doc;
      result.warnings.push(...child.warnings.map(s=>id+': '+s));
    }
    r.meta.hierarchy={...src,rootId:rootId(r),activities};
    validate(r);
    // Allocate full-size geometry once. Subsequent display toggles never
    // recompute it, even when descendant modes change.
    for(const graph of [r,...Object.values(activities)]) for(const n of graph.nodes) if(childId(r,n) && !n.expandedGeometry) n.expandedGeometry=fullSize(r,n);
    return result;
  }
  function validate(root) {
    const graphs=[root,...Object.values(library(root))];
    for (const g of graphs) {
      for (const n of g.nodes) if(n.subactivityId!=null && !childId(root,n)) throw Error('Unknown subactivity: '+n.subactivityId);
      for (const e of g.edges) for(const [side,nodeId] of [['source',e.from],['target',e.to]]) {
        const endpoint=e[side+'Endpoint'];
        if(!endpoint) continue;
        const id=childId(root,M.nodeById(g,nodeId));
        if(!id || String(endpoint.activityId)!==id || !M.nodeById(library(root)[id],String(endpoint.nodeId))) throw Error('Invalid boundary endpoint: '+e.id+' '+side);
      }
    }
    const visiting=new Set(), finished=new Set();
    function visit(g,id) {
      if(visiting.has(id)) throw Error('Cyclic hierarchy: '+id);
      if(finished.has(id)) return;
      visiting.add(id);
      for(const n of g.nodes) {const cid=childId(root,n); if(cid) visit(library(root)[cid],cid);}
      visiting.delete(id); finished.add(id);
    }
    visit(root,rootId(root));
    for(const [id,g] of Object.entries(library(root))) visit(g,id);
  }
  function serialize(root) {
    validate(root);
    const result=M.serialize(root);
    if(result.meta.hierarchy) for(const [id,g] of Object.entries(library(root))) result.meta.hierarchy.activities[id]=M.serialize(g);
    return result;
  }
  function mergeSaved(base,edited,latest,{childView=false}={}) {
    if(!base || !latest) return edited;
    const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
    const graphOnly=g=>{const copy=clone(g); if(copy.meta){for(const k of ['hierarchy','hierarchyView','savedAt','layoutState','importedManual','autoMetrics','naiveMetrics','lastAutoLayout'])delete copy.meta[k];} return copy;};
    const rootChanged=!same(graphOnly(base),graphOnly(edited));
    const result=clone(rootChanged?edited:latest);
    if(edited.meta?.hierarchy || latest.meta?.hierarchy) {
      const graphs=Object.create(null), original=library(base), now=library(edited), remote=library(latest);
      for(const id of new Set([...Object.keys(now),...Object.keys(remote)])) {
        if(!own(now,id)) {if(!own(original,id))graphs[id]=clone(remote[id]);continue;}
        const changed=!own(original,id)||!same(graphOnly(original[id]),graphOnly(now[id]));
        graphs[id]=clone(changed||!own(remote,id)?now[id]:remote[id]);
      }
      result.meta.hierarchy={...(latest.meta.hierarchy||edited.meta.hierarchy),activities:graphs};
    }
    if(!childView && edited.meta?.hierarchyView) result.meta.hierarchyView=clone(edited.meta.hierarchyView);
    else if(latest.meta?.hierarchyView) result.meta.hierarchyView=clone(latest.meta.hierarchyView);
    return result;
  }
  function setDepth(root,view,path,depth) {
    view.depth=depth;
    function visit(g,p,level) {
      for(const n of g.nodes) {
        const cid=childId(root,n);
        if(!cid) continue;
        view.modes[key(p,n.id)]=level<depth?'compact':'collapsed';
        visit(library(root)[cid],[...p,n.id],level+1);
      }
    }
    const g=graphAt(root,path); if(g) visit(g,path,1);
  }
  const edgeKind=e=>String(e.kind || e.flowKind || e.type || 'control').toLowerCase().replace(/[\s_-]/g,'').includes('object')?'object':'control';
  function bounds(nodes,edges,doc) {
    const xs=[0], ys=[0];
    for(const n of nodes) {xs.push(n.x,n.x+n.width);ys.push(n.y,n.y+n.height);}
    for(const e of edges) for(const p of M.edgePoints(doc,e)) {xs.push(p.x);ys.push(p.y);}
    return {x:Math.min(...xs),y:Math.min(...ys),width:Math.max(1,Math.max(...xs)-Math.min(...xs)),height:Math.max(1,Math.max(...ys)-Math.min(...ys))};
  }
  function fullSize(root,n) {
    if(n.expandedGeometry && Number.isFinite(n.expandedGeometry.width) && Number.isFinite(n.expandedGeometry.height) && n.expandedGeometry.width>=50 && n.expandedGeometry.height>=54) return {width:n.expandedGeometry.width,height:n.expandedGeometry.height};
    const g=library(root)[childId(root,n)];
    const {width,height}=bounds(g.nodes,g.edges,g);
    return {width:Math.max(n.width+36,width+40),height:Math.max(n.height+40,height+40)};
  }
  function visualBox(root,n,mode) {
    if(mode==='collapsed') return {...n};
    const size=mode==='compact'?{width:Math.max(150,n.width),height:Math.max(100,n.height)}:fullSize(root,n);
    return {...n, ...size, x:n.x+(n.width-size.width)/2, y:n.y+(n.height-size.height)/2};
  }
  // Each occurrence gets its own scene and transform, not a flattened model.
  function scene(root,view,path=[]) {
    const graph=graphAt(root,path); if(!graph) throw Error('Unknown activity path');
    const children=new Map();
    const nodes=graph.nodes.map(n=>{
      if(!childId(root,n)) return n;
      const mode=getMode(view,path,n.id), box=visualBox(root,n,mode);
      const entry={node:n,box,mode,path:[...path,n.id],child:null,transform:null};
      if(mode!=='collapsed' && mode!=='hidden') {
        entry.child=scene(root,view,entry.path);
        const b=entry.child.bounds, margin=14, title=26;
        const k=Math.min(1,(box.width-2*margin)/b.width,(box.height-title-margin)/b.height);
        entry.transform={k:Math.max(.001,k),x:box.x+(box.width-b.width*k)/2-b.x*k,y:box.y+title+(box.height-title-margin-b.height*k)/2-b.y*k};
      }
      children.set(n.id,entry);
      return box;
    });
    const projected={...graph,nodes};
    return {graph,projected,children,path,bounds:bounds(nodes,graph.edges,projected)};
  }
  function transformPoint(t,p) {return {x:t.x+t.k*p.x,y:t.y+t.k*p.y};}
  // Visually connect the original parent route to the actual interior endpoint.
  function continuations(s,entry) {
    if(!entry.child) return [];
    const links=[];
    for(const e of s.graph.edges) for(const [side,nodeId] of [['source',e.from],['target',e.to]]) {
      const endpoint=e[side+'Endpoint'];
      if(nodeId!==entry.node.id || !endpoint) continue;
      const node=M.nodeById(entry.child.projected,String(endpoint.nodeId));
      if(!node) continue;
      const points=M.edgePoints(s.projected,e);
      if(!points.length) continue;
      const outer=side==='source'?points[0]:points[points.length-1];
      const inner=transformPoint(entry.transform, AL.portPoint(node,endpoint.port || {side:side==='source'?'bottom':'top',ratio:.5},entry.child.graph.meta.shapeMode || 'uml'));
      links.push({edge:e,side,outer,inner,points:side==='source'?[inner,{x:inner.x,y:outer.y},outer]:[outer,{x:inner.x,y:outer.y},inner]});
    }
    return links;
  }
  function externalConnections(root,path) {
    if(!path.length) return [];
    const parent=graphAt(root,path.slice(0,-1)), nodeId=path[path.length-1];
    return parent.edges.flatMap(e=>{
      const out=[];
      for(const [side,here,there] of [['target',e.to,e.from],['source',e.from,e.to]]) if(here===nodeId) {
        const other=M.nodeById(parent,there);
        out.push({edge:e,side,externalNode:other,endpoint:e[side+'Endpoint'] || null,parentPath:path.slice(0,-1)});
      }
      return out;
    });
  }
  return {MODES,library,rootId,childId,key,getMode,newView,graphAt,prepare,serialize,validate,mergeSaved,setDepth,edgeKind,visualBox,scene,continuations,externalConnections,transformPoint};
}));
