// G/H presentation layer. Geometry and membership belong to the editor, never to a window.
window.ActivityNavigation = function ({svg,state,HU,render,toast}) {
  const M=window.ActivityModel, UML=window.ActivityUML;
  const identity={x:0,y:0,k:1};
  const point=(t,p)=>({x:t.x+p.x*t.k,y:t.y+p.y*t.k});
  const box=(t,g)=>({...point(t,g),width:g.width*t.k,height:g.height*t.k});
  const transform=t=>'translate('+t.x+' '+t.y+') scale('+t.k+')';
  const modes=['normal','collapsed','faded','hidden','compact'];
  const labels=['Restore Normal Display','Collapse Subactivity','Fade Contents','Hide Contents','Expand Compactly'];
  const blank=()=>({choices:new Map(),offsets:new Map(),level:null,external:true});
  let main=blank(), children=new Map(), changed=false;
  const windows=new Set();
  const camera=v=>v && [v.x,v.y,v.k].every(Number.isFinite) && v.k>0 ? {x:v.x,y:v.y,k:v.k}:null;
  function read(s) {
    const v=blank();
    for(const [id,m] of Object.entries(s?.modes||{})) if(modes.includes(m))v.choices.set(id,m);
    for(const [id,p] of Object.entries(s?.offsets||{})) if(Number.isFinite(p?.x)&&Number.isFinite(p?.y))v.offsets.set(id,{x:p.x,y:p.y});
    v.level=[1,2,3].includes(s?.level)?s.level:null;
    v.external=s?.external!==false;
    v.camera=camera(s?.camera);
    return v;
  }
  const write=v=>({modes:Object.fromEntries(v.choices),offsets:Object.fromEntries(v.offsets),level:v.level,external:v.external,camera:camera(v.camera)});
  function load(doc) {
    for(const w of windows) if(!w.closed) w.close();
    windows.clear();
    const saved=doc.meta?.navigationGH;
    changed=!!saved;
    main=read(saved);
    children=new Map(Object.entries(saved?.windows||{}).map(([id,v])=>[id,read(v)]));
    return main.camera;
  }
  function save(snapshot,project) {
    if(!changed||!snapshot.hierarchies?.length)return;
    // Named views already own their camera and expansion. Duplicating these
    // in a drawing creates a spurious new revision on every camera change.
    if(project && !main.choices.size && !main.offsets.size && !children.size){
      delete snapshot.meta.navigationGH;
      return;
    }
    snapshot.meta.navigationGH={...write(main),camera:project?null:camera(state.view),
      ...(project?{}:{display:HU.captureView()}),
      windows:Object.fromEntries([...children].map(([id,v])=>[id,write(v)]))};
  }
  function depth(v,n,root) {
    changed=true;
    v.level=n;
    const all=state.doc.hierarchies||[];
    v.choices.clear();
    for(const h of all) {
      let level=1,p=h.parentId;
      while(p && p!==root){level++;p=all.find(x=>x.id===p)?.parentId;}
      if(!root || p===root)v.choices.set(h.id,level<n?'compact':'collapsed');
    }
  }
  const key=e=>!e.altKey&&!e.ctrlKey&&!e.metaKey&&!e.shiftKey&&/^[123]$/.test(e.key);
  function element(host,name,attrs,text) {
    const el=host.ownerDocument.createElementNS('http://www.w3.org/2000/svg',name);
    for(const [k,val] of Object.entries(attrs))el.setAttribute(k,val);
    if(text!=null)el.textContent=text;
    host.append(el);
    return el;
  }
  function decorate(canvas,frames,v,collapsed=[],root=null) {
    if(!frames.length)return;
    const doc=state.doc,scope=frames.find(h=>h.id===root);
    const inside=id=>!scope||scope.memberNodes.includes(id);
    const layer=canvas.querySelector('.hierarchies');
    const items=new Map(), owners=new Map(), parent=new Map(frames.map(h=>[h.id,h]));
    const hidden=t=>t && ['hidden','collapsed'].includes(t.mode);
    function visit(h,t=identity,dim=false,blocked=false) {
      const g=h.geometry;
      const mode=h.id===root?'normal':collapsed.includes(h.id)?'collapsed':v.choices.get(h.id)||'normal';
      const k=mode==='compact'?Math.min(.72,230/g.width,150/g.height):1;
      const cx=g.x+g.width/2,cy=g.y+g.height/2;
      const tx={x:t.x+t.k*cx*(1-k),y:t.y+t.k*cy*(1-k),k:t.k*k};
      const reduced=mode==='collapsed';
      const offset=v.offsets.get(h.id)||identity;
      const b=box(tx,reduced?{x:cx-63+offset.x,y:cy-23+offset.y,width:126,height:46}:g);
      const item={h,mode,b,tx,blocked,dim:dim||mode==='faded'};
      items.set(h.id,item);
      if(!blocked)for(const id of h.memberNodes)owners.set(id,item);
      for(const child of frames) if(child.parentId===h.id)visit(child,tx,item.dim,blocked||hidden(item));
    }
    for(const h of frames)if(!parent.has(h.parentId))visit(h);
    for(const el of canvas.querySelectorAll('.hierarchy-frame,.hierarchy-hit')) {
      const a=items.get(el.dataset.hierarchy||el.dataset.id);
      if(!a||a.blocked){el.remove();continue;}
      el.dataset.mode=a.mode;
      el.dataset.localScale=a.tx.k;
      for(const [k,val] of Object.entries(a.b))el.setAttribute(k,val);
      if(el.classList.contains('hierarchy-hit')){
        if(hidden(a))el.style.pointerEvents='all';
        continue;
      }
      if(['collapsed','hidden','faded'].includes(a.mode))el.style.strokeDasharray='none';
      if(a.mode==='collapsed')el.style.strokeWidth=4;
      if(hidden(a)) {
        el.style.fill='white';
        const label=element(layer,'text',{x:a.b.x+a.b.width/2,y:a.b.y+a.b.height/2+4,
          'font-size':Math.min(13,a.b.width/Math.max(5,hName(a).length)*1.5),'text-anchor':'middle',
          class:'hierarchy-collapsed-label',fill:'#163650'},hName(a));
        label.style.pointerEvents='none';
      }
    }
    function hName(a){return a.h.name||a.h.id;}
    for(const el of canvas.querySelectorAll('[data-layer=nodes]>g[data-id],.node-hit')) {
      const id=el.dataset.id,a=owners.get(id);
      if(!inside(id)||hidden(a)){el.remove();continue;}
      if(!a)continue;
      if(a.dim)el.style.opacity='.2';
      if(a.tx.k!==1){
        el.setAttribute('transform',transform(a.tx));
        if(el.matches('.node-hit'))el.style.pointerEvents='none';
      }
    }
    if([...items.values()].some(a=>a.mode!=='normal'))canvas.querySelectorAll('.overlay .member-box').forEach(el=>el.remove());
    const paths=new Map([...canvas.querySelectorAll('[data-layer=edges] [data-edge]')].map(el=>[el.dataset.edge,el]));
    const edges=canvas.querySelector('[data-layer=edges]');
    const markers=canvas.querySelector('marker')?.id;
    let nIn=0,nOut=0;
    const counts=new Map(),byEdge=new Map();
    for(const el of canvas.querySelectorAll('.edge-hit,[data-label-edge],[data-guard-edge],[data-guard-leader]')) {
      const id=el.dataset.id||el.dataset.labelEdge||el.dataset.guardEdge||el.dataset.guardLeader;
      if(!byEdge.has(id))byEdge.set(id,[]);
      byEdge.get(id).push(el);
    }
    for(const edge of doc.edges) {
      const a=owners.get(edge.from),b=owners.get(edge.to),s=inside(edge.from),t=inside(edge.to);
      const path=paths.get(edge.id);
      const hits=byEdge.get(edge.id)||[];
      if(!s&&!t||s!==t&&!v.external||a===b&&hidden(a)){
        path?.remove(); hits.forEach(el=>el.remove());continue;
      }
      if(a===b && s===t) {
        if(a)for(const el of [path,...hits].filter(Boolean)){
          if(a.dim)el.style.opacity='.2';
          if(a.tx.k!==1)el.setAttribute('transform',transform(a.tx));
        }
        continue;
      }
      if(!hidden(a)&&!hidden(b)&&s===t&&(a?.tx.k||1)===1&&(b?.tx.k||1)===1)continue;
      const pts=M.edgePoints(doc,edge);
      if(pts.length<2)continue;
      const object=/object|data/i.test(edge.kind||edge.type);
      const kind=object?'object':'control';
      function end(item,id,p,inScope,input) {
        if(!inScope) {
          const g=scope.geometry;
          const x=input?g.x-190:g.x+g.width+30,y=g.y+30+58*(input?nIn++:nOut++);
          const group=element(layer,'g',{'data-external':id,'data-original-edge':edge.id,'data-flow':kind,'data-parent':scope.parentId||'root','data-direction':input?'in':'out'});
          element(group,'rect',{x,y:y-21,width:160,height:42,rx:object?0:12,fill:'#eef6ff',stroke:'#416988'});
          const name=doc.nodes.find(n=>n.id===id)?.label||id;
          element(group,'text',{x:x+8,y:y-4,'font-size':12},name);
          element(group,'text',{x:x+8,y:y+12,'font-size':11},kind+' · '+edge.id+' '+(edge.label||''));
          return {x:x+(input?160:0),y};
        }
        if(!hidden(item))return point(item?.tx||identity,p);
        const g=item.b, key=item.h.id+input;
        const offset=counts.get(key)||0;counts.set(key,offset+1);
        const other=input?pts.at(-1):pts[0];
        const dx=other.x-g.x-g.width/2,dy=other.y-g.y-g.height/2;
        if(Math.abs(dy)>Math.abs(dx))return {x:g.x+g.width*(.5+.4*offset/(1+offset)),y:g.y+(dy<0?0:g.height)};
        const left=dx<0;
        return {x:g.x+(left?0:g.width),y:g.y+g.height*(.5+(offset%2?1:-1)*(.42- .42/(1+Math.ceil(offset/2))))};
      }
      const from=end(a,edge.from,pts[0],s,true),to=end(b,edge.to,pts.at(-1),t,false);
      const line=path||element(edges,'path',{'data-edge':edge.id,fill:'none','stroke-width':1.7,'marker-end':'url(#'+markers+')'});
      Object.assign(line.dataset,{source:edge.from,target:edge.to,flow:kind});
      line.style.stroke=object?'#086895':'#253648';
      const mid=(from.x+to.x)/2;
      const middleY=(from.y+to.y)/2;
      const route=Math.abs(from.y-to.y)>Math.abs(from.x-to.x)
        ?' V '+middleY+' H '+to.x+' V '+to.y:' H '+mid+' V '+to.y+' H '+to.x;
      line.setAttribute('d','M '+from.x+' '+from.y+route);
      hits.forEach(el=>el.remove());
      element(layer,'text',{x:mid+4,y:(from.y+to.y)/2-4,'font-size':10,fill:line.style.stroke},[object?'«object»':'',edge.label||edge.name].filter(Boolean).join(' '));
    }
  }
  function child(root) {
    const w=window.open('','_blank','popup,width=1100,height=780');
    if(!w){toast('Allow popups to open a subactivity');return;}
    windows.add(w);
    const owner=state.documentId,d=w.document;
    const v=read(write(children.get(root)||blank()));
    changed=true;
    d.title='Activity · '+root;
    d.body.style='margin:0;font:14px sans-serif';
    d.body.innerHTML='<header style="padding:10px;background:#ebf1f7"><strong></strong> <button>Refresh</button> <label><input type="checkbox">Show External Connections</label> <select><option>All levels</option><option>1</option><option>2</option><option>3</option></select> <button>Fit</button></header><svg tabindex="0" style="width:100%;height:calc(100vh - 46px);touch-action:none"></svg>';
    const canvas=d.querySelector('svg'),toggle=d.querySelector('input'),levels=d.querySelector('select');
    toggle.checked=v.external;levels.selectedIndex=v.level||0;
    const active=()=>owner===state.documentId&&!w.closed;
    const apply=()=>{
      const vp=canvas.querySelector('#vp');
      if(vp&&v.camera)vp.setAttribute('transform',transform(v.camera));
      if(active())children.set(root,v);
    };
    function draw() {
      const doc=state.doc,scope=doc.hierarchies?.find(h=>h.id===root);
      if(!active()||!scope){canvas.replaceChildren();return;}
      d.querySelector('strong').textContent=scope.name||root;
      const all=HU.frames(doc), ids=new Set([root]);
      for(let i=0;i<all.length;i++)for(const h of all)if(ids.has(h.parentId))ids.add(h.id);
      const frames=all.filter(h=>ids.has(h.id));
      const shown={...doc,nodes:doc.nodes.filter(n=>scope.memberNodes.includes(n.id)),edges:doc.edges.filter(e=>scope.memberNodes.includes(e.from)&&scope.memberNodes.includes(e.to)),notes:doc.notes.filter(n=>scope.memberNodes.includes(n.attachTo)),regions:doc.regions.filter(r=>UML.regionBox({ ...doc,nodes:doc.nodes.filter(n=>scope.memberNodes.includes(n.id)) },r))};
      canvas.innerHTML='<g id="vp"><g class="drawing">'+UML.drawingMarkup(UML.toPadModel(shown,e=>M.edgePoints(shown,e)))+'</g><g class="hierarchies">'+HU.frameMarkup(frames,true)+'</g>'+HU.hitMarkup(frames)+'</g>';
      for(const hit of canvas.querySelectorAll('.hierarchy-hit'))hit.style='stroke:transparent;stroke-width:12;fill:none;pointer-events:stroke;cursor:pointer';
      decorate(canvas,frames,v,[],root);
      if(!v.camera) {
        const g=canvas.querySelector('#vp').getBBox(),k=Math.min(2,(canvas.clientWidth-48)/g.width,(canvas.clientHeight-48)/g.height);
        v.camera={k,x:24-g.x*k,y:24-g.y*k};
      }
      apply();
    }
    function zoom(f,x=canvas.clientWidth/2,y=canvas.clientHeight/2) {
      const c=v.camera,k=Math.min(128,Math.max(.04,c.k*f));
      v.camera={x:x-(x-c.x)*k/c.k,y:y-(y-c.y)*k/c.k,k};apply();
    }
    d.querySelector('button').onclick=draw;
    d.querySelectorAll('button')[1].onclick=()=>{v.camera=null;draw()};
    toggle.onchange=()=>{v.external=toggle.checked;draw()};
    levels.onchange=()=>{depth(v,levels.selectedIndex,root);draw()};
    canvas.onwheel=e=>{e.preventDefault();zoom(Math.exp(-e.deltaY*.0015),e.offsetX,e.offsetY)};
    let drag;
    canvas.onpointerdown=e=>{if(e.button===0){canvas.setPointerCapture(e.pointerId);drag=[e.clientX,e.clientY];}};
    canvas.onpointermove=e=>{if(drag){v.camera.x+=e.clientX-drag[0];v.camera.y+=e.clientY-drag[1];drag=[e.clientX,e.clientY];apply()}};
    canvas.onpointerup=canvas.onpointercancel=()=>{drag=null};
    canvas.onkeydown=e=>{
      if(key(e)){levels.selectedIndex=+e.key;levels.onchange()}
      if(e.ctrlKey&&['+','=','-'].includes(e.key)){e.preventDefault();zoom(e.key==='-'?.8:1.25)}
    };
    d.addEventListener('pointerdown',()=>d.querySelector('aside')?.remove());
    canvas.oncontextmenu=e=>{
      e.preventDefault();
      const id=e.target.closest('.hierarchy-hit')?.dataset.id;
      if(!id||id===root)return;
      const menu=d.createElement('aside');d.body.append(menu);
      menu.style='position:fixed;display:grid;left:'+Math.min(e.clientX,w.innerWidth-208)+'px;top:'+Math.min(e.clientY,w.innerHeight-200)+'px';
      menu.onpointerdown=e=>e.stopPropagation();
      [...labels,'Open in New Window'].forEach((label,i)=>{
        const btn=d.createElement('button');menu.append(btn);btn.textContent=label;
        btn.onclick=()=>{menu.remove();if(modes[i]){v.choices.set(id,modes[i]);draw()}else child(id)};
      });
    };
    w.addEventListener('pagehide',()=>windows.delete(w));
    draw();
  }
  return {
    load,save,
    menu:id=>[...labels.map((label,i)=>[label,'gh-'+modes[i],id]).filter((_,i)=>i!==1),['Open in New Window','gh-window',id]],
    run(cmd,id) {
      if(cmd==='gh-window'){child(id);return;}
      changed=true;
      const m=cmd.slice(3);
      main.choices.set(id,m);
      const p=HU.project(state.doc);
      if(p?.collapsedIds.includes(id))HU.changeView({kind:'toggle',id});
      render();
    },
    reset(){main.choices.clear();main.level=null},
    startDrag(id,p) {
      const hit=[...svg.querySelectorAll('.hierarchy-hit')].find(el=>el.dataset.id===id);
      if(hit?.dataset.mode==='collapsed')state.drag={type:'collapsed',id,start:p,scale:Number(hit.dataset.localScale),origin:main.offsets.get(id)||identity};
    },
    drag(d,p) {
      main.offsets.set(d.id,{x:d.origin.x+(p.x-d.start.x)/d.scale,y:d.origin.y+(p.y-d.start.y)/d.scale});
      changed=true;
    },
    collapsed:id=>main.choices.get(id)==='collapsed',
    toggling(id){
      changed=true;
      if(main.choices.get(id)==='collapsed'){main.choices.set(id,'normal');render();return true;}
      main.choices.delete(id);
      return false;
    },
    active:()=>main.choices.size>0,
    mark(){if(state.doc?.hierarchies?.length)changed=true},
    keyboard(e) {
      if(!key(e)||!state.doc?.hierarchies?.length)return false;
      const root=HU.project(state.doc)?.currentId;
      HU.restoreView({rootId:root,depth:null,expansion:{}});
      depth(main,+e.key,root);
      render();return true;
    },
    paint(frames,view) {
      if(HU.active()||!frames.length)return;
      if(!main.choices.size&&!view?.collapsedIds.length)return;
      svg.querySelectorAll('.hierarchy-collapsed-label').forEach(el=>el.remove());
      decorate(svg,frames,main,view?.collapsedIds);
    },
    destroy(){for(const w of windows)if(!w.closed)w.close()}
  };
};
