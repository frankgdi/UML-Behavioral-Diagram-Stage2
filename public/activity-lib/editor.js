/*
 * Interactive Activity Diagram editor (SVG, no dependencies).
 * All document changes go through ActivityModel; this file is UI only.
 * Adapted for Stage 2 unified SPA via window.mountActivityEditor(rootEl, options).
 */
'use strict';
window.mountActivityEditor = function mountActivityEditor(rootEl, options) {
  const opts = options || {};
  const isActive = typeof opts.isActive === 'function' ? opts.isActive : () => true;
  const AL = window.ActivityLayout, M = window.ActivityModel, SAMPLES = window.ActivitySamples, ST = window.ActivityStorage;
  const UML = window.ActivityUML;
  const GH = window.ActivityHierarchy, GHS = window.ActivityHierarchySamples;
  // UML node kinds (PrettyAD symbols) with their names in the editor
  const TYPES = [
    ['action', '動作 Action'], ['call', '呼叫行為 CallBehaviorAction'], ['accept', '接收事件 AcceptEventAction'],
    ['acceptTime', '時間事件 AcceptTimeEvent'], ['send', '送出訊號 SendSignalAction'], ['raise', '拋出例外 RaiseException'],
    ['object', '物件 Object node'], ['centralBuffer', '中央緩衝 «centralBuffer»'], ['dataStore', '資料儲存 «datastore»'],
    ['initial', '起始 Initial'], ['activityFinal', '活動結束 Activity final'], ['flowFinal', '流程結束 Flow final'],
    ['connector', '連接點 Connector'], ['decision', '決策 Decision'], ['merge', '合併 Merge'], ['fork', '分叉 Fork'], ['join', '匯合 Join'],
  ];
  const TYPE_NAME = Object.fromEntries(TYPES);
  const OBJECT_KINDS = ['object', 'centralBuffer', 'dataStore'];
  const EDGE_KIND_NAMES = [['control', '控制流 Control flow'], ['object', '物件流 Object flow'], ['interrupt', '中斷 Interrupting edge'], ['exception', '例外處理 Exception handler']];
  const HEADER = AL.DEFAULTS.laneHeaderHeight;
  const $ = sel => rootEl.querySelector(sel);
  const $$ = sel => rootEl.querySelectorAll(sel);
  const svg = $('#canvas');
  let destroyed = false;
  let rootDoc = null, activityPath = [], ghView = GH.newView(), savedBase = null;
  let hasFitted = false;
  const isHierarchical = () => !!rootDoc?.meta?.hierarchy;
  const childStorageKey = () => 'gh:view:' + state.name + ':' + JSON.stringify(activityPath);
  function syncRoot() {
    if (!activityPath.length) rootDoc = state.doc;
    else {
      const parent = GH.graphAt(rootDoc, activityPath.slice(0,-1));
      const id = GH.childId(rootDoc, M.nodeById(parent, activityPath.at(-1)));
      if (id) GH.library(rootDoc)[id] = state.doc;
    }
  }
  function persistView() {
    if (!isHierarchical()) return;
    ghView.viewport = {...state.view};
    if (!activityPath.length) rootDoc.meta.hierarchyView = JSON.parse(JSON.stringify(ghView));
    else try { sessionStorage.setItem(childStorageKey(), JSON.stringify(ghView)); } catch {}
  }
  function prepareShared() {
    syncRoot();
    persistView();
    return GH.serialize(rootDoc);
  }
  function updateGHControls() {
    $('#gh-controls').hidden = !isHierarchical();
    $('#gh-external-option').hidden = !activityPath.length;
    $('#gh-depth').value = String(ghView.depth);
    $('#gh-external').checked = ghView.external;
    $('#gh-context').textContent = activityPath.length ? 'Child: ' + activityPath.join(' / ') : 'Root';
  }

  const state = {
    doc: null, name: 'untitled',
    sel: null,               // {kind: 'node'|'edge'|'lane'|'region'|'note', id}
    mode: 'select',          // 'select' | 'addNode' | 'connect'
    connectFrom: null,
    view: { x: 30, y: 20, k: 1 },
    undo: [], redo: [], dirty: false,
    drag: null, hover: null, lastDown: null,
  };

  // ------------------------------------------------------------ utils --
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const r1 = v => Math.round(v * 10) / 10;
  const snapshot = () => {syncRoot(); return JSON.stringify(isHierarchical()?rootDoc:state.doc);};
  function restoreSnapshot(text) {
    const parsed=JSON.parse(text);
    if(isHierarchical()) {rootDoc=parsed; state.doc=GH.graphAt(rootDoc,activityPath)||rootDoc;}
    else state.doc=parsed;
  }
  let toastTimer = 0;
  function toast(msg, ms) {
    const t = $('#toast');
    t.textContent = msg; t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), ms || 3200);
  }
  function selected(kind, id) { return state.sel && state.sel.kind === kind && state.sel.id === id; }
  function select(kind, id) {
    const next = kind ? { kind, id } : null;
    const changed = JSON.stringify(next) !== JSON.stringify(state.sel);
    state.sel = next;
    if (changed) renderProps();
  }

  // -------------------------------------------------------- undo / commit --
  function commit(before, opts) {
    if (before === snapshot()) return;
    state.undo.push(before);
    if (state.undo.length > 150) state.undo.shift();
    state.redo = [];
    state.dirty = true;
    if (!(opts && opts.keepState)) state.doc.meta.layoutState = 'modified';
    afterChange();
  }
  function mutate(fn, opts) {
    const before = snapshot();
    const res = fn();
    commit(before, opts);
    return res;
  }
  function undo() {
    if (!state.undo.length) return;
    state.redo.push(snapshot());
    restoreSnapshot(state.undo.pop());
    state.dirty = true;
    validateSelection(); afterChange(); renderProps();
  }
  function redo() {
    if (!state.redo.length) return;
    state.undo.push(snapshot());
    restoreSnapshot(state.redo.pop());
    state.dirty = true;
    validateSelection(); afterChange(); renderProps();
  }
  function validateSelection() {
    const s = state.sel;
    if (!s) return;
    const list = { node: state.doc.nodes, edge: state.doc.edges, lane: state.doc.lanes, region: state.doc.regions || [], note: state.doc.notes || [] }[s.kind] || [];
    if (!list.some(o => o.id === s.id)) state.sel = null;
  }
  function afterChange() {
    M.syncLanes(state.doc);
    syncRoot();
    requestRender();
    scheduleMetrics();
    updateStatus();
    refreshPropsValues();
  }

  // ------------------------------------------------------------ render --
  let renderQueued = false;
  function requestRender() {
    if (renderQueued) return;
    renderQueued = true;
    requestAnimationFrame(() => { renderQueued = false; render(); });
  }

  // Everything the user sees as the diagram is drawn by the PrettyAD renderer
  // (UML symbols, black on white). The editor adds an invisible hit layer on
  // top (so the symbols can be dragged and edited) and coloured overlays for
  // selection, handles and drop targets.
  function laneMarkup(doc) {
    const lanes = doc.lanes;
    const H = lanes.length ? lanes[0].height : 400;
    const d = state.drag;
    const implicit = M.isImplicit(doc);
    let dropLane = null;
    if (!implicit && d && d.type === 'node' && d.moved) {
      const n = M.nodeById(doc, d.id);
      if (n) dropLane = n.lane;
    }
    let s = '';
    lanes.forEach(l => {
      s += `<rect class="lane-body ${dropLane === l.id ? 'drop' : ''}" data-kind="lane-body" data-id="${esc(l.id)}" x="${l.x}" y="0" width="${l.width}" height="${H}"/>`;
    });
    return s;
  }
  function laneUiMarkup(doc) {
    if (M.isImplicit(doc)) return '';
    const lanes = doc.lanes;
    const H = lanes.length ? lanes[0].height : 400;
    const d = state.drag;
    let s = '';
    lanes.forEach((l, i) => {
      const sel = selected('lane', l.id);
      s += `<rect class="lane-header ${sel ? 'selected' : ''}" data-kind="lane-header" data-id="${esc(l.id)}" x="${l.x}" y="0" width="${l.width}" height="${HEADER}"><title>${esc(l.name)}：拖曳可改變泳道順序，雙擊改名</title></rect>`;
      if (i > 0) s += `<g class="lane-btn" data-kind="lane-left" data-id="${esc(l.id)}"><title>左移泳道</title><rect x="${l.x + 2}" y="4" width="18" height="22"/><text x="${l.x + 11}" y="19" text-anchor="middle">◀</text></g>`;
      if (i < lanes.length - 1) s += `<g class="lane-btn" data-kind="lane-right" data-id="${esc(l.id)}"><title>右移泳道</title><rect x="${l.x + l.width - 20}" y="4" width="18" height="22"/><text x="${l.x + l.width - 11}" y="19" text-anchor="middle">▶</text></g>`;
    });
    // resize handles last, so the next lane does not cover them
    lanes.forEach(l => {
      s += `<rect class="lane-resize" data-kind="lane-resize" data-id="${esc(l.id)}" x="${l.x + l.width - 4}" y="0" width="8" height="${H}"><title>拖曳調整泳道寬度</title></rect>`;
    });
    if (d && d.type === 'lane' && d.moved) {
      const l = M.laneById(doc, d.id);
      s += `<rect class="lane-ghost" x="${d.p.x - d.grabDx}" y="0" width="${l.width}" height="${H}"/>`;
      const ix = laneInsertX(d);
      s += `<line class="lane-insert" x1="${ix}" y1="0" x2="${ix}" y2="${H}"/>`;
    }
    return s;
  }

  const pathOf = pts => 'M' + pts.map(p => `${r1(p.x)} ${r1(p.y)}`).join(' L');

  function hitMarkup(doc) {
    let s = '';
    for (const r of doc.regions || []) {
      const b = UML.regionBox(doc, r);
      if (!b) continue;
      s += `<rect class="region-hit" data-kind="region" data-id="${esc(r.id)}" x="${r1(b.x)}" y="${r1(b.y)}" width="${r1(b.width)}" height="${r1(b.height)}" rx="14"><title>${r.kind === 'structured' ? '結構化節點' : '可中斷區域'}（點選邊框）</title></rect>`;
    }
    for (const e of doc.edges) {
      const pts = M.edgePoints(doc, e);
      if (pts.length < 2) continue;
      s += `<path class="edge-hit" data-kind="edge" data-id="${esc(e.id)}" d="${pathOf(pts)}"/>`;
    }
    for (const n of doc.nodes) {
      const bar = AL.shapeOf(n.type) === 'bar';
      const padX = bar && n.orientation === 'vertical' ? 7 : 3, padY = bar && n.orientation !== 'vertical' ? 7 : 3;
      s += `<rect class="node-hit" data-kind="node" data-id="${esc(n.id)}" x="${r1(n.x - padX)}" y="${r1(n.y - padY)}" width="${r1(n.width + 2 * padX)}" height="${r1(n.height + 2 * padY)}"><title>${esc((n.label || TYPE_NAME[n.type] || n.type))}</title></rect>`;
    }
    for (const q of doc.notes || []) {
      s += `<rect class="note-hit" data-kind="note" data-id="${esc(q.id)}" x="${r1(q.x)}" y="${r1(q.y)}" width="${r1(q.width)}" height="${r1(q.height)}"><title>註解</title></rect>`;
    }
    return s;
  }

  function overlayMarkup(doc) {
    let s = '';
    const d = state.drag;
    const sel = state.sel;
    const box = (b, cls, pad) => `<rect class="${cls}" x="${r1(b.x - pad)}" y="${r1(b.y - pad)}" width="${r1(b.width + 2 * pad)}" height="${r1(b.height + 2 * pad)}" rx="4"/>`;
    // node selection / hover / connect target
    for (const n of doc.nodes) {
      if (selected('node', n.id) || state.connectFrom === n.id) s += box(n, 'sel-box', 5);
      else if (d && d.type === 'connect' && d.over === n.id) s += box(n, 'target-box', 5);
      else if (!d && state.hover === n.id) s += box(n, 'hover-box', 4);
    }
    if (sel && sel.kind === 'region') {
      const r = M.regionById(doc, sel.id);
      const b = r && UML.regionBox(doc, r);
      if (b) s += `<rect class="sel-region" x="${r1(b.x)}" y="${r1(b.y)}" width="${r1(b.width)}" height="${r1(b.height)}" rx="14"/>`;
      if (r) for (const m of r.members) { const n = M.nodeById(doc, m); if (n) s += box(n, 'member-box', 4); }
    }
    if (sel && sel.kind === 'note') {
      const q = M.noteById(doc, sel.id);
      if (q) s += box(q, 'sel-box', 4);
    }
    if (sel && sel.kind === 'edge') {
      const e = doc.edges.find(x => x.id === sel.id);
      if (e) {
        const pts = M.edgePoints(doc, e);
        if (pts.length >= 2) s += `<path class="sel-edge" d="${pathOf(pts)}"/>`;
        for (let i = 0; i + 1 < pts.length && !(ghScene?.children.has(e.from) || ghScene?.children.has(e.to)); i++) {
          const a = pts[i], b = pts[i + 1];
          const len = Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
          if (len < 8) continue;
          const h = Math.abs(a.y - b.y) < 0.5;
          const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
          s += `<rect class="seg-handle ${h ? 'h' : 'v'}" data-kind="seg" data-id="${esc(e.id)}" data-index="${i}" x="${mx - 5}" y="${my - 5}" width="10" height="10"><title>${h ? '上下' : '左右'}拖曳移動此段</title></rect>`;
        }
      }
    }
    if (d && d.type === 'connect' && d.p) {
      const n = M.nodeById(doc, d.from);
      if (n) s += `<line class="rubber" x1="${n.x + n.width / 2}" y1="${n.y + n.height}" x2="${d.p.x}" y2="${d.p.y}"/>`;
    }
    if (!d && state.mode !== 'addNode') {
      for (const n of doc.nodes) {
        if (state.hover !== n.id && !selected('node', n.id)) continue;
        s += `<circle class="connector" data-kind="connector" data-id="${esc(n.id)}" cx="${n.x + n.width / 2}" cy="${n.y + n.height + 12}" r="6"><title>拖曳到另一個節點以新增連線</title></circle>`;
      }
    }
    return s;
  }

  // Reuse PrettyAD for every graph; only hierarchy boundaries and continuation
  // strokes are presentation overlays. Never write projected geometry to model.
  let ghScene = null, nestedSelection = null;
  function projectedDrawing(scene) {
    const copy = JSON.parse(JSON.stringify(scene.projected));
    // Suppress the label inside expanded actions; the hierarchy frame supplies it.
    copy.nodes.forEach(n => { if (scene.children.get(n.id)?.mode !== 'collapsed' && scene.children.has(n.id)) n.label = ''; });
    let markup = UML.drawingMarkup(UML.toPadModel(copy,e=>M.edgePoints(copy,e), { noLanes: scene.path.length > activityPath.length }));
    // Isolate SVG definitions across recursive drawings.
    const prefix = 'gh-' + scene.path.map(v => Array.from(v).map(c=>c.codePointAt(0).toString(16)).join('_')).join('-') + '-';
    const ids = new Set(Array.from(markup.matchAll(/\bid="([^"]+)"/g), m=>m[1]));
    for (const id of ids) {
      markup = markup.split('id="' + id + '"').join('id="' + prefix + id + '"').split('url(#' + id + ')').join('url(#' + prefix + id + ')');
    }
    return markup;
  }
  function nestedHits(scene) {
    return scene.projected.nodes.filter(n=>!scene.children.has(n.id)).map(n=>{
      const path=[...scene.path,n.id], active=JSON.stringify(path)===JSON.stringify(nestedSelection);
      return `<rect data-gh-node-path="${esc(JSON.stringify(path))}" x="${n.x-3}" y="${n.y-3}" width="${n.width+6}" height="${n.height+6}" fill="transparent" stroke="${active?'#ff8a00':'none'}" stroke-width="2" cursor="grab"><title>${esc(n.label||n.id)}</title></rect>`;
    }).join('');
  }
  function hierarchyMarkup(scene) {
    let output = '';
    for (const entry of scene.children.values()) {
      const n = entry.box, mode = entry.mode, p = esc(JSON.stringify(entry.path));
      const collapsed = mode === 'collapsed';
      const selectedBox = (scene.path.length === activityPath.length && selected('node', n.id)) || JSON.stringify(entry.path)===JSON.stringify(nestedSelection);
      output += `<g data-gh-path="${p}" data-gh-mode="${mode}"><rect x="${n.x}" y="${n.y}" width="${n.width}" height="${n.height}" rx="8" fill="${collapsed?'#eff6ff':'#f8fafc'}" stroke="${selectedBox?'#ff8a00':'#24549b'}" stroke-width="${collapsed?3:2}" ${collapsed?'':'stroke-dasharray="3 4"'} data-gh-path="${p}"/>`;
      if (!collapsed) {
        output += `<text x="${n.x+10}" y="${n.y+17}" font-size="12" fill="#24549b" font-weight="bold">${esc(n.label)} · ${mode}</text>`;
        if (entry.child) {
          const t=entry.transform;
          output += `<g transform="translate(${t.x} ${t.y}) scale(${t.k})" opacity="${mode==='faded'?.25:1}">${projectedDrawing(entry.child)}${nestedHits(entry.child)}${hierarchyMarkup(entry.child)}</g>`;
          for (const link of GH.continuations(scene,entry)) {
            const object = GH.edgeKind(link.edge) === 'object';
            output += `<path d="${pathOf(link.points)}" fill="none" stroke="${object?'#087d78':'#334155'}" stroke-width="1.5" ${object?'stroke-dasharray="5 3"':''} ${link.side==='target'?'marker-end="url(#gh-'+(object?'object':'control')+'-arrow)"':''} pointer-events="none"/>`;
          }
        }
      } else output += `<text x="${n.x+n.width/2}" y="${n.y+n.height/2+4}" font-size="12" text-anchor="middle" fill="#24549b">${esc(n.label)} ▸</text>`;
      output += '</g>';
    }
    return output;
  }
  const ghDefs = '<defs><marker id="gh-control-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 1L9 5L0 9" fill="none" stroke="#334155"/></marker><marker id="gh-object-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 1L9 5L0 9" fill="none" stroke="#087d78"/></marker></defs>';
  function externalMarkup(scene) {
    if (!activityPath.length || !ghView.external) return '';
    let out = '';
    const b=scene.bounds, counts={target:0,source:0};
    for (const link of GH.externalConnections(rootDoc,activityPath)) {
      const incoming=link.side==='target', i=counts[link.side]++, x=incoming?b.x-168:b.x+b.width+48, y=b.y+48+i*55;
      const node=link.endpoint && M.nodeById(scene.projected,String(link.endpoint.nodeId));
      const inside=node?AL.portPoint(node,link.endpoint.port||{side:incoming?'left':'right',ratio:.5}):{x:incoming?b.x:b.x+b.width,y};
      const outside={x:incoming?x+120:x,y:y+15}, object=GH.edgeKind(link.edge)==='object';
      const pts=incoming?[outside,{x:inside.x,y:outside.y},inside]:[inside,{x:inside.x,y:outside.y},outside];
      out += `<g data-gh-external="${esc(link.edge.id)}"><rect x="${x}" y="${y}" width="120" height="30" rx="4" fill="#f0fdfa" stroke="#087d78" stroke-dasharray="4 3"/><text x="${x+60}" y="${y+18}" text-anchor="middle" font-size="11">${esc(link.externalNode?.label||'Activity interface')}</text><path d="${pathOf(pts)}" fill="none" stroke="${object?'#087d78':'#334155'}" ${object?'stroke-dasharray="5 3"':''} marker-end="url(#gh-${object?'object':'control'}-arrow)"/><text x="${x+60}" y="${y+43}" font-size="10" text-anchor="middle">${esc(link.edge.label||link.edge.id)} · ${object?'object':'control'}</text></g>`;
    }
    return out;
  }

  function render() {
    const doc = state.doc;
    if (!doc || destroyed) return;
    syncRoot();
    ghScene = isHierarchical() ? GH.scene(rootDoc, ghView, activityPath) : null;
    const visualDoc = ghScene?.projected || doc;
    const v = state.view;
    let drawing = '';
    try { drawing = ghScene ? projectedDrawing(ghScene) : UML.drawingMarkup(M.toDrawing(doc)); } catch (err) { console.error(err); drawing = ''; toast('繪圖錯誤：' + err.message, 5000); }
    svg.innerHTML =
      `<g id="vp" transform="translate(${r1(v.x)} ${r1(v.y)}) scale(${v.k})">` +
      `<g class="lanes">${laneMarkup(visualDoc)}</g>` +
      `<g class="drawing" pointer-events="none">${drawing}</g>` +
      `<g class="hits">${hitMarkup(visualDoc)}</g>` +
      `<g class="lane-ui">${laneUiMarkup(doc)}</g>` +
      `<g class="overlay">${overlayMarkup(visualDoc)}</g>` +
      (ghScene ? ghDefs + hierarchyMarkup(ghScene) + externalMarkup(ghScene) : '') + `</g>`;
    svg.setAttribute('class', 'mode-' + state.mode + (state.drag && state.drag.type === 'pan' ? ' panning' : ''));
    $('#zoom-label').textContent = Math.round(v.k * 100) + '%';
    $$('[data-mode]').forEach(b => b.classList.toggle('active', b.dataset.mode === state.mode));
    $('[data-action=undo]').disabled = !state.undo.length;
    $('[data-action=redo]').disabled = !state.redo.length;
    persistView();
    const src = doc.meta && doc.meta.source && doc.meta.source.processAlgebra;
    $('[data-action=structured-layout]').hidden = !src;
  }
  function applyView() {
    const vp = svg.querySelector('#vp');
    const v = state.view;
    if (vp) vp.setAttribute('transform', `translate(${r1(v.x)} ${r1(v.y)}) scale(${v.k})`);
    $('#zoom-label').textContent = Math.round(v.k * 100) + '%';
    persistView();
  }
  function zoomBy(factor) {
    const rect = svg.getBoundingClientRect();
    const mx = rect && rect.width > 0 ? rect.width / 2 : 400;
    const my = rect && rect.height > 0 ? rect.height / 2 : 300;
    const v = state.view;
    const k = Math.min(3, Math.max(0.15, v.k * factor));
    v.x = mx - (mx - v.x) * k / v.k;
    v.y = my - (my - v.y) * k / v.k;
    v.k = k;
    applyView();
  }
  function drawingBounds(doc) {
    const AD = UML.PrettyAD;
    const b = AD.geometry.bounds(AD.renderer.complete(M.toDrawing(doc)));
    const W = doc.lanes.reduce((s, l) => s + l.width, 0) || 400;
    const H = doc.lanes.length ? doc.lanes[0].height : 400;
    return { l: Math.min(0, b.l), t: Math.min(0, b.t), r: Math.max(W, b.r), b: Math.max(H, b.b) };
  }
  function fit() {
    const doc = state.doc;
    const rect = svg.getBoundingClientRect();
    if (!doc || !rect || rect.width < 40 || rect.height < 40) return;
    let b = drawingBounds(doc);
    if (isHierarchical()) {
      const scene = GH.scene(rootDoc,ghView,activityPath), h=scene.bounds;
      b = {l:Math.min(b.l,h.x),t:Math.min(b.t,h.y),r:Math.max(b.r,h.x+h.width),b:Math.max(b.b,h.y+h.height)};
      if(activityPath.length && ghView.external) {b.l-=185;b.r+=185;b.b=Math.max(b.b, GH.externalConnections(rootDoc,activityPath).length*55+80);}
    }
    const W = b.r - b.l, H = b.b - b.t;
    const k = Math.max(0.2, Math.min(1.4, (rect.width - 40) / W, (rect.height - 40) / H));
    state.view = { k, x: Math.max(20, (rect.width - W * k) / 2) - b.l * k, y: 20 - b.t * k };
    hasFitted = true;
    persistView();
    render();
  }

  // ----------------------------------------------------------- export --
  function exportJSON() { download(ST.safeName(state.name) + '.json', JSON.stringify(isHierarchical()?prepareShared():M.serialize(state.doc), null, 2), 'application/json'); }
  function exportSVGText() {
    if (!isHierarchical()) return UML.exportSVG(M.toDrawing(state.doc), state.name);
    syncRoot();
    const scene=GH.scene(rootDoc,ghView,activityPath), b=scene.bounds, pad=activityPath.length&&ghView.external?200:24;
    const w=Math.ceil(b.width+pad*2), h=Math.ceil(Math.max(b.height+pad*2, activityPath.length&&ghView.external?GH.externalConnections(rootDoc,activityPath).length*55+100:0));
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="${b.x-pad} ${b.y-pad} ${w} ${h}"><rect x="${b.x-pad}" y="${b.y-pad}" width="${w}" height="${h}" fill="white"/>${ghDefs}${projectedDrawing(scene)}${hierarchyMarkup(scene)}${externalMarkup(scene)}</svg>`;
  }
  function exportSVG() { download(ST.safeName(state.name) + '.svg', exportSVGText(), 'image/svg+xml'); }
  function exportPNG() {
    const text = exportSVGText();
    const m = /width="(\d+)" height="(\d+)"/.exec(text);
    const W = +m[1], H = +m[2], scale = 2;
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = W * scale; c.height = H * scale;
      const g = c.getContext('2d');
      g.scale(scale, scale); g.drawImage(img, 0, 0);
      c.toBlob(blob => {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = ST.safeName(state.name) + '.png';
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 2000);
      }, 'image/png');
    };
    img.onerror = () => toast('PNG 匯出失敗');
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(text);
  }
  function download(filename, text, type) {
    const blob = new Blob([text], { type });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  // ------------------------------------------------------ interaction --
  function toDiagram(e) {
    const r = svg.getBoundingClientRect();
    return { x: (e.clientX - r.left - state.view.x) / state.view.k, y: (e.clientY - r.top - state.view.y) / state.view.k };
  }
  function infoAt(e) {
    const el = document.elementFromPoint(e.clientX, e.clientY);
    const gh = el?.closest?.('[data-gh-path]');
    if (gh && svg.contains(gh)) {
      const path=JSON.parse(gh.dataset.ghPath);
      return path.length===activityPath.length+1 ? {kind:'node',id:path.at(-1)} : {kind:'gh-nested',id:path.at(-1)};
    }
    const t = el && el.closest ? el.closest('[data-kind]') : null;
    if (!t || !svg.contains(t)) return { kind: null };
    return { kind: t.dataset.kind, id: t.dataset.id, index: Number(t.dataset.index) };
  }
  function laneInsertIndex(d) {
    const others = state.doc.lanes.filter(l => l.id !== d.id);
    return others.filter(l => l.x + l.width / 2 < d.p.x).length;
  }
  function laneInsertX(d) {
    const others = state.doc.lanes.filter(l => l.id !== d.id);
    const i = laneInsertIndex(d);
    if (i === 0) return others.length ? others[0].x : 0;
    const prev = others[i - 1];
    return prev.x + prev.width;
  }
  function setMode(mode) {
    state.mode = mode;
    state.connectFrom = null;
    const hint = $('#mode-hint');
    const text = mode === 'addNode' ? '點擊泳道放置新節點（Esc 取消）' : mode === 'connect' ? '點擊起點節點，再點擊終點節點（Esc 取消）' : '';
    hint.hidden = !text; hint.textContent = text;
    render();
  }

  function addNodeAt(p) {
    const lane = M.laneAtX(state.doc, p.x);
    if (!lane) return;
    const node = mutate(() => M.addNode(state.doc, { label: '新活動', type: 'action', lane: lane.id, cx: p.x, cy: Math.max(HEADER + 40, p.y) }));
    select('node', node.id);
    render();
    focusField('label');
  }
  function connect(from, to) {
    const e = mutate(() => M.addEdge(state.doc, from, to));
    select('edge', e.id);
    toast('已新增連線');
  }
  function focusField(name) {
    setTimeout(() => {
      if (destroyed) return;
      const f = $(`#props [data-field="${name}"]`);
      if (f) { f.focus(); if (f.select) f.select(); }
    }, 30);
  }

  function nestedGraphTransform(path) {
    let scene=ghScene, transform={x:0,y:0,k:1};
    for(const id of path.slice(activityPath.length,-1)) {
      const entry=scene?.children.get(id);
      if(!entry?.child)return null;
      const t=entry.transform;
      transform={x:transform.x+transform.k*t.x,y:transform.y+transform.k*t.y,k:transform.k*t.k};
      scene=entry.child;
    }
    return {graph:scene.graph,transform};
  }
  const menu = $('#gh-menu');
  function closeGHMenu() { menu.hidden=true; }
  function setGHMode(path,mode) {
    ghView.modes[JSON.stringify(path)]=mode;
    persistView(); state.dirty=true; updateStatus(); render(); closeGHMenu();
  }
  async function openChild(path) {
    const popup=window.open('about:blank','_blank','popup,width=1080,height=780');
    if(!popup) {toast('請允許彈出視窗');return;}
    try {
      await save();
      const url=new URL(window.location.href);
      url.searchParams.set('gh-child',JSON.stringify({name:state.name,path}));
      popup.location.href=url.href;
    } catch(err) {popup.close();toast('無法開啟子活動：'+err.message);}
  }
  svg.addEventListener('contextmenu', e=>{
    if(!isHierarchical())return;
    const item=e.target.closest('[data-gh-path]');
    let path=item?JSON.parse(item.dataset.ghPath):null;
    if(!path) {
      const hit=infoAt(e), n=hit.kind==='node'&&M.nodeById(state.doc,hit.id);
      if(n&&GH.childId(rootDoc,n))path=[...activityPath,n.id];
    }
    if(!path)return;
    e.preventDefault(); svg.focus({preventScroll:true});
    const n=M.nodeById(GH.graphAt(rootDoc,path.slice(0,-1)),path.at(-1));
    menu.innerHTML='<strong>'+esc(n.label)+'</strong>'+[
      ['normal','Expand Subactivity'],['collapsed','Collapse Subactivity'],['faded','Fade contents'],['hidden','Hide contents'],['compact','Expand compactly'],['window','Open in new window']
    ].map(([mode,label])=>`<button type="button" role="menuitem" data-gh-mode-command="${mode}">${label}</button>`).join('');
    menu.hidden=false; menu.style.left=Math.min(e.clientX,window.innerWidth-240)+'px';menu.style.top=Math.min(e.clientY,window.innerHeight-255)+'px';
    menu.onclick=event=>{const mode=event.target.dataset.ghModeCommand;if(!mode)return;closeGHMenu();if(mode==='window')openChild(path);else setGHMode(path,mode);};
  });
  $('#gh-depth').addEventListener('change',()=>{if(!isHierarchical())return;GH.setDepth(rootDoc,ghView,activityPath,Number($('#gh-depth').value));persistView();state.dirty=true;updateStatus();render();});
  $('#gh-external').addEventListener('change',()=>{ghView.external=$('#gh-external').checked;persistView();render();});
  svg.addEventListener('pointerdown', e => {
    closeGHMenu();
    if (e.button !== 0 && e.button !== 1) return;
    svg.focus({ preventScroll: true });
    const t = infoAt(e);
    const p = toDiagram(e);
    const doc = state.doc;
    const childHit=e.target?.closest?.('[data-gh-node-path]');
    const boundaryHit=e.target?.closest?.('[data-gh-path]');
    const nestedPath=childHit?JSON.parse(childHit.dataset.ghNodePath):boundaryHit?JSON.parse(boundaryHit.dataset.ghPath):null;
    if(state.mode==='select' && e.button===0 && !e.altKey && nestedPath && nestedPath.length>activityPath.length+1) {
      const result=nestedGraphTransform(nestedPath);
      const n=result&&M.nodeById(result.graph,nestedPath.at(-1));
      if(n) {
        select(null); nestedSelection=nestedPath;
        state.drag={type:'gh-node',path:nestedPath,origX:n.x,origY:n.y,start:p,k:result.transform.k,before:snapshot(),moved:false};
        svg.setPointerCapture(e.pointerId);render();return;
      }
    }
    nestedSelection=null;
    // double click detection (the DOM is re-rendered between clicks)
    const nowT = performance.now();
    const ld = state.lastDown;
    const isDouble = ld && nowT - ld.t < 380 && ld.kind === t.kind && ld.id === t.id && Math.hypot(ld.cx - e.clientX, ld.cy - e.clientY) < 6;
    state.lastDown = isDouble ? null : { t: nowT, kind: t.kind, id: t.id, cx: e.clientX, cy: e.clientY };

    if (e.button === 1 || (state.mode === 'select' && e.altKey)) {
      state.drag = { type: 'pan', sx: e.clientX, sy: e.clientY, vx: state.view.x, vy: state.view.y };
      svg.setPointerCapture(e.pointerId);
      render();
      return;
    }
    if (isDouble && state.mode === 'select') {
      if (t.kind === 'node') { select('node', t.id); focusField('label'); return; }
      if (t.kind === 'edge') { select('edge', t.id); focusField('label'); return; }
      if (t.kind === 'lane-header') { select('lane', t.id); focusField('name'); return; }
      if (t.kind === 'note') { select('note', t.id); focusField('text'); return; }
      if (t.kind === 'region') { select('region', t.id); focusField('label'); return; }
      if (t.kind === 'lane-body') { addNodeAt(p); return; }
    }
    if (state.mode === 'addNode') {
      if (t.kind === 'lane-body' || t.kind === 'lane-header') { addNodeAt(p); setMode('select'); }
      return;
    }
    if (state.mode === 'connect') {
      if (t.kind === 'node') {
        if (!state.connectFrom) { state.connectFrom = t.id; $('#mode-hint').textContent = '再點擊終點節點（Esc 取消）'; render(); }
        else { const from = state.connectFrom; setMode('select'); connect(from, t.id); }
      }
      return;
    }
    switch (t.kind) {
      case 'node': {
        const n = M.nodeById(doc, t.id);
        select('node', t.id);
        state.drag = { type: 'node', id: t.id, dx: p.x - n.x, dy: p.y - n.y, start: p, moved: false, before: snapshot(), origLane: n.lane };
        break;
      }
      case 'note': {
        const q = M.noteById(doc, t.id);
        select('note', t.id);
        state.drag = { type: 'note', id: t.id, dx: p.x - q.x, dy: p.y - q.y, start: p, moved: false, before: snapshot() };
        break;
      }
      case 'region':
        select('region', t.id);
        break;
      case 'connector':
        state.drag = { type: 'connect', from: t.id, p };
        break;
      case 'edge':
        select('edge', t.id);
        break;
      case 'seg':
        state.drag = { type: 'seg', id: t.id, index: t.index, start: p, before: snapshot(), info: null };
        break;
      case 'lane-header': {
        const l = M.laneById(doc, t.id);
        select('lane', t.id);
        state.drag = { type: 'lane', id: t.id, start: p, p, grabDx: p.x - l.x, moved: false };
        break;
      }
      case 'lane-left': case 'lane-right':
        mutate(() => M.moveLane(doc, t.id, t.kind === 'lane-left' ? -1 : 1));
        select('lane', t.id);
        break;
      case 'lane-resize': {
        const l = M.laneById(doc, t.id);
        state.drag = { type: 'resize', id: t.id, startX: p.x, startW: l.width, before: snapshot(), moved: false };
        break;
      }
      default:
        select(null);
        state.drag = { type: 'pan', sx: e.clientX, sy: e.clientY, vx: state.view.x, vy: state.view.y };
    }
    if (state.drag) svg.setPointerCapture(e.pointerId);
    render();
  });

  svg.addEventListener('pointermove', e => {
    const d = state.drag;
    const p = toDiagram(e);
    const doc = state.doc;
    if (!d) {
      const t = infoAt(e);
      const h = (t.kind === 'node' || t.kind === 'connector') ? t.id : null;
      if (h !== state.hover) { state.hover = h; requestRender(); }
      return;
    }
    switch (d.type) {
      case 'gh-node': {
        if(!d.moved&&Math.hypot(p.x-d.start.x,p.y-d.start.y)<3)return;
        const graph=GH.graphAt(rootDoc,d.path.slice(0,-1));
        if(!graph)return;
        d.moved=true;
        M.moveNode(graph,d.path.at(-1),d.origX+(p.x-d.start.x)/d.k,d.origY+(p.y-d.start.y)/d.k);
        requestRender();break;
      }
      case 'pan':
        state.view.x = d.vx + e.clientX - d.sx;
        state.view.y = d.vy + e.clientY - d.sy;
        applyView();
        break;
      case 'node': {
        if (!d.moved && Math.hypot(p.x - d.start.x, p.y - d.start.y) < 3) return;
        d.moved = true;
        const n = M.nodeById(doc, d.id);
        let nx = p.x - d.dx;
        const ny = p.y - d.dy;
        if (!e.shiftKey) {
          // alignment snapping: centre lines up with a connected node -> straight edge
          let cx = nx + n.width / 2, best = 8;
          for (const ed of doc.edges) {
            const otherId = ed.from === d.id ? ed.to : ed.to === d.id ? ed.from : null;
            if (!otherId || otherId === d.id) continue;
            const o = M.nodeById(doc, otherId);
            if (!o) continue;
            const ocx = o.x + o.width / 2;
            if (Math.abs(ocx - cx) < best) { best = Math.abs(ocx - cx); nx = ocx - n.width / 2; }
          }
          void cx;
        }
        M.moveNode(doc, d.id, nx, ny);
        M.syncLanes(doc);
        requestRender();
        break;
      }
      case 'note': {
        if (!d.moved && Math.hypot(p.x - d.start.x, p.y - d.start.y) < 3) return;
        d.moved = true;
        M.moveNote(doc, d.id, p.x - d.dx, p.y - d.dy);
        M.syncLanes(doc);
        requestRender();
        break;
      }
      case 'connect': {
        d.p = p;
        const t = infoAt(e);
        d.over = t.kind === 'node' ? t.id : null;
        requestRender();
        break;
      }
      case 'seg': {
        const edge = doc.edges.find(x => x.id === d.id);
        if (!edge) return;
        if (!d.info) {
          if (Math.hypot(p.x - d.start.x, p.y - d.start.y) < 2) return;
          d.info = M.beginSegmentDrag(doc, edge, d.index);
          if (!d.info) return;
        }
        const delta = d.info.axis === 'y' ? p.y - d.start.y : p.x - d.start.x;
        M.dragSegment(edge, d.info, Math.round(d.info.origin + delta));
        M.syncLanes(doc);
        requestRender();
        break;
      }
      case 'lane':
        d.p = p;
        if (Math.abs(p.x - d.start.x) > 4) d.moved = true;
        requestRender();
        break;
      case 'resize':
        d.moved = true;
        M.resizeLane(doc, d.id, d.startW + p.x - d.startX);
        requestRender();
        break;
    }
  });

  function endDrag(e) {
    const d = state.drag;
    if (!d) return;
    state.drag = null;
    const doc = state.doc;
    let laneChanged = false;
    switch (d.type) {
      case 'gh-node': if(d.moved)commit(d.before);break;
      case 'node': {
        const movedNode = M.nodeById(doc, d.id);
        laneChanged = Boolean(movedNode && d.origLane !== undefined && movedNode.lane !== d.origLane);
        if (d.moved) commit(d.before);
        break;
      }
      case 'note':
        if (d.moved) commit(d.before);
        break;
      case 'connect': {
        const t = infoAt(e);
        if (t.kind === 'node') connect(d.from, t.id);
        break;
      }
      case 'seg': {
        const edge = doc.edges.find(x => x.id === d.id);
        if (edge && d.info) { M.endSegmentDrag(edge, d.info); commit(d.before); }
        break;
      }
      case 'lane':
        if (d.moved) {
          const ids = doc.lanes.filter(l => l.id !== d.id).map(l => l.id);
          ids.splice(laneInsertIndex(d), 0, d.id);
          if (ids.join('\u0001') !== doc.lanes.map(l => l.id).join('\u0001')) mutate(() => M.reorderLanes(doc, ids));
        }
        break;
      case 'resize':
        if (d.moved) commit(d.before);
        break;
    }
    render();
    if (laneChanged) renderProps();
    else refreshPropsValues();
  }
  svg.addEventListener('pointerup', endDrag);
  svg.addEventListener('pointercancel', endDrag);
  svg.addEventListener('pointerleave', () => { if (!state.drag && state.hover) { state.hover = null; requestRender(); } });

  svg.addEventListener('wheel', e => {
    e.preventDefault();
    const r = svg.getBoundingClientRect();
    const mx = e.clientX - r.left, my = e.clientY - r.top;
    const v = state.view;
    const k = Math.min(3, Math.max(0.15, v.k * Math.exp(-e.deltaY * 0.0015)));
    v.x = mx - (mx - v.x) * k / v.k;
    v.y = my - (my - v.y) * k / v.k;
    v.k = k;
    applyView();
  }, { passive: false });

  const onKeyDown = e => {
    if (!isActive() || destroyed) return;
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement && document.activeElement.tagName);
    const mod = e.ctrlKey || e.metaKey;
    if (mod && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 's') { e.preventDefault(); exportJSON(); return; }
    if (typing) return;
    if (isHierarchical() && !mod && ['1','2','3'].includes(e.key)) {
      e.preventDefault(); $('#gh-depth').value=e.key; $('#gh-depth').dispatchEvent(new Event('change')); return;
    }
    if (mod && ['+','=','-','_'].includes(e.key)) { e.preventDefault(); zoomBy(['+','='].includes(e.key)?1.18:1/1.18); return; }
    if (e.key==='Escape') closeGHMenu();
    if (mod && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
    if (mod && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); return; }
    if (e.key === 'Escape') { setMode('select'); return; }
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); deleteSelection(); return; }
    if (state.sel && state.sel.kind === 'node' && e.key.startsWith('Arrow')) {
      e.preventDefault();
      const step = e.shiftKey ? 10 : 1;
      const n = M.nodeById(state.doc, state.sel.id);
      const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
      const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
      mutate(() => M.moveNode(state.doc, n.id, n.x + dx, n.y + dy));
    }
  };
  window.addEventListener('keydown', onKeyDown);

  function deleteSelection() {
    const s = state.sel;
    if (!s) return;
    const doc = state.doc;
    if (s.kind === 'node') {
      if (activityPath.length && [rootDoc,...Object.values(GH.library(rootDoc))].some(g=>g.edges.some(e=>['source','target'].some(side=>{const ep=e[side+'Endpoint'];return ep&&GH.library(rootDoc)[ep.activityId]===doc&&String(ep.nodeId)===s.id;})))) {
        toast('此節點是父活動的邊界端點，請先調整父活動的連線。'); return;
      }
      mutate(() => M.deleteNode(doc, s.id));
    }
    else if (s.kind === 'edge') mutate(() => M.deleteEdge(doc, s.id));
    else if (s.kind === 'note') mutate(() => M.deleteNote(doc, s.id));
    else if (s.kind === 'region') mutate(() => M.deleteRegion(doc, s.id));
    else if (s.kind === 'lane') {
      const count = doc.nodes.filter(n => n.lane === s.id).length;
      if (doc.lanes.length <= 1) { toast('至少需要保留一條泳道'); return; }
      if (count && !confirm(`此泳道有 ${count} 個節點，刪除泳道會一併刪除這些節點與相關連線。確定？`)) return;
      mutate(() => M.deleteLane(doc, s.id));
    }
    select(null);
    render();
  }

  // ------------------------------------------------------ properties --
  let fieldBefore = null;
  const opt = (v, t, cur) => `<option value="${esc(v)}" ${cur === v ? 'selected' : ''}>${esc(t)}</option>`;
  const pinLine = p => `${p.dir === 'out' ? 'out' : 'in'} ${p.name || ''}${p.type ? ' : ' + p.type : ''}${p.side ? ' @' + p.side : ''}${p.role === 'exception' ? ' !exception' : ''}`.replace(/\s+/g, ' ').trim();
  /** "in name : Type @left" per line -> pins (existing ids are kept by name and direction). */
  function parsePins(text, old) {
    const pins = [];
    for (const raw of String(text || '').split('\n')) {
      const line = raw.trim();
      if (!line) continue;
      const m = /^(in|out)\b\s*([^:@!]*?)\s*(?::\s*([^@!]*?))?\s*(?:@(left|right|top|bottom))?\s*(!exception)?$/i.exec(line);
      if (!m) throw new Error(`無法解讀 pin「${line}」，格式：in 名稱 : 型別 @left`);
      const pin = { dir: m[1].toLowerCase(), name: m[2] || '' };
      if (m[3]) pin.type = m[3];
      if (m[4]) pin.side = m[4].toLowerCase();
      if (m[5]) pin.role = 'exception';
      const prev = (old || []).find(p => p.dir === pin.dir && (p.name || '') === pin.name && !pins.some(q => q.id === p.id));
      if (prev) { pin.id = prev.id; if (prev.offset != null) pin.offset = prev.offset; if (!pin.role && prev.role) pin.role = prev.role; }
      pins.push(pin);
    }
    return pins;
  }
  function shapeName(doc, id) {
    const n = M.nodeById(doc, id);
    if (n) return n.label || TYPE_NAME[n.type] || n.type;
    const r = M.regionById(doc, id);
    return r ? (r.label || (r.kind === 'structured' ? '結構化節點' : '可中斷區域')) + ` (${r.id})` : id;
  }

  function renderProps() {
    const box = $('#props');
    const s = state.sel, doc = state.doc;
    if (!doc) return;
    let h = '';
    if (!s) {
      h = `<h2>選取項目</h2><p class="muted small">點選節點、連線、區域邊框、註解或泳道標題以編輯屬性。</p>`;
    } else if (s.kind === 'node') {
      const n = M.nodeById(doc, s.id);
      const ins = doc.edges.filter(e => e.to === n.id).length, outs = doc.edges.filter(e => e.from === n.id).length;
      const isObj = OBJECT_KINDS.includes(n.type), isBar = n.type === 'fork' || n.type === 'join';
      const actionLike = !['initial', 'activityFinal', 'flowFinal', 'decision', 'merge', 'fork', 'join', 'connector'].includes(n.type);
      const regionOf = (doc.regions || []).find(r => r.members.includes(n.id));
      h = `<h2>節點 ${esc(n.id)}${n.interaction ? ` <span class="muted">· ${esc(n.interaction)}</span>` : ''}</h2>
        <div class="row"><label>類型</label><select data-field="type">${TYPES.map(([v, t]) => opt(v, t, n.type)).join('')}</select></div>
        <div class="row"><label>${isObj ? '名稱' : '文字'}</label><textarea data-field="label" rows="2">${esc(n.label)}</textarea></div>
        ${isObj ? `<div class="row"><label>型別</label><input type="text" data-field="objectType" value="${esc(n.objectType || '')}" placeholder="例如 Order"></div>
        <div class="row"><label>狀態</label><input type="text" data-field="state" value="${esc(n.state || '')}" placeholder="例如 paid"></div>` : ''}
        ${n.type === 'join' ? `<div class="row"><label>joinSpec</label><input type="text" data-field="joinSpec" value="${esc(n.joinSpec || '')}" placeholder="例如 ready"></div>` : ''}
        ${isBar ? `<div class="row"><label>方向</label><select data-field="orientation">${opt('', '水平', n.orientation || '')}${opt('vertical', '垂直', n.orientation || '')}</select></div>` : ''}
        ${actionLike && !isObj ? `<div class="row"><label>關鍵字</label><input type="text" data-field="keyword" value="${esc(n.keyword || '')}" placeholder="例如 «iterative»"></div>` : ''}
        ${actionLike ? `<div class="row"><label>Pins</label><textarea data-field="pins" rows="${Math.max(2, (n.pins || []).length + 1)}" placeholder="in order : Order&#10;out receipt : Receipt @right">${esc((n.pins || []).map(pinLine).join('\n'))}</textarea></div>` : ''}
        <div class="row"><label>泳道</label><select data-field="lane">${doc.lanes.map(l => opt(l.id, l.implicit ? '（無泳道）' : l.name, n.lane)).join('')}</select></div>
        <div class="row"><label>區域</label><select data-field="region">${opt('', '（無）', regionOf ? regionOf.id : '')}${(doc.regions || []).map(r => opt(r.id, `${r.kind === 'structured' ? '結構化' : '可中斷'} ${r.label || ''} (${r.id})`, regionOf ? regionOf.id : '')).join('')}</select></div>
        <div class="row"><label>X / Y</label><div class="pair"><input type="number" data-field="x" value="${r1(n.x)}"><input type="number" data-field="y" value="${r1(n.y)}"></div></div>
        <div class="row"><label>寬 / 高</label><div class="pair"><input type="number" data-field="width" min="4" value="${r1(n.width)}"><input type="number" data-field="height" min="4" value="${r1(n.height)}"></div></div>
        <div class="muted small">進入 ${ins} 條、離開 ${outs} 條連線</div>
        <div class="btn-row"><button data-cmd="connect-from">從此節點連線</button><button data-cmd="autosize">自動大小</button><button data-cmd="add-note">附加註解</button></div>
        <div class="btn-row"><button data-cmd="new-region" data-kind="interruptible">建立可中斷區域</button><button data-cmd="new-region" data-kind="structured">建立結構化節點</button><button class="danger" data-cmd="delete">刪除節點</button></div>`;
    } else if (s.kind === 'edge') {
      const e = doc.edges.find(x => x.id === s.id);
      const a = M.shapeById(doc, e.from), b = M.shapeById(doc, e.to);
      const pinSel = (owner, field, dir) => {
        const pins = (owner && owner.pins || []).filter(p => p.dir === dir || p.role === 'exception');
        if (!pins.length) return '';
        return `<div class="row"><label>${field === 'sourcePin' ? '起點 pin' : '終點 pin'}</label><select data-field="${field}">${opt('', '（節點外框）', e[field] || '')}${pins.map(p => opt(p.id, p.name || p.role || p.id, e[field] || '')).join('')}</select></div>`;
      };
      h = `<h2>連線 ${esc(e.id)}</h2>
        <div class="row"><label>起點</label><span>${esc(shapeName(doc, e.from))}</span></div>
        <div class="row"><label>終點</label><span>${esc(shapeName(doc, e.to))}</span></div>
        <div class="row"><label>類型</label><select data-field="kind">${EDGE_KIND_NAMES.map(([v, t]) => opt(v, t, e.kind || 'control')).join('')}</select></div>
        <div class="row"><label>Guard</label><input type="text" data-field="label" value="${esc(e.label || '')}" placeholder="例如 [approved]"></div>
        <div class="row"><label>限制</label><input type="text" data-field="constraint" value="${esc(e.constraint || '')}" placeholder="例如 {min = 1, max = 3}"></div>
        <div class="row"><label>名稱</label><input type="text" data-field="name" value="${esc(e.name || '')}" placeholder="例外型別 / 中斷名稱"></div>
        ${pinSel(a, 'sourcePin', 'out')}${pinSel(b, 'targetPin', 'in')}
        <div class="row"><label>路徑</label><span>${e.manual ? '手動調整' : '自動'}，${(e.waypoints || []).length} 個控制點</span></div>
        <p class="muted small">拖曳連線上的方形把手可移動該段路徑。</p>
        <div class="btn-row"><button data-cmd="reset-edge">重設為自動路徑</button><button data-cmd="reverse-edge">反轉方向</button><button class="danger" data-cmd="delete">刪除連線</button></div>`;
    } else if (s.kind === 'region') {
      const r = M.regionById(doc, s.id);
      const used = doc.edges.filter(e => e.from === r.id || e.to === r.id).length;
      h = `<h2>區域 ${esc(r.id)}</h2>
        <div class="row"><label>類型</label><select data-field="kind">${opt('interruptible', '可中斷區域 Interruptible', r.kind)}${opt('structured', '結構化節點 «structured»', r.kind)}</select></div>
        <div class="row"><label>標籤</label><input type="text" data-field="label" value="${esc(r.label || '')}"></div>
        <div class="row"><label>成員</label><span>${r.members.map(m => esc(shapeName(doc, m))).join('、') || '—'}</span></div>
        <p class="muted small">區域的大小會跟著成員節點自動調整。在節點的屬性中選擇「區域」即可加入或移出。${used ? `有 ${used} 條連線以此區域為端點。` : ''}</p>
        <div class="btn-row"><button class="danger" data-cmd="delete">刪除區域（保留節點）</button></div>`;
    } else if (s.kind === 'note') {
      const q = M.noteById(doc, s.id);
      h = `<h2>註解 ${esc(q.id)}</h2>
        <div class="row"><label>內容</label><textarea data-field="text" rows="3">${esc(q.text)}</textarea></div>
        <div class="row"><label>附加到</label><select data-field="attachTo">${opt('', '（無）', q.attachTo || '')}${doc.nodes.map(n => opt(n.id, shapeName(doc, n.id), q.attachTo || '')).join('')}${(doc.regions || []).map(r => opt(r.id, shapeName(doc, r.id), q.attachTo || '')).join('')}</select></div>
        <div class="btn-row"><button class="danger" data-cmd="delete">刪除註解</button></div>`;
    } else if (s.kind === 'lane') {
      const l = M.laneById(doc, s.id);
      const count = doc.nodes.filter(n => n.lane === l.id).length;
      h = `<h2>泳道</h2>
        <div class="row"><label>名稱</label><input type="text" data-field="name" value="${esc(l.name)}"></div>
        <div class="row"><label>寬度</label><input type="number" data-field="width" min="${M.minLaneWidth(doc, l.id)}" value="${r1(l.width)}"></div>
        <div class="row"><label>順序</label><span>第 ${l.order + 1} / ${doc.lanes.length} 條，${count} 個節點</span></div>
        <div class="btn-row"><button data-cmd="lane-left">◀ 左移</button><button data-cmd="lane-right">右移 ▶</button><button class="danger" data-cmd="delete">刪除泳道</button></div>`;
    }
    box.innerHTML = h;
  }

  /** Refresh numeric fields (positions change while dragging) without rebuilding the panel. */
  function refreshPropsValues() {
    const s = state.sel;
    if (!s || !state.doc) return;
    const obj = s.kind === 'node' ? M.nodeById(state.doc, s.id) : s.kind === 'lane' ? M.laneById(state.doc, s.id)
      : s.kind === 'note' ? M.noteById(state.doc, s.id) : s.kind === 'region' ? M.regionById(state.doc, s.id)
      : state.doc.edges.find(e => e.id === s.id);
    if (!obj) { validateSelection(); renderProps(); return; }
    $$('#props input[type=number]').forEach(inp => {
      if (document.activeElement === inp) return;
      const v = obj[inp.dataset.field];
      if (Number.isFinite(v)) inp.value = r1(v);
    });
    const laneSel = $('#props select[data-field="lane"]');
    if (laneSel && document.activeElement !== laneSel && obj.lane !== undefined) {
      laneSel.value = obj.lane;
    }
  }

  const propsBox = $('#props');
  propsBox.addEventListener('focusin', () => { fieldBefore = snapshot(); });
  propsBox.addEventListener('input', e => {
    const f = e.target.dataset.field;
    const s = state.sel;
    if (!f || !s) return;
    // live preview for text
    if (s.kind === 'node' && (f === 'label' || f === 'objectType' || f === 'state')) { M.updateNode(state.doc, s.id, { [f]: e.target.value }); afterChange(); }
    if (s.kind === 'edge' && (f === 'label' || f === 'constraint' || f === 'name')) { const ed = state.doc.edges.find(x => x.id === s.id); ed[f] = e.target.value || undefined; requestRender(); }
    if (s.kind === 'lane' && f === 'name') { M.laneById(state.doc, s.id).name = e.target.value; requestRender(); }
    if (s.kind === 'note' && f === 'text') { M.updateNote(state.doc, s.id, { text: e.target.value }); afterChange(); }
    if (s.kind === 'region' && f === 'label') { M.updateRegion(state.doc, s.id, { label: e.target.value }); afterChange(); }
  });
  propsBox.addEventListener('change', e => {
    const f = e.target.dataset.field;
    const s = state.sel;
    if (!f || !s) return;
    const doc = state.doc;
    const before = fieldBefore || snapshot();
    const val = e.target.value;
    try {
      if (s.kind === 'node') {
        const n = M.nodeById(doc, s.id);
        if (f === 'x' || f === 'y') M.moveNode(doc, s.id, f === 'x' ? +val : n.x, f === 'y' ? +val : n.y);
        else if (f === 'width' || f === 'height') { n[f] = Math.max(4, +val || n[f]); M.updateEdgesForNode(doc, s.id); }
        else if (f === 'pins') M.setPins(doc, s.id, parsePins(val, n.pins));
        else if (f === 'region') M.setNodeRegion(doc, s.id, val || null);
        else if (['objectType', 'state', 'keyword', 'joinSpec', 'orientation'].includes(f)) {
          if (val) M.updateNode(doc, s.id, { [f]: val });
          else { delete n[f]; M.updateNode(doc, s.id, { type: n.type }); }
        } else M.updateNode(doc, s.id, { [f]: val });
      } else if (s.kind === 'edge') {
        const ed = doc.edges.find(x => x.id === s.id);
        if (val) ed[f] = val; else delete ed[f];
        if (f === 'sourcePin' || f === 'targetPin') M.resetEdge(doc, ed);
      } else if (s.kind === 'lane') {
        if (f === 'name') M.laneById(doc, s.id).name = val || '(unnamed)';
        if (f === 'width') M.resizeLane(doc, s.id, +val);
      } else if (s.kind === 'note') {
        M.updateNote(doc, s.id, { [f]: val });
      } else if (s.kind === 'region') {
        M.updateRegion(doc, s.id, { [f]: val });
      }
    } catch (err) { toast(err.message, 5000); return; }
    commit(before);
    fieldBefore = snapshot();
    if (['type', 'lane', 'region', 'pins', 'kind', 'orientation'].includes(f)) renderProps();
  });
  propsBox.addEventListener('click', e => {
    const cmd = e.target.dataset && e.target.dataset.cmd;
    const s = state.sel;
    if (!cmd || !s) return;
    const doc = state.doc;
    switch (cmd) {
      case 'delete': deleteSelection(); break;
      case 'connect-from': setMode('connect'); state.connectFrom = s.id; $('#mode-hint').textContent = '點擊終點節點（Esc 取消）'; render(); break;
      case 'autosize': mutate(() => { const n = M.nodeById(doc, s.id); delete n.width; delete n.height; M.updateNode(doc, s.id, { type: n.type }); }); renderProps(); break;
      case 'add-note': {
        const q = mutate(() => M.addNote(doc, { text: '註解', attachTo: s.id }));
        select('note', q.id); render(); focusField('text');
        break;
      }
      case 'new-region': {
        const r = mutate(() => { const reg = M.addRegion(doc, { kind: e.target.dataset.kind, members: [] }); M.setNodeRegion(doc, s.id, reg.id); return reg; });
        select('region', r.id); render();
        toast('已建立區域；在其他節點的屬性中選擇此區域即可加入');
        break;
      }
      case 'reset-edge': mutate(() => M.resetEdge(doc, doc.edges.find(x => x.id === s.id))); renderProps(); break;
      case 'reverse-edge': mutate(() => {
        const ed = doc.edges.find(x => x.id === s.id);
        const t = ed.from; ed.from = ed.to; ed.to = t;
        const ep=ed.sourceEndpoint;
        if(ed.targetEndpoint)ed.sourceEndpoint=ed.targetEndpoint;else delete ed.sourceEndpoint;
        if(ep)ed.targetEndpoint=ep;else delete ed.targetEndpoint;
        const sp = ed.sourcePin; if (ed.targetPin) ed.sourcePin = ed.targetPin; else delete ed.sourcePin;
        if (sp) ed.targetPin = sp; else delete ed.targetPin;
        M.resetEdge(doc, ed);
      }); renderProps(); break;
      case 'lane-left': case 'lane-right': mutate(() => M.moveLane(doc, s.id, cmd === 'lane-left' ? -1 : 1)); renderProps(); break;
    }
  });

  // ---------------------------------------------------------- metrics --
  let metricsTimer = 0;
  function scheduleMetrics() { clearTimeout(metricsTimer); metricsTimer = setTimeout(renderMetrics, 120); }
  function renderMetrics() {
    const doc = state.doc;
    if (!doc) return;
    const m = AL.computeMetrics(doc);
    const a = doc.meta.autoMetrics;
    const rows = [
      ['箭頭交叉', 'crossings', 'lower'], ['箭頭穿過節點', 'edgeNodeIntersections', 'zero'], ['節點重疊', 'nodeOverlaps', 'zero'],
      ['節點超出泳道', 'nodesOutsideLane', 'zero'], ['向上箭頭（迴圈）', 'upwardEdges'], ['彎折數', 'bends', 'lower'],
      ['總線長', 'totalEdgeLength', 'lower'], ['跨泳道距離', 'laneSpan', 'lower'],
    ];
    let h = `<tr><td></td><td class="cur muted small" style="font-weight:400">目前</td>${a ? '<td class="auto muted small">自動排版</td>' : ''}</tr>`;
    for (const [label, key, rule] of rows) {
      const cls = rule === 'zero' && m[key] > 0 ? 'bad' : (rule === 'lower' && a && m[key] < a[key]) ? 'good' : (rule === 'lower' && a && m[key] > a[key] && key === 'crossings') ? 'bad' : '';
      h += `<tr class="${cls}"><td>${label}</td><td class="cur">${m[key].toLocaleString()}</td>${a ? `<td class="auto muted">${(a[key] ?? '-').toLocaleString()}</td>` : ''}</tr>`;
    }
    h += `<tr><td>節點 / 連線 / 泳道</td><td class="cur">${m.nodes} / ${m.edges} / ${m.lanes}</td>${a ? '<td></td>' : ''}</tr>`;
    $('#metrics').innerHTML = h;
    const L = doc.meta.lastAutoLayout;
    const laneName = id => { const l = M.laneById(doc, id); return l ? l.name : id; };
    $('#layout-info').innerHTML = L ? `上次自動排版：${L.layers} 層、${L.dummyNodes} 個虛擬節點、反轉 ${L.reversedEdges} 條迴圈邊；
      泳道順序搜尋 (${L.laneSearch}) 評估 ${L.candidatesEvaluated} 種排列，耗時 ${L.timeMs} ms。<br>
      輸入順序：${L.laneOrderInput.map(laneName).map(esc).join(' → ')}<br>最佳順序：${L.laneOrder.map(laneName).map(esc).join(' → ')}` : '';
  }

  function updateStatus() {
    const doc = state.doc;
    const st = { auto: '智慧排版結果', structured: '結構化排版結果（PrettyAD）', modified: '已手動調整', restored: '由儲存檔還原' }[doc.meta.layoutState] || '';
    $('#doc-status').textContent = `${st}${state.dirty ? ' · 有未儲存的變更' : ' · 已儲存'}`;
    if (document.activeElement !== $('#doc-name')) $('#doc-name').value = state.name;
  }

  // --------------------------------------------------- file operations --
  function loadInput(data, name, quiet, loadOpts) {
    let res;
    try { res = GH.prepare(data, layoutOptions()); } catch (err) { toast('無法載入：' + err.message, 5000); return false; }
    rootDoc = res.doc; activityPath = loadOpts?.path || [];
    state.doc = GH.graphAt(rootDoc,activityPath);
    if (!state.doc) {activityPath=[]; state.doc=rootDoc;}
    state.name = name || (res.doc.meta && res.doc.meta.name) || 'untitled';
    savedBase=JSON.parse(JSON.stringify(rootDoc)); nestedSelection=null;
    ghView=GH.newView(rootDoc.meta.hierarchyView);
    if (activityPath.length) {
      ghView=GH.newView();
      try {ghView=GH.newView(JSON.parse(sessionStorage.getItem(childStorageKey())||'null'));}catch{}
    }
    hasFitted=!!ghView.viewport;
    if(ghView.viewport) state.view={...ghView.viewport};
    updateGHControls();
    state.undo = []; state.redo = []; state.sel = null; state.mode = 'select';
    state.dirty = loadOpts && loadOpts.clean ? false : res.mode !== 'restored';
    if (res.mode === 'auto') res.doc.meta.autoMetrics = AL.computeMetrics(res.doc);
    renderProps(); afterChange();
    clearTimeout(metricsTimer);
    renderMetrics();
    if (hasFitted) render(); else fit();
    if (!quiet) {
      const msg = {
        restored: '已還原儲存的排版（未重新自動排版）',
        partial: '已還原排版，並為沒有座標的節點找到位置',
        auto: `資料沒有座標 → 已執行智慧初始排版（${res.doc.meta.lastAutoLayout ? res.doc.meta.lastAutoLayout.timeMs + ' ms' : ''}）`,
      }[res.mode];
      toast(msg + (res.warnings.length ? `；${res.warnings.length} 則警告（見主控台）` : ''), 4200);
    }
    if (res.warnings.length) console.warn('Import warnings:\n' + res.warnings.join('\n'));
    return true;
  }
  function layoutOptions() { return { laneOrder: $('#opt-lanes').checked ? 'optimize' : 'keep' }; }
  function confirmDiscard() { return !state.dirty || confirm('目前有未儲存的變更，確定要放棄嗎？'); }

  async function save() {
    const name = ST.safeName($('#doc-name').value || state.name);
    state.name = name;
    if (isHierarchical()) rootDoc.meta.name=name; else state.doc.meta.name=name;
    try {
      let data=isHierarchical()?prepareShared():M.serialize(state.doc);
      if (isHierarchical()) {
        let latest=null;
        try {latest=await ST.load(name);}catch{}
        if(latest?.meta?.hierarchy && savedBase?.meta?.name===name) data=GH.serialize(GH.mergeSaved(savedBase,GH.prepare(data,layoutOptions()).doc,GH.prepare(latest,layoutOptions()).doc,{childView:activityPath.length>0}));
      }
      const res = await ST.save(name, data);
      if (isHierarchical()) {
        const oldView=ghView; rootDoc=GH.prepare(data,layoutOptions()).doc;
        state.doc=GH.graphAt(rootDoc,activityPath)||rootDoc; ghView=oldView;
        savedBase=JSON.parse(JSON.stringify(rootDoc));
        validateSelection(); renderProps(); render();
      }
      state.dirty = false;
      updateStatus();
      toast(`已儲存「${res.name}」到 ${res.where.join(' 與 ')}`);
    } catch (err) { toast(err.message, 5000); throw err; }
  }

  async function openDialog() {
    const dlg = $('#open-dialog');
    const ul = $('#saved-list');
    ul.innerHTML = '<li class="muted">讀取中…</li>';
    dlg.showModal();
    const items = await ST.list();
    ul.innerHTML = items.length ? items.map(it => `<li><div><b>${esc(it.name)}</b><div class="src">${it.sources.map(s => s === 'server' ? '伺服器' : '瀏覽器').join(' + ')} · ${esc(it.savedAt ? new Date(it.savedAt).toLocaleString() : '')}</div></div>
      <span><button type="button" data-open="${esc(it.name)}">開啟</button> <button type="button" data-del="${esc(it.name)}">刪除</button></span></li>`).join('')
      : '<li class="muted">尚未儲存任何圖。</li>';
  }
  $('#saved-list').addEventListener('click', async e => {
    const o = e.target.dataset.open, d = e.target.dataset.del;
    if (o) {
      if (!confirmDiscard()) return;
      try {
        if (loadInput(await ST.load(o), o)) {
          sampleSel.value = '';
          lastSampleValue = '';
          $('#open-dialog').close();
        }
      } catch (err) { toast(err.message); }
    } else if (d && confirm(`刪除「${d}」？`)) {
      await ST.remove(d); openDialog();
    }
  });

  $('#file-input').addEventListener('change', async e => {
    const f = e.target.files[0];
    e.target.value = '';
    if (!f || !confirmDiscard()) return;
    try {
      const data = JSON.parse(await f.text());
      if (loadInput(data, ST.safeName(f.name.replace(/\.json$/i, '')))) {
        sampleSel.value = '';
        lastSampleValue = '';
      }
    } catch (err) { toast('JSON 格式錯誤：' + err.message, 5000); }
  });

  function runAutoLayout() {
    if (state.doc.meta.layoutState === 'modified' && !confirm('重新自動排版會覆蓋目前的手動調整（可用「復原」還原）。確定？')) return;
    let info;
    mutate(() => {
      info = M.autoLayout(state.doc, layoutOptions());
      state.doc.meta.autoMetrics = AL.computeMetrics(state.doc);
    }, { keepState: true });
    fit();
    toast(`智慧排版完成：${state.doc.meta.autoMetrics.crossings} 個交叉、${info.layers} 層，評估 ${info.candidatesEvaluated} 種泳道順序（${info.timeMs} ms）`, 4500);
  }

  /**
   * PrettyAD's structured layout, rebuilt from the process algebra the
   * diagram was created from. If the structure is unchanged, only positions
   * and routes are replaced (text edits are kept).
   */
  function runStructuredLayout() {
    const src = state.doc.meta.source;
    if (!src || !src.processAlgebra) return;
    let fresh;
    try { fresh = M.prepare(UML.fromProcessAlgebra(src.processAlgebra, src.context, 'structured')).doc; } catch (err) { toast('結構化排版失敗：' + err.message, 5000); return; }
    const doc = state.doc;
    const ids = list => list.map(o => o.id).sort().join('\u0001');
    const same = ids(doc.nodes) === ids(fresh.nodes) && ids(doc.edges) === ids(fresh.edges) && ids(doc.lanes) === ids(fresh.lanes);
    if (!same && !confirm('圖的結構已和原本的程序代數不同（新增或刪除過節點、連線或泳道）。結構化排版會依程序代數重建整張圖，之後加入的元素會消失（可用「復原」還原）。確定？')) return;
    mutate(() => {
      if (same) {
        for (const l of doc.lanes) { const f = M.laneById(fresh, l.id); l.order = f.order; l.width = f.width; }
        for (const n of doc.nodes) { const f = M.nodeById(fresh, n.id); Object.assign(n, { x: f.x, y: f.y, width: f.width, height: f.height, lane: f.lane }); }
        for (const e of doc.edges) {
          const f = fresh.edges.find(x => x.id === e.id);
          Object.assign(e, { sourcePort: f.sourcePort, targetPort: f.targetPort, waypoints: f.waypoints, manual: f.manual });
        }
        for (const q of doc.notes || []) { const f = M.noteById(fresh, q.id); if (f) Object.assign(q, { x: f.x, y: f.y }); }
      } else {
        fresh.meta = Object.assign({}, doc.meta, { source: src });
        state.doc = fresh;
      }
      state.doc.meta.layoutState = 'structured';
      delete state.doc.meta.autoMetrics;
    }, { keepState: true });
    validateSelection(); renderProps(); fit();
    toast('已套用結構化排版（PrettyAD）');
  }

  // ------------------------------------------------- process algebra --
  const PA_EXAMPLES = UML.examples().filter(ex => !/^Invalid/.test(ex.category));
  const paDialog = $('#pa-dialog');
  function fillPA(ex) {
    $('#pa-source').value = ex.pa;
    $('#pa-context').value = JSON.stringify(ex.context || {}, null, 2);
    $('#pa-error').textContent = '';
  }
  function openPADialog(index) {
    const sel = $('#pa-example');
    if (!sel.options.length) {
      let h = '<option value="">（自行輸入）</option>', cat = null;
      UML.examples().forEach((ex, i) => {
        if (ex.category !== cat) { if (cat !== null) h += '</optgroup>'; cat = ex.category; h += `<optgroup label="${esc(cat)}">`; }
        h += `<option value="${i}">${esc(ex.name)}</option>`;
      });
      sel.innerHTML = h + '</optgroup>';
    }
    if (index != null) { sel.value = String(index); fillPA(UML.examples()[index]); }
    else if (!$('#pa-source').value) { sel.value = '0'; fillPA(UML.examples()[0]); }
    paDialog.showModal();
  }
  $('#pa-example').addEventListener('change', e => { if (e.target.value !== '') fillPA(UML.examples()[+e.target.value]); });
  /** Builds a document from process algebra; returns false (and shows why) on errors. */
  function loadProcessAlgebra(source, context, layout, name, loadOpts) {
    let input;
    try { input = UML.fromProcessAlgebra(source, context, layout); } catch (err) {
      const where = err.line ? `（第 ${err.line} 行第 ${err.column} 欄）` : '';
      return { error: `${err.stage === 'parse' || err.line ? '語法錯誤' : '語意錯誤'}${where}：${err.message}` };
    }
    loadInput(input, name, true, loadOpts);
    state.doc.meta.layoutState = layout === 'structured' ? 'structured' : 'auto';
    state.dirty = loadOpts && loadOpts.clean ? false : true;
    updateStatus();
    clearTimeout(metricsTimer);
    renderMetrics();
    toast(layout === 'structured' ? '已由程序代數建立（結構化排版 PrettyAD）' : '已由程序代數建立（智慧初始排版）', 4000);
    return { ok: true };
  }
  $('#pa-load').addEventListener('click', () => {
    let context = {};
    const raw = $('#pa-context').value.trim();
    if (raw) {
      try { context = JSON.parse(raw); } catch (err) { $('#pa-error').textContent = '互動定義不是合法的 JSON：' + err.message; return; }
    }
    if (!confirmDiscard()) return;
    const layout = ($('input[name=pa-layout]:checked') || {}).value || 'structured';
    const sel = $('#pa-example');
    const name = sel.value !== '' ? 'pa-' + ST.safeName(UML.examples()[+sel.value].name).toLowerCase() : 'process-algebra';
    const res = loadProcessAlgebra($('#pa-source').value, context, layout, name);
    if (res.error) { $('#pa-error').textContent = res.error; return; }
    paDialog.close();
    $('#sample-select').value = '';
    lastSampleValue = '';
  });

  // ------------------------------------------------------------ toolbar --
  $('.toolbar').addEventListener('click', e => {
    const b = e.target.closest('button');
    if (!b) return;
    switch (b.dataset.action) {
      case 'random': {
        if (!confirmDiscard()) return;
        const seed = Math.floor(Math.random() * 100000);
        const d = SAMPLES.randomDiagram({ nodes: 30, edges: 40, lanes: 4, loops: 2, seed });
        loadInput(d, d.name, false, { clean: true });
        $('#sample-select').value = '';
        lastSampleValue = '';
        break;
      }
      case 'process-algebra': openPADialog(); break;
      case 'auto-layout': runAutoLayout(); break;
      case 'structured-layout': runStructuredLayout(); break;
      case 'mode-add-node': setMode(state.mode === 'addNode' ? 'select' : 'addNode'); break;
      case 'mode-connect': setMode(state.mode === 'connect' ? 'select' : 'connect'); break;
      case 'add-lane': {
        const l = mutate(() => M.addLane(state.doc, '新泳道 ' + (state.doc.lanes.length + 1)));
        select('lane', l.id); render(); focusField('name');
        break;
      }
      case 'add-note': {
        const s = state.sel;
        const attach = s && (s.kind === 'node' || s.kind === 'region') ? s.id : undefined;
        const q = mutate(() => M.addNote(state.doc, { text: '註解', attachTo: attach }));
        select('note', q.id); render(); focusField('text');
        break;
      }
      case 'delete': deleteSelection(); break;
      case 'undo': undo(); break;
      case 'redo': redo(); break;
      case 'save': save().catch(()=>{}); break;
      case 'open': openDialog(); break;
      case 'import': $('#file-input').click(); break;
      case 'export-json': exportJSON(); break;
      case 'export-svg': exportSVG(); break;
      case 'export-png': exportPNG(); break;
      case 'zoom-in': zoomBy(1.18); break;
      case 'zoom-out': zoomBy(1 / 1.18); break;
      case 'fit': fit(); break;
    }
  });
  const sampleSel = $('#sample-select');
  let lastSampleValue = 'order-fulfilment';
  sampleSel.innerHTML = '<option value="">—</option><optgroup label="圖資料（智慧初始排版）">' +
    SAMPLES.list.map(s => `<option value="${s.name}">${esc(s.title)}</option>`).join('') + '</optgroup>' +
    '<optgroup label="GH Hierarchical Activity Diagrams">' + GHS.map(s=>`<option value="${esc(s.name)}">${esc(s.title)}</option>`).join('') + '</optgroup>' +
    '<optgroup label="程序代數範例（結構化排版）">' +
    PA_EXAMPLES.map(ex => `<option value="pa:${UML.examples().indexOf(ex)}">${esc(ex.name)}</option>`).join('') + '</optgroup>';
  function loadSample(value) {
    const gh=GHS.find(s=>s.name===value);
    if(gh)return loadInput(gh,value,false,{clean:true});
    if (value.startsWith('pa:')) {
      const ex = UML.examples()[+value.slice(3)];
      if (!ex) return false;
      const res = loadProcessAlgebra(ex.pa, ex.context, 'structured', 'pa-' + ST.safeName(ex.name).toLowerCase(), { clean: true });
      if (res.error) toast(res.error, 6000);
      return !res.error;
    }
    return loadInput(SAMPLES.get(value), value, false, { clean: true });
  }
  sampleSel.addEventListener('change', () => {
    if (!sampleSel.value) return;
    if (!confirmDiscard()) { sampleSel.value = lastSampleValue; return; }
    if (loadSample(sampleSel.value)) lastSampleValue = sampleSel.value;
    else sampleSel.value = lastSampleValue;
  });
  $('#doc-name').addEventListener('change', e => { state.name = ST.safeName(e.target.value); state.dirty = true; updateStatus(); });
  const onResize = () => { if (!destroyed) requestRender(); };
  window.addEventListener('resize', onResize);

  // ------------------------------------------------------------ startup --
  (async function start() {
    sampleSel.value = 'order-fulfilment';
    lastSampleValue = 'order-fulfilment';
    try {
      const query=new URLSearchParams(window.location.search).get('gh-child');
      if(query) {
        const child=JSON.parse(query), data=await ST.load(child.name);
        if(!destroyed && loadInput(data,child.name,true,{clean:true,path:child.path})) {sampleSel.value='';return;}
      }
    } catch(err) {toast('子活動讀取失敗：'+err.message);}
    if(!destroyed) loadInput(SAMPLES.get('order-fulfilment'), 'order-fulfilment', true, { clean: true });
  }());

  function importJsonText(text, filename) {
    const data = JSON.parse(text);
    const baseName = ST.safeName(String(filename || 'activity').replace(/\.json$/i, ''));
    const ok = loadInput(data, baseName);
    if (ok) {
      sampleSel.value = '';
      lastSampleValue = '';
    }
    return ok;
  }

  return {
    render,
    fit,
    resume(){closeGHMenu();if(!hasFitted)fit();else render();},
    importJsonText,
    destroy() {
      destroyed = true;
      clearTimeout(toastTimer);
      clearTimeout(metricsTimer);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('resize', onResize);
    },
  };
};
