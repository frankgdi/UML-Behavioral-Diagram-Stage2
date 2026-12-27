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
  // UML node kinds (PrettyAD symbols) with their names in the editor
  const TYPES = [
    ['action', '動作 Action'], ['call', '呼叫行為 CallBehaviorAction'], ['accept', '接收事件 AcceptEventAction'],
    ['acceptTime', '時間事件 AcceptTimeEvent'], ['send', '送出訊號 SendSignalAction'], ['raise', '拋出例外 RaiseException'],
    ['structuralFeature', '結構特徵動作 Structural Feature Action'],
    ['linkAction', '連結動作 Link Action'],
    ['object', '物件 Object node'], ['centralBuffer', '中央緩衝 «centralBuffer»'], ['dataStore', '資料儲存 «datastore»'],
    ['initial', '起始 Initial'], ['activityFinal', '活動結束 Activity final'], ['flowFinal', '流程結束 Flow final'],
    ['connector', '連接點 Connector'], ['decision', '決策 Decision'], ['merge', '合併 Merge'], ['fork', '分叉 Fork'], ['join', '匯合 Join'],
  ];
  const TYPE_NAME = Object.fromEntries(TYPES);
  const isDataAction = type => opts.semantic?.actions?.isDataAction(type);
  const hasBoundPins = type => isDataAction(type) || ['send', 'raise', 'accept'].includes(type);
  const OBJECT_KINDS = ['object', 'centralBuffer', 'dataStore'];
  const EDGE_KIND_NAMES = [['control', '控制流 Control flow'], ['object', '物件流 Object flow'], ['interrupt', '中斷 Interrupting edge'], ['exception', '例外處理 Exception handler']];
  const HEADER = AL.DEFAULTS.laneHeaderHeight;
  const $ = sel => rootEl.querySelector(sel);
  const $$ = sel => rootEl.querySelectorAll(sel);
  const svg = $('#canvas');
  let destroyed = false;

  const state = {
    doc: null, name: 'untitled', projection: null,
    sel: null,               // {kind: 'node'|'edge'|'lane'|'region'|'note'|'hierarchy', id}
    mode: 'select',          // 'select' | 'addNode' | 'connect'
    connectFrom: null,
    view: { x: 30, y: 20, k: 1 },
    undo: [], redo: [], documentId: 0, revision: 0, savedRevision: 0, savedName: 'untitled',
    drag: null, hover: null, lastDown: null,
  };
  // Group I&P subactivity hierarchies (pure logic + scoped UI on top of this editor)
  const HL = window.ActivityHierarchy;
  let navigation;
  const HU = window.ActivityHierarchyUI.create({
    rootEl, svg, state, navigation:()=>navigation, isActive, infoAt, selected, select, render, renderProps, fit, mutate, toast, save,
  });

  navigation=window.ActivityNavigation({svg,state,HU,render,toast});
  // ------------------------------------------------------------ utils --
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const r1 = v => Math.round(v * 10) / 10;
  let nextRevision = 0;
  const snapshot = () => ({
    doc: JSON.stringify(state.doc), projection: JSON.stringify(state.projection), revision: state.revision,
  });
  const isDirty = () => state.revision !== state.savedRevision || state.name !== state.savedName;
  function markSaved(revision = state.revision, name = state.name) {
    state.savedRevision = revision;
    state.savedName = name;
    updateStatus();
  }
  let toastTimer = 0;
  function toast(msg, ms) {
    const t = $('#toast');
    t.textContent = msg; t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), ms || 3200);
  }
  function selected(kind, id) {
    return window.umlGraphicalEditing?.isEditorSelection(state.sel, kind, id)
      ?? Boolean(state.sel && state.sel.kind === kind && state.sel.id === id);
  }
  function select(kind, id) {
    const next = kind ? { kind, id } : null;
    const changed = window.umlGraphicalEditing?.sameEditorSelection(state.sel, next)
      ? false
      : JSON.stringify(next) !== JSON.stringify(state.sel);
    state.sel = next;
    if (changed) renderProps();
  }

  // -------------------------------------------------------- undo / commit --
  function commit(before, change) {
    const doc = change?.doc ?? state.doc;
    let projection = change?.projection ?? state.projection;
    if (before.doc === JSON.stringify(doc) && before.projection === JSON.stringify(projection)) return;
    const previous = JSON.parse(before.doc);
    try { M.validateCombined(doc); }
    catch (error) {
      state.doc = previous;
      validateSelection(); afterChange(); renderProps();
      toast(error.message, 5000);
      return false;
    }
    if (projection?.path === 'partitions') {
      try {
        M.attachBoundaries(doc);
        if (!change?.projection) projection = opts.semantic.editPartitions(projection,doc);
        opts.semantic.verifyPreview(doc,projection);
      } catch (err) {
        state.doc = previous;
        validateSelection(); afterChange(); renderProps();
        toast(err.message,5000);
        return false;
      }
    }
    if (projection?.path === 'data') {
      try {
        M.attachBoundaries(doc);
        for (const edge of doc.edges) {
          if (!edge.manual && M.nodeById(doc, edge.to)?.type === 'centralBuffer') M.resetEdge(doc, edge);
        }
        projection = opts.semantic.editData(projection, doc);
        opts.semantic.verifyPreview(doc, projection);
      } catch (error) {
        state.doc = previous;
        validateSelection(); afterChange(); renderProps();
        toast(error.message, 5000);
        return false;
      }
    }
    if (projection?.path === 'branches') {
      try {
        projection = opts.semantic.editBranches(projection, doc);
        opts.semantic.verifyPreview(doc, projection);
      } catch (error) {
        state.doc = previous;
        validateSelection(); afterChange(); renderProps();
        toast('分支變更遭拒，請保留終止節點與延續路徑。' + error.message, 5000);
        return;
      }
    }
    if (projection?.path === 'handlers') {
      projection = withHandlerAnnotations(projection, doc);
      try { opts.semantic.verifyPreview(doc, projection); }
      catch (err) {
        state.doc = previous;
        validateSelection(); afterChange(); renderProps();
        toast('此操作會破壞處理範圍，請使用處理器設定或修改 PA。', 5000);
        return;
      }
    }
    const wasSynced = projection?.path === 'semantic' && !projection.stale;
    if (wasSynced && !change?.fresh) {
      const margins=(doc.regions || []).filter(r=>r.padding!=null).map(r=>[r.id,r.padding]);
      if (margins.length || projection.regionPadding)
        projection={...projection,regionPadding:margins.length?Object.fromEntries(margins):undefined};
      const notes = (doc.notes || []).map(({ id, text, attachTo }) => ({ id, text, ...(attachTo && { attachTo }) }));
      if (JSON.stringify(notes) !== JSON.stringify(projection.notes || [])) projection = { ...projection, notes };
    }
    if (doc.hierarchies && doc.hierarchies.length) {
      // Edits must keep every subactivity valid (single entry, no split fork/join, ...).
      const validation = HL.validateDocument(doc);
      if (!validation.ok) {
        const message = '子活動保護（Hierarchy protected）：' + validation.message;
        if (change?.doc) throw new Error(message);
        state.doc = previous;
        validateSelection(); afterChange(); renderProps();
        if (change && change.hierarchyEdit) throw new Error(message);
        toast(message, 5000);
        return;
      }
      if (doc.meta.processAlgebraSynchronized === true &&
          HL.semanticSignature(previous) !== HL.semanticSignature(doc)) {
        doc.meta.processAlgebraSynchronized = false;
      }
      HL.refresh(doc);
    }
    if (change?.rerouteObstructions) {
      const n = M.nodeById(doc, change.movedId || state.sel?.id);
      if (n && M.plainLanes(doc)) {
        const overlap = doc.nodes.some(b => b !== n && n.x < b.x + b.width && b.x < n.x + n.width &&
          n.y < b.y + b.height && b.y < n.y + n.height);
        if (overlap && !change.free) {
          M.constrainNode(doc,n);
          M.updateEdgesForNode(doc,n.id);
          toast('節點重疊，已移到同泳道的鄰近空位。按住 Shift 拖曳可自由放置。', 5000);
        } else if (overlap) toast('節點重疊，請檢查連線或按 Ctrl+Z 復原。', 5000);
      }
      M.rerouteObstructedEdges(doc, previous.nodes);
    }
    if (M.plainLanes(doc) && (change?.rerouteObstructions || change?.checkRoutes)) {
      const quality = AL.computeMetrics(doc);
      if (quality.sourcePenetrations || quality.targetPenetrations || quality.illegalDiagonals ||
          quality.nodesOutsideLane || quality.edgeNodeIntersections) {
        const prior = AL.computeMetrics(previous);
        const newHit = edge => {
          if (!quality.edgeNodeIntersections) return false;
          const path = M.edgePoints(doc, edge);
          const old = previous.edges.find(e => e.id === edge.id);
          return doc.nodes.some(n => {
            if (n.id === edge.from || n.id === edge.to || !AL.pathHitsBox(path, n)) return false;
            const beforeNode = M.nodeById(previous, n.id);
            return !old || !beforeNode || !AL.pathHitsBox(M.edgePoints(previous, old), beforeNode);
          });
        };
        if (['sourcePenetrations','targetPenetrations','illegalDiagonals','nodesOutsideLane']
          .some(k => quality[k] > prior[k]) ||
            doc.edges.some(edge => !edge.manual && newHit(edge))) {
          state.doc = previous;
          validateSelection(); afterChange(); renderProps();
          toast('此位置無可用的正交路徑，已還原。請保留端點空間或調整線段。', 5000);
          return false;
        }
        if (doc.edges.some(edge => edge.manual && newHit(edge)))
          toast('保留手動路徑。連線穿過節點，請移動線段或按 Ctrl+Z 復原。', 5000);
      }
    }
    const changeKind = window.umlGraphicalEditing?.classifyEdit(
      previous, doc, activityBehavior, activityLayout,
    );
    if (!change?.fresh && (change?.projection || (changeKind
      ? changeKind === 'behavior' || changeKind === 'mixed'
      : activityBehavior(previous) !== activityBehavior(doc)))) {
      if (doc.meta.source && !(projection?.path === 'data' && projection.source === '')) doc.meta.sourceStale = true;
      // Hierarchy commands only change validated membership records, not the underlying graph.
      if (!change?.projection && !change?.hierarchyEdit && projection?.path === 'semantic' && !projection.stale) {
        projection = { ...projection, stale: true };
      }
    }
    state.doc = doc;
    state.projection = projection;
    state.undo.push(before);
    if (state.undo.length > 150) state.undo.shift();
    state.redo = [];
    state.revision = ++nextRevision;
    if (!change?.keepState) doc.meta.layoutState = 'modified';
    afterChange();
    if (wasSynced && projection.stale) renderProps();
  }
  function withHandlerAnnotations(projection, doc) {
    const byId = new Map(doc.edges.map(e => [e.id, e]));
    const edges = projection.graph.edges.map(e => {
      const current = byId.get(e.id);
      const next = { ...e, weight: current?.weight, probability: current?.probability };
      if (e.loopBounds && current?.loopBounds) {
        if (e.constraint === UML.PrettyAD.loopBoundLabel(e.loopBounds) && !current.constraint) delete next.constraint;
        next.loopBounds = { ...current.loopBounds };
      }
      return next;
    });
    return { ...projection, graph: { ...projection.graph, edges } };
  }
  function activityBehavior(doc) {
    return JSON.stringify([
      doc.nodes.map(({ x, y, width, height, ...node }) => node),
      doc.edges.map(({ waypoints, manual, sourcePort, targetPort, ...edge }) => edge),
      (doc.regions || []).map(({ padding, ...region }) => region),
      ...(state.projection?.path === 'semantic' ? [] : [(doc.notes || []).map(({ x, y, width, height, ...note }) => note)]),
      doc.lanes.map(({ id, name, implicit }) => [id, name, implicit]).sort(),
      doc.meta?.source?.context ?? doc.meta?.context,
      HL.semanticSignature(doc),
    ]);
  }
  function activityLayout(doc) {
    return [
      doc.nodes.map(({ x, y, width, height }) => [x, y, width, height]),
      doc.edges.map(({ waypoints, manual, sourcePort, targetPort }) => [waypoints, manual, sourcePort, targetPort]),
      (doc.regions || []).map(r => r.padding),
      doc.lanes.map(({ x, width, order }) => [x, width, order]),
      (doc.notes || []).map(({ x, y, width, height }) => [x, y, width, height]),
    ];
  }
  function mutate(fn, opts) {
    if (HU.active() && !(opts && opts.acceptHierarchyDraft)) return undefined;
    const before = snapshot();
    const res = fn();
    commit(before, opts);
    return res;
  }
  function undo() {
    if (HU.active() || !state.undo.length) return;
    HU.reset();
    if (!restorePartName(state.undo.at(-1),state.redo)) return;
    restoreHistoryDocument(state.undo.pop());
    validateSelection(); afterChange(); renderProps();
  }
  function redo() {
    if (HU.active() || !state.redo.length) return;
    HU.reset();
    if (!restorePartName(state.redo.at(-1),state.undo)) return;
    restoreHistoryDocument(state.redo.pop());
    validateSelection(); afterChange(); renderProps();
  }
  function restoreHistoryDocument(saved) {
    state.doc = JSON.parse(saved.doc);
    state.projection = JSON.parse(saved.projection);
    state.revision = saved.revision;
  }
  function validateSelection() {
    const s = state.sel;
    if (!s) return;
    const list = { node: state.doc.nodes, edge: state.doc.edges, lane: state.doc.lanes, region: state.doc.regions || [], note: state.doc.notes || [], hierarchy: state.doc.hierarchies || [] }[s.kind] || [];
    if (!list.some(o => o.id === s.id)) state.sel = null;
  }
  function afterChange() {
    // A commit or history restore can reuse the same id at the same coordinates.
    resetClickSequence();
    M.syncLanes(state.doc);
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
      s += `<g transform="translate(0 ${UML.partitionHeader(doc)})">`;
      s += `<rect class="lane-header ${sel ? 'selected' : ''}" data-kind="lane-header" data-id="${esc(l.id)}" x="${l.x}" y="0" width="${l.width}" height="${HEADER}"><title>${esc(l.name)}：拖曳可改變泳道順序，雙擊改名</title></rect>`;
      if (i > 0) s += `<g class="lane-btn" data-kind="lane-left" data-id="${esc(l.id)}"><title>左移泳道</title><rect x="${l.x + 2}" y="4" width="18" height="22"/><text x="${l.x + 11}" y="19" text-anchor="middle">◀</text></g>`;
      if (i < lanes.length - 1) s += `<g class="lane-btn" data-kind="lane-right" data-id="${esc(l.id)}"><title>右移泳道</title><rect x="${l.x + l.width - 20}" y="4" width="18" height="22"/><text x="${l.x + l.width - 11}" y="19" text-anchor="middle">▶</text></g>`;
      s += '</g>';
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

  function hitMarkup(doc, frames) {
    let s = HU.hitMarkup(frames);
    for (const r of doc.regions || []) {
      const b = UML.regionBox(doc, r);
      if (!b) continue;
      s += `<rect class="region-hit" data-kind="region" data-id="${esc(r.id)}" x="${r1(b.x)}" y="${r1(b.y)}" width="${r1(b.width)}" height="${r1(b.height)}" rx="14"><title>${r.kind === 'expansion' ? '擴展區域' : r.kind === 'structured' ? '結構化節點' : '可中斷區域'}（點選邊框）</title></rect>`;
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
    let s = HU.overlayMarkup(doc);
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
        for (let i = 0; i + 1 < pts.length; i++) {
          const a = pts[i], b = pts[i + 1];
          const len = Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
          // Keep short legs draggable without drawing a full-size grip over the bend.
          if (len < 2) continue;
          const size = len < 8 ? len : 10;
          const h = Math.abs(a.y - b.y) < 0.5;
          const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
          s += `<rect class="seg-handle ${h ? 'h' : 'v'}" data-kind="seg" data-id="${esc(e.id)}" data-index="${i}" x="${mx - size / 2}" y="${my - size / 2}" width="${size}" height="${size}"><title>${h ? '上下' : '左右'}拖曳移動此段</title></rect>`;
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

  function visibleDocument(doc, view) {
    const visible = new Set(view.nodeIds);
    const nodes = doc.nodes.filter(node => visible.has(node.id));
    const projected = { ...doc, nodes };
    const regions = (doc.regions || []).filter(region => UML.regionBox(projected, region));
    for (const region of regions) visible.add(region.id);
    const edges = doc.edges.filter(edge => visible.has(edge.from) && visible.has(edge.to));
    const notes = (doc.notes || []).filter(note => note.attachTo ? visible.has(note.attachTo) : view.currentId === null);
    const selection = state.sel;
    if (!view.selectionVisible || (selection && (
      (selection.kind === 'edge' && !edges.some(edge => edge.id === selection.id)) ||
      (selection.kind === 'note' && !notes.some(note => note.id === selection.id)) ||
      (selection.kind === 'region' && !visible.has(selection.id))
    ))) select(null);
    if (!visible.has(state.hover)) state.hover = null;
    if (!visible.has(state.connectFrom)) state.connectFrom = null;
    return { ...projected, regions, edges, notes };
  }

  function render() {
    const doc = state.doc;
    if (!doc) return;
    const v = state.view;
    const view = HU.project(doc);
    const shown = M.combinedView(M.handlerView(view ? visibleDocument(doc, view) : doc, state.projection?.collapsed));
    let drawing = '';
    try {
      const model = view ? UML.toPadModel(shown, e => M.edgePoints(shown, e)) : M.toDrawing(shown);
      drawing = UML.drawingMarkup(model);
    } catch (err) { console.error(err); drawing = ''; toast('繪圖錯誤：' + err.message, 5000); }
    const frames = HU.frames(doc, view);
    svg.innerHTML =
      `<g id="vp" transform="translate(${r1(v.x)} ${r1(v.y)}) scale(${v.k})">` +
      `<g class="lanes">${laneMarkup(doc)}</g>` +
      `<g class="drawing" pointer-events="none">${drawing}</g>` +
      `<g class="hierarchies" pointer-events="none">${HU.frameMarkup(frames, false, view)}</g>` +
      `<g class="hits">${hitMarkup(shown, frames)}</g>` +
      `<g class="lane-ui">${laneUiMarkup(doc)}</g>` +
      `<g class="overlay">${overlayMarkup(shown)}</g></g>`;
    navigation.paint(frames,view);
    svg.setAttribute('class', 'mode-' + state.mode + (state.drag && state.drag.type === 'pan' ? ' panning' : ''));
    $('#zoom-label').textContent = Math.round(v.k * 100) + '%';
    $$('[data-mode]').forEach(b => b.classList.toggle('active', b.dataset.mode === state.mode));
    $('[data-action=undo]').disabled = !state.undo.length;
    $('[data-action=redo]').disabled = !state.redo.length;
    const back = $('[data-action=hierarchy-back]');
    const resetView = $('[data-action=hierarchy-reset-view]');
    if (back) back.disabled = !view?.currentId;
    if (resetView) resetView.disabled = !view && !navigation.active();
    const depth = $('#activity-depth');
    if (depth) {
      const n = view?.state.depth;
      if (n && !depth.querySelector('option[value="' + n + '"]')) depth.add(new Option('展開 ' + n + ' 層', String(n)));
      depth.value = n ?? '';
      depth.disabled = !doc.hierarchies?.length;
    }
    const scope = $('#activity-root');
    if (scope) {
      const h = view?.currentId && HL.get(doc, view.currentId);
      scope.textContent = h ? '聚焦 · ' + (h.name || h.id) : '';
      scope.title = scope.textContent;
    }
    const src = doc.meta && doc.meta.source && doc.meta.source.processAlgebra;
    $('[data-action=structured-layout]').hidden = !src;
  }
  function applyView() {
    navigation.mark();
    const vp = svg.querySelector('#vp');
    const v = state.view;
    if (vp) vp.setAttribute('transform', `translate(${r1(v.x)} ${r1(v.y)}) scale(${v.k})`);
    $('#zoom-label').textContent = Math.round(v.k * 100) + '%';
  }
  function zoomBy(factor) {
    const rect = svg.getBoundingClientRect();
    const mx = rect && rect.width > 0 ? rect.width / 2 : 400;
    const my = rect && rect.height > 0 ? rect.height / 2 : 300;
    const v = state.view;
    const zoom = window.umlGraphicalEditing?.zoomViewportAt;
    if (zoom) {
      const next = zoom({ x: v.x, y: v.y, scale: v.k }, { x: mx, y: my }, factor, { min: 0.15, max: 128 });
      v.x = next.x; v.y = next.y; v.k = next.scale;
    } else {
      const k = Math.min(128, Math.max(0.15, v.k * factor));
      v.x = mx - (mx - v.x) * k / v.k;
      v.y = my - (my - v.y) * k / v.k;
      v.k = k;
    }
    applyView();
  }
  function drawingBounds(doc) {
    const AD = UML.PrettyAD;
    const b = AD.geometry.bounds(AD.renderer.complete(M.toDrawing(doc)));
    const W = doc.lanes.reduce((s, l) => s + l.width, 0) || 400;
    const H = doc.lanes.length ? doc.lanes[0].height : 400;
    return { l: Math.min(0, b.l), t: Math.min(0, b.t), r: Math.max(W, b.r), b: Math.max(H, b.b) };
  }
  // An inactive tab has a zero-size SVG. Keep the request until it is visible.
  // Later resizes use the live pan, including any edits since recall.
  let pendingView = null;
  let originalExtent = false;
  function syncCanvas() {
    const { width, height } = svg.parentElement.getBoundingClientRect();
    if (destroyed || !state.doc || width < 40 || height < 40) return;
    const request = pendingView;
    pendingView = null;
    const v = opts.frame?.(svg, { x: state.view.x, y: state.view.y, scale: state.view.k },
      originalExtent ? 'original-extent' : 'keep-center', request?.camera);
    if (request && !request.camera) return fit();
    if (v) state.view = { x: v.x, y: v.y, k: v.scale };
    if (request) render();
    else if (v) applyView();
  }
  function restoreView(work) {
    resetClickSequence();
    if (work) HU.restoreView(work.display);
    state.sel = state.hover = state.connectFrom = null;
    pendingView = { camera: work?.camera ?? null };
    renderProps();
    syncCanvas();
  }
  function fit() {
    const doc = state.doc;
    const rect = svg.getBoundingClientRect();
    if (!doc || !rect || rect.width < 40 || rect.height < 40) return;
    const view = HU.project(doc);
    const frames = view?.currentId ? HU.frames(doc, view) : [];
    // In a focused view the outer visible frame encloses the content. Keep the
    // original diagram-wide fit for normal canvas and collapse-only views.
    const g = frames.find(h => h.id === view?.currentId)?.geometry;
    const b = g ? { l: g.x, t: g.y, r: g.x + g.width, b: g.y + g.height } : drawingBounds(doc);
    const W = b.r - b.l, H = b.b - b.t;
    const k = Math.min(1.4, Math.max(1,rect.width - 40) / W, Math.max(1,rect.height - 40) / H);
    state.view = { k, x: Math.max(20, (rect.width - W * k) / 2) - b.l * k, y: 20 - b.t * k };
    render();
  }

  // ----------------------------------------------------------- export --
  function snapshotForSave(project = false) {
    flushInspector();
    const snapshot = M.serialize(M.clone(state.doc));
    navigation.save(snapshot,project);
    return opts.semantic?.save ? opts.semantic.save(snapshot, state.projection) : snapshot;
  }
  function exportJSON() {
    try { download(ST.safeName(state.name) + '.json', JSON.stringify(snapshotForSave(), null, 2), 'application/json'); }
    catch (error) { toast(error.message, 5000); }
  }
  function exportSVGText() {
    const text = UML.exportSVG(M.toDrawing(M.handlerView(state.doc, state.projection?.collapsed)), state.name);
    const frames = HU.frameMarkup(HU.frames(state.doc), true);
    return frames ? text.replace(/<\/svg>$/, `<g class="hierarchies">${frames}</g></svg>`) : text;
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
    state.objectFlow = false;
    state.mode = mode;
    state.connectFrom = null;
    const hint = $('#mode-hint');
    const text = mode === 'addNode' ? '點擊泳道放置新節點（Esc 取消）' : mode === 'connect' ? '點擊起點節點，再點擊終點節點（Esc 取消）' : '';
    hint.hidden = !text; hint.textContent = text;
    render();
  }

  const dataMode = () => state.projection?.path === 'data';
  const partitionMode = () => state.projection?.path === 'partitions';
  function restorePartName(saved, stack) {
    const reverse = snapshot();
    if (saved.partRename) {
      const {id,from,name} = saved.partRename;
      try { opts.semantic.renamePart(id,name,from); }
      catch (err) { toast(err.message); return false; }
      reverse.partRename = {id,from:name,name:from};
    }
    stack.push(reverse);
    return true;
  }

  function applyPartition(projection, layout, rename) {
    const before = snapshot();
    const input = opts.semantic.fresh(projection,layout,UML);
    copyMembership(input);
    const {doc} = prepareInput(input);
    opts.semantic.verifyPreview(doc,projection);
    if (rename) {
      opts.semantic.renamePart(rename.id,rename.from,rename.name);
      before.partRename = rename;
    }
    doc.meta.name = state.name;
    doc.meta.sourceStale = true;
    doc.meta.layoutState = layout === 'structured' ? 'structured' : 'auto';
    commit(before,{doc,projection,keepState:true});
    validateSelection(); renderProps(); fit();
    return true;
  }
  function refreshPartitionTargets() {
    if (!partitionMode() || state.projection.graph.plan.modelId !== 'project.structure') return;
    const targets = opts.semantic.structuralParts();
    if (!targets || JSON.stringify(targets) === JSON.stringify(state.projection.graph.plan.targets)) return;
    const next = structuredClone(state.projection);
    next.graph.plan.targets = targets;
    try { applyPartition(next,state.doc.meta.partitionLayout); }
    catch (err) { toast(err.message,5000); }
  }
  function partitionAction(action,id,value,newId) {
    try {
      const current = state.projection;
      const plan = current.graph.plan;
      const projection = opts.semantic.changePartition(current,{action,id,value,newId,nodeId:state.sel?.id});
      const rename = action === 'renameTarget' && plan.modelId === 'project.structure'
        ? {id,from:plan.targets.find(t => t.id === id).name,name:value} : null;
      return applyPartition(projection,state.doc.meta.partitionLayout,rename);
    } catch (err) { toast(err.message,5000); renderProps(); return false; }
  }

  function partitionInspector(selection) {
    const plan = state.projection.graph.plan;
    const group = id => plan.parts.some(x => x.parent === id);
    const label = part => (plan.targets.find(t => t.id === part.objectId)?.name || part.name) + ' · ' + part.id;
    const attr = (action,id) => `data-partition-action="${action}" data-key="${esc(id)}"`;
    const button = (action,id,title,value='') => `<button ${attr(action,id)} value="${esc(value)}">${title}</button>`;
    const field = (action,id,title,value) => `<div class="row"><label>${title}</label><input type="text" ${attr(action,id)} value="${esc(value)}"></div>`;
    let html = '<h2>活動分區</h2>';
    if (selection.kind === 'node') {
      const m = plan.members.find(x => x.nodeId === selection.id);
      if (!m) return '';
      for (const d of plan.dimensions) {
        const list = plan.parts.filter(p => p.dimension === d.id);
        const lanes = list.filter(p => !group(p.id));
        const active = m.lanes.find(id => lanes.some(p => p.id === id));
        html += `<div class="row"><label>${esc(d.name)}</label><select ${attr('assign',d.id)}>${lanes.map(p => opt(p.id,label(p),active)).join('')}</select></div>`;
        html += `<p class="muted small">${m.explicit.includes(active) ? '明示指派' : '推導指派'}</p>`;
        for (const p of list) {
          const toggle = (action,text,checked) => `<label><input type="checkbox" ${attr(action,p.id)} ${checked ? 'checked' : ''}> ${text}</label>`;
          html += `<div class="partition-rule"><span>${esc(label(p))}</span>${group(p.id) ? '' : toggle('include','成員',m.lanes.includes(p.id))}${toggle('exclude','排除',m.excluded.includes(p.id))}</div>`;
        }
      }
      return html;
    }
    if (plan.dimensions.length > 1) html += button('swap','','交換列與欄');
    else html += button('addDimension','','新增維度','新維度');
    html += `<p class="muted small">${plan.modelId === 'project.structure' ? '共用 Structure Library' : '本機 Station 範例'}</p>`;
    for (const d of plan.dimensions) {
      html += field('dimension',d.id,'維度',d.name);
      html += button('add',d.id,'新增泳道','新泳道');
      const list = plan.parts.filter(p => p.dimension === d.id);
      for (const p of list) {
        const expanded = p.id === selection.id;
        html += `<details class="partition-item" data-part-id="${esc(p.id)}" ${expanded ? 'open' : ''}><summary>${group(p.id) ? '群組' : '泳道'} · ${esc(label(p))}</summary>`;
        const relatives = list.filter(x=>x.id===p.parent || x.parent===p.id);
        for (const relative of relatives) html += '<button data-jump-part="'+esc(relative.id)+'">'+
          (relative.id===p.parent?'父層':'子層')+' · '+esc(label(relative))+'</button>';
        if (!p.objectId) html += field('name',p.id,'名稱',p.name);
        html += `<div class="row"><label>父分區</label><select ${attr('parent',p.id)}>${opt('','最上層',p.parent || '')}${list.filter(x => x.id !== p.id).map(x => opt(x.id,label(x),p.parent)).join('')}</select></div>`;
        html += `<div class="btn-row">${button('move',p.id,'前移','-1')}${button('move',p.id,'後移','1')}${button('child',p.id,'新增子分區','子分區')}${button('delete',p.id,'刪除')}</div>`;
        for (const action of ['allocation','objectId']) {
          const id = p[action] || '';
          const target = plan.targets.find(t => t.id === id);
          const missing = id && !target ? opt(id,'未解析 · ' + id,id) : '';
          html += `<div class="row"><label>${action === 'allocation' ? '«allocate»' : '來源物件'}</label><select ${attr(action,p.id)}>${opt('','無',id)}${missing}${plan.targets.map(t => opt(t.id,t.name+' · '+t.id,id)).join('')}</select></div>`;
          if (target) html += plan.modelId === 'project.structure' && !opts.semantic.structuralParts?.()
            ? '<small>未連接結構庫，顯示已儲存的名稱</small>'
            : field('renameTarget',target.id,'結構零件',target.name);
        }
        html += '</details>';
      }
    }
    return html;
  }
  function handlePartition(event) {
    const control = event.target;
    if (event.type==='click' && partitionMode() && control.dataset.jumpPart) {
      const item = [...propsBox.querySelectorAll('[data-part-id]')].find(el=>el.dataset.partId===control.dataset.jumpPart);
      if (item) {
        item.open = true;
        item.querySelector('summary').focus();
        item.scrollIntoView({block:'nearest'});
      }
      return;
    }
    const {partitionAction:action,key} = control.dataset;
    if (!partitionMode() || !action || (event.type === 'click') !== (control.tagName === 'BUTTON')) return;
    const value = control.type === 'checkbox' ? (control.checked ? 'on' : 'off') : control.value.trim();
    partitionAction(action,key,value,crypto.randomUUID());
  }

  function synced() {
    return state.projection?.path === 'semantic' && !state.projection.stale;
  }

  // Only publish the draft after semantic, projection and hierarchy checks pass.
  function structural(change) {
    if (HU.active()) return false;
    const candidate = structuredClone(state.doc);
    try {
      const commands = change(candidate);
      if (!commands) return false;
      const result = opts.semantic.editProperty(state.projection, state.doc,
        { type: 'structure', commands, candidate }, UML, {
          prepare: data => prepareInput(data, true).doc,
        });
      if (result) commit(snapshot(), result);
      return true;
    } catch (error) {
      toast(error.message, 5000);
      return false;
    }
  }

  function editLocalData(update) {
    const doc = structuredClone(state.doc);
    update(doc);
    const projection = opts.semantic.startLocalData(doc);
    doc.meta.source = { processAlgebra: '', context: {} };
    doc.meta.dataLayout = 'smart';
    commit(snapshot(), { doc, projection });
  }

  function addNodeAt(p) {
    const lane = M.laneAtX(state.doc, p.x);
    if (!lane) return;
    const view = HU.project(state.doc);
    const position = { lane: lane.id, cx: p.x, cy: Math.max(HEADER + 40, p.y) };
    let id;
    if (synced()) {
      id = crypto.randomUUID();
      const kind = $('#semantic-kind').value;
      if (!structural(doc => {
        const props = { ...position, id, type: kind, label: '' };
        const node = { id, kind };
        const commands = [];
        if (kind === 'action') {
          props.label = '新活動';
          props.interaction = crypto.randomUUID();
          props.usageId = crypto.randomUUID();
          node.occurrence = { interactionId: props.interaction, usageId: props.usageId };
          commands.push({ type: 'create-interaction', interaction: { id: props.interaction, name: props.label } });
        } else if (kind === 'call') {
          const ref = prompt('Process ID')?.trim();
          if (!ref) return;
          props.ref = props.label = ref;
          node.processReference = { processId: ref, label: ref };
        } else if (kind === 'connector') {
          props.label = 'C';
          props.continuation = true;
        }
        const added = M.addNode(doc, props);
        // Check the actual symbol after lane clamping, including the pin margin.
        for (const other of [...doc.nodes].sort((a, b) => a.y - b.y)) {
          if (other === added || added.x >= other.x + other.width + 12 ||
              other.x >= added.x + added.width + 12) continue;
          if (added.y < other.y + other.height + 16 && other.y < added.y + added.height + 16) {
            M.moveNode(doc, id, added.x, Math.ceil(other.y + other.height + 16));
          }
        }
        return [...commands, { type: 'create-node', node }];
      })) return;
    } else {
      const added = mutate(() => M.addNode(state.doc, { ...position, label: '新活動', type: 'action' }), { checkRoutes: true });
      if (!state.doc.nodes.includes(added)) return;
      id = added.id;
    }
    if (view && view.currentId !== null) HU.resetView();
    select('node', id);
    render();
    focusField('label');
  }
  function endpoints(edge) {
    const source = { nodeId: edge.from }, target = { nodeId: edge.to };
    if (edge.sourcePin) source.pinId = edge.sourcePin;
    if (edge.targetPin) target.pinId = edge.targetPin;
    return { source, target };
  }
  function choosePin(doc, id, dir) {
    const pins = (M.shapeById(doc, id).pins || []).filter(p => p.dir === dir);
    if (!pins.length) throw new Error('請先建立 ' + dir + ' pin');
    if (pins.length === 1) return pins[0].id;
    const index = prompt('選擇 ' + dir + ' pin\n' + pins.map((p, i) => (i + 1) + '. ' + p.name + ' (' + p.id + ')').join('\n'));
    if (index === null) return;
    if (!pins[Number(index) - 1]) throw new Error('無效的 pin 編號');
    return pins[Number(index) - 1].id;
  }
  function dataEndpoint(doc, edge, field, id) {
    const key = field === 'from' ? 'sourcePin' : 'targetPin';
    const node = M.shapeById(doc, id);
    let pin;
    if (edge.kind === 'object' && !(field==='to' && node.type==='decision') && !OBJECT_KINDS.includes(node.type)) {
      const inside = M.regionsOf(doc, edge[field === 'from' ? 'to' : 'from']).includes(id);
      pin = choosePin(doc, id, (field === 'from') !== inside ? 'out' : 'in');
      if (!pin) throw Error('已取消連線');
    }
    edge[field] = id;
    if (pin) edge[key] = pin;
    else delete edge[key];
  }
  function connect(from, to, object = false) {
    if (dataMode() && object) {
      try {
        const props = { kind: 'object' };
        dataEndpoint(state.doc, props, 'from', from);
        dataEndpoint(state.doc, props, 'to', to);
        const edge = mutate(() => M.addEdge(state.doc, from, to, props));
        if (state.doc.edges.includes(edge)) select('edge', edge.id);
      } catch (error) { toast(error.message, 5000); }
      return;
    }
    let id;
    if (synced()) {
      id = crypto.randomUUID();
      if (!structural(doc => {
        const props = { id, kind: object ? 'object' : 'control' };
        if (object) {
          props.sourcePin = choosePin(doc, from, 'out');
          if (!props.sourcePin) return;
          props.targetPin = choosePin(doc, to, 'in');
          if (!props.targetPin) return;
        }
        const edge = M.addEdge(doc, from, to, props);
        return [{ type: 'create-edge', edge: { kind: props.kind, id, ...endpoints(edge) } }];
      })) return;
    } else {
      const edge = mutate(() => M.addEdge(state.doc, from, to), { checkRoutes: true });
      if (!state.doc.edges.includes(edge)) return;
      id = edge.id;
    }
    select('edge', id);
    toast('已新增連線');
  }
  let focusTimer;
  function resetClickSequence() {
    state.lastDown = null;
    clearTimeout(focusTimer);
  }
  function focusField(name) {
    clearTimeout(focusTimer);
    const selection = state.sel;
    focusTimer = setTimeout(() => {
      // A user may have focused an Inspector field since the double-click.
      if (destroyed || state.sel !== selection || propsBox.contains(document.activeElement)) return;
      const f = $(`#props [data-field="${name}"]`);
      if (f) { f.focus(); if (f.select) f.select(); }
    }, 30);
  }

  svg.addEventListener('pointerdown', e => {
    if (e.button !== 0 && e.button !== 1) return;
    clearTimeout(focusTimer);
    svg.focus({ preventScroll: true });
    const t = infoAt(e);
    if (e.button === 0 && HU.pointerDown(t)) { state.lastDown = null; return; }
    const p = toDiagram(e);
    const doc = state.doc;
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
      if (t.kind === 'hierarchy') { select('hierarchy', t.id); render(); return; }
      if (t.kind === 'lane-body') { addNodeAt(p); return; }
    }
    if (state.mode === 'addNode') {
      if (t.kind === 'lane-body' || t.kind === 'lane-header') { addNodeAt(p); setMode('select'); }
      return;
    }
    if (state.mode === 'connect') {
      if (t.kind === 'node') {
        if (!state.connectFrom) { state.connectFrom = t.id; $('#mode-hint').textContent = '再點擊終點節點（Esc 取消）'; render(); }
        else { const from = state.connectFrom, object = state.objectFlow; setMode('select'); connect(from, t.id, object); }
      }
      return;
    }
    switch (t.kind) {
      case 'hierarchy': navigation.startDrag(t.id,p); select('hierarchy', t.id); render(); break;
      case 'node': {
        const n = M.nodeById(doc, t.id);
        select('node', t.id);
        if (n.boundary) break;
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
        if (M.regionById(doc, t.id).kind === 'expansion') {
          const members = M.regionById(doc, t.id).members.map(id => ({ ...M.nodeById(doc, id) }));
          state.drag = { type: 'expansion', members, start: p, before: snapshot() };
        }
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
      case 'expansion':
        d.moved = true;
        for (const n of d.members) M.moveNode(doc, n.id, n.x + p.x - d.start.x, n.y + p.y - d.start.y);
        M.attachBoundaries(doc);
        for (const edge of doc.edges) {
          if (!edge.manual && M.nodeById(doc, edge.to)?.type === 'centralBuffer') M.resetEdge(doc, edge);
        }
        requestRender();
        break;
      case 'collapsed': navigation.drag(d,p); requestRender(); break;
      case 'pan':
        {
          const delta = window.umlGraphicalEditing?.pointerDelta({ x: d.sx, y: d.sy }, { x: e.clientX, y: e.clientY });
          state.view.x = d.vx + (delta?.x ?? e.clientX - d.sx);
          state.view.y = d.vy + (delta?.y ?? e.clientY - d.sy);
        }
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
        M.moveNode(doc, d.id, nx, ny, { preview:true });
        if (dataMode()) M.attachBoundaries(doc);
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
        if (M.resizeLane(doc, d.id, d.startW + p.x - d.startX) === false)
          toast('此寬度無法保留連線，已保留前一次有效寬度。');
        requestRender();
        break;
    }
  });

  function endDrag(e) {
    const d = state.drag;
    if (!d) return;
    state.drag = null;
    // A drag (even one later undone) cannot be the first click of a double click.
    if (d.moved || d.info || e.type === 'pointercancel') state.lastDown = null;
    const doc = state.doc;
    // The preview mutates the live document. A cancelled pointer must
    // neither commit that preview nor complete a pending connection.
    if (e.type === 'pointercancel' && M.plainLanes(doc)) {
      if (d.before) restoreHistoryDocument(d.before);
      validateSelection();
      render();
      renderProps();
      return;
    }
    let laneChanged = false;
    switch (d.type) {
      case 'node': {
        const movedNode = M.nodeById(doc, d.id);
        laneChanged = Boolean(movedNode && d.origLane !== undefined && movedNode.lane !== d.origLane);
        if (d.moved) {
          if (M.plainLanes(doc)) M.updateEdgesForNode(doc,d.id);
          commit(d.before, { rerouteObstructions: true, movedId: d.id, free: e.shiftKey });
        }
        break;
      }
      case 'expansion':
        if (d.moved) commit(d.before, { rerouteObstructions: true });
        break;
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
        if (edge && d.info) {
          M.endSegmentDrag(edge, d.info);
          if (M.plainLanes(doc)) M.repairManual(doc,edge);
          commit(d.before,{checkRoutes:true});
        }
        break;
      }
      case 'lane':
        if (d.moved) {
          const ids = doc.lanes.filter(l => l.id !== d.id).map(l => l.id);
          ids.splice(laneInsertIndex(d), 0, d.id);
          if (ids.join('\u0001') !== doc.lanes.map(l => l.id).join('\u0001')) mutate(() => M.reorderLanes(doc, ids), {checkRoutes:true});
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
    const zoom = window.umlGraphicalEditing?.zoomViewportAt;
    if (zoom) {
      const next = zoom({ x: v.x, y: v.y, scale: v.k }, { x: mx, y: my }, Math.exp(-e.deltaY * 0.0015), { min: 0.15, max: 128 });
      v.x = next.x;
      v.y = next.y;
      v.k = next.scale;
    } else {
      const k = Math.min(128, Math.max(0.15, v.k * Math.exp(-e.deltaY * 0.0015)));
      v.x = mx - (mx - v.x) * k / v.k;
      v.y = my - (my - v.y) * k / v.k;
      v.k = k;
    }
    applyView();
  }, { passive: false });

  const onKeyDown = e => {
    if (!isActive() || destroyed || e.defaultPrevented || e.isComposing) return;
    if (HU.keyDown(e)) return;
    const target = e.target instanceof Element ? e.target : null;
    const typing = window.umlGraphicalEditing?.isEditableKeyboardTarget?.(target)
      ?? (target?.closest('input, textarea, select') || target?.isContentEditable);
    const mod = e.ctrlKey || e.metaKey;
    if (mod && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 's') { e.preventDefault(); exportJSON(); return; }
    if (typing) return;
    if (document.activeElement===svg && navigation.keyboard(e)) { e.preventDefault(); return; }
    if (mod && ['+','=','-'].includes(e.key)) {
      e.preventDefault(); zoomBy(e.key==='-' ? .8 : 1.25); return;
    }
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
      mutate(() => M.moveNode(state.doc, n.id, n.x + dx, n.y + dy), { rerouteObstructions: true });
    }
  };
  // Draft commands and save retain priority over the editor's text-input guard.
  const unregisterKeyboard = window.umlGraphicalEditing?.registerEditorKeyboard({ isActive, handler: onKeyDown, ignoreEditable: false })
    ?? (() => window.removeEventListener('keydown', onKeyDown));
  if (!window.umlGraphicalEditing?.registerEditorKeyboard) window.addEventListener('keydown', onKeyDown);

  function deleteSelection() {
    const s = state.sel;
    if (!s) return;
    const doc = state.doc;
    if (synced() && (s.kind === 'node' || s.kind === 'edge')) {
      if (!structural(draft => {
        if (s.kind === 'edge') {
          M.deleteEdge(draft, s.id);
          return [{ type: 'delete-edge', edgeId: s.id }];
        }
        const cascade = draft.edges.filter(e => e.from === s.id || e.to === s.id)
          .map(e => ({ type: 'delete-edge', edgeId: e.id }));
        M.deleteNode(draft, s.id);
        return [...cascade, { type: 'delete-node', nodeId: s.id }];
      })) return;
    } else if (s.kind === 'node') mutate(() => M.deleteNode(doc, s.id));
    else if (s.kind === 'edge') mutate(() => M.deleteEdge(doc, s.id));
    else if (s.kind === 'note') mutate(() => M.deleteNote(doc, s.id));
    else if (s.kind === 'region') mutate(() => {
      M.removeNodes(doc, doc.nodes.filter(n => n.boundary?.regionId === s.id).map(n => n.id));
      M.deleteRegion(doc, s.id);
    });
    else if (s.kind === 'hierarchy') { HU.run('hierarchy-remove', s.id); return; }
    else if (s.kind === 'lane') {
      if (partitionMode()) return partitionAction('delete',s.id,'');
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
  let pendingField = null, composing = false;
  function validateField(field) {
    if (field.type !== 'number') return;
    const value = field.valueAsNumber;
    if (!Number.isFinite(value) || Math.abs(value) > Number.MAX_SAFE_INTEGER ||
        (['width','height'].includes(field.dataset.field) && value < 4))
      throw Error('請先輸入有效數值，寬度及高度不可小於 4。');
  }
  function flushInspector() {
    const field = pendingField;
    if (!field || !field.isConnected) return;
    if (composing) throw Error('請先完成文字輸入。');
    validateField(field);
    // Reuse the inspector transaction. Native change on a later blur is a no-op.
    field.dispatchEvent(new Event('change', {bubbles:true}));
    if (pendingField === field) throw Error('欄位尚未套用，請檢查輸入。');
  }
  const opt = (v, t, cur) => `<option value="${esc(v)}" ${cur === v ? 'selected' : ''}>${esc(t)}</option>`;
  function semanticNode(id) {
    const projection = state.projection;
    return projection?.path === 'semantic' && !projection.stale ? projection.document.nodes.find(node => node.id === id) : undefined;
  }
  function semanticProperty(selection, field, value, pinId) {
    if (selection.kind === 'node') {
      const node = semanticNode(selection.id);
      if (node?.kind === 'call' && field === 'label') return { type: 'call-label', nodeId: node.id, value };
      if (node?.kind === 'action' && field === 'label') return { type: 'occurrence-label', nodeId: node.id, value };
      if (node && (field === 'pin-name' || field === 'pin-type')) return { type: field, nodeId: selection.id, pinId, value };
    }
    const projection = state.projection;
    if (selection.kind === 'edge' && field === 'label' && projection?.path === 'semantic' && !projection.stale &&
        projection.document.edges.some(edge => edge.kind === 'control' && edge.id === selection.id)) {
      return { type: 'guard', edgeId: selection.id, value };
    }
  }
  function commitSemanticProperty(edit) {
    if (HU.active()) throw new Error('請先完成目前的子活動修改。');
    const result = opts.semantic.editProperty(state.projection, state.doc, edit, UML, {
      updateNodeOnly: M.updateNodeOnly,
      prepare: candidate => prepareInput(candidate, true).doc,
    });
    if (result) commit(snapshot(), result);
    refreshSemanticFields();
  }
  function refreshSemanticFields() {
    const selection = state.sel;
    const field = $('#props [data-field="label"]');
    if (!selection || !field) return;
    if (selection.kind === 'edge') {
      const edge = state.doc.edges.find(item => item.id === selection.id);
      field.value = edge.label ?? '';
      const hint = $('#props [data-shared-guard]');
      if (hint) hint.hidden = !hasSharedGuard(edge);
    } else if (selection.kind === 'node') {
      const node = M.nodeById(state.doc, selection.id);
      field.value = node.label;
      const clear = $('#props [data-cmd="clear-local-label"]');
      if (clear) clear.disabled = semanticNode(node.id)?.occurrence?.local?.label === undefined;
      const bulk = $('#props textarea[data-field="pins"]');
      if (bulk) {
        const current = (node.pins || []).map(pinLine).join('\n');
        const base = bulk.dataset.base ?? bulk.defaultValue;
        if (bulk.value === base) {
          if (bulk.value !== current) bulk.value = current;
          bulk.dataset.base = current;
        }
      }
      const pins = new Map((node.pins || []).map(pin => [pin.id, pin]));
      for (const input of $$('#props input[data-pin-id][data-field^=pin-]')) {
        const pin = pins.get(input.dataset.pinId);
        input.value = (input.dataset.field === 'pin-name' ? pin.name : pin.type) ?? '';
      }
    }
  }
  function hasSharedGuard(edge) {
    return !!edge.conditionId && state.doc.edges.some(other => other.id !== edge.id && other.conditionId === edge.conditionId);
  }

  function rateFields(element, pin = false) {
    const attr = pin ? 'data-pin-id="' + esc(element.id) + '"' : '';
    const input = (key, label) => '<div class="row"><label>' + label +
      '</label><input type="text" data-field="' + key + '" ' + attr + ' value="' + esc(element[key]) + '"></div>';
    return '<div class="row"><label>Rate</label><select data-field="rateKind" ' + attr + '>' +
      '<option value="">Unspecified</option>' +
      ['continuous', 'discrete'].map(k => '<option value="' + k + '"' + (element.rateKind === k ? ' selected' : '') +
        '>«' + k + '»</option>').join('') + '</select></div>' +
      (element.rateKind ? input('rate', 'Value') + input('units', 'Units') : '');
  }

  function changeRate(element, field, value) {
    if (field === 'rateKind' && !value) {
      delete element.rateKind;
      delete element.rate;
      delete element.units;
    } else if (value) element[field] = value;
    else delete element[field];
  }

  function transformationFields(edge) {
    const binding = edge.transformationBehavior;
    const field = (key, label) => `<div class="row"><label>${label}</label><input type="text" aria-label="${label}"
      data-transformation="${key}" value="${esc(binding?.[key])}"></div>`;
    return `<fieldset><legend>Transformation Behavior</legend>${field('reference', 'Behavior Reference')}
      ${field('sourceType', 'Source Type')}${field('resultType', 'Result Type')}
      <div class="btn-row"><button data-cmd="apply-transformation">套用</button>
      <button data-cmd="clear-transformation" ${binding ? '' : 'disabled'}>移除</button></div></fieldset>`;
  }

  function pinFields(node, semantic) {
    const pins = node.pins || [];
    const bulk = `<div class="row"><label>Pins</label><textarea data-field="pins" rows="${Math.max(2, pins.length + 1)}" placeholder="in order : Order&#10;out receipt : Receipt @right">${esc(pins.map(pinLine).join('\n'))}</textarea></div>`;
    if (!pins.length) return bulk;
    const properties = pin => `<div class="row"><label>Streaming</label><select data-field="pin-streaming" data-pin-id="${esc(pin.id)}" aria-label="Streaming ${esc(pin.name)}">
      <option value="false">Off</option><option value="true" ${pin.streaming ? 'selected' : ''}>On</option></select></div>` + rateFields(pin, true);
    if (state.projection?.path === 'handlers') return bulk;
    if (!semantic) return bulk + pins.map(pin => esc(pin.name) + properties(pin)).join('');
    return pins.map(pin => {
      const direction = pin.dir === 'out' ? 'Output' : 'Input';
      return `<div class="row"><label>${direction} pin 名稱</label><input type="text" aria-label="${direction} pin 名稱" data-field="pin-name" data-pin-id="${esc(pin.id)}" value="${esc(pin.name)}"></div>
        <div class="row"><label>${direction} pin 型別</label><input type="text" aria-label="${direction} pin 型別" data-field="pin-type" data-pin-id="${esc(pin.id)}" value="${esc(pin.type)}"></div>${properties(pin)}`;
    }).join('') + `<details><summary>編輯 pin 結構（改名請用上方欄位）</summary>${bulk}</details>`;
  }
  const pinLine = p => `${p.dir === 'out' ? 'out' : 'in'} ${p.name || ''}${p.type ? ' : ' + p.type : ''}${p.side ? ' @' + p.side : ''}${p.role === 'exception' ? ' !exception' : ''}`.replace(/\s+/g, ' ').trim();
  /** "in name : Type @left" per line -> pins (existing ids are kept by name and direction). */
  function parsePins(text, old, semantic) {
    const unique = list => new Set(list.map(pin => pin.dir + ':' + pin.name)).size === list.length;
    if (semantic && old && !unique(old)) throw new Error('請先用個別欄位區分同方向的同名 pin。');
    const pins = [];
    for (const raw of String(text || '').split('\n')) {
      const line = raw.trim();
      if (!line) continue;
      const unchanged = semantic && old?.find(pin => pinLine(pin) === line);
      if (unchanged) {
        pins.push({ ...unchanged });
        continue;
      }
      const m = /^(in|out)\b\s*([^:@!]*?)\s*(?::\s*([^@!]*?))?\s*(?:@(left|right|top|bottom))?\s*(!exception)?$/i.exec(line);
      if (!m) throw new Error(`無法解讀 pin「${line}」，格式：in 名稱 : 型別 @left`);
      const pin = { dir: m[1].toLowerCase(), name: m[2] || '' };
      if (m[3]) pin.type = m[3];
      if (m[4]) pin.side = m[4].toLowerCase();
      if (m[5]) pin.role = 'exception';
      const prev = (old || []).find(p => p.dir === pin.dir && (p.name || '') === pin.name && !pins.some(q => q.id === p.id));
      if (prev) {
        const { name, dir, type, ...attributes } = prev;
        pins.push({ ...attributes, ...pin });
        continue;
      }

      pins.push(pin);
    }
    if (semantic && !unique(pins)) throw new Error('同方向的 pin 需要不同名稱。');
    return pins;
  }
  function shapeName(doc, id) {
    const n = M.nodeById(doc, id);
    if (n) return n.label || TYPE_NAME[n.type] || n.type;
    const r = M.regionById(doc, id);
    return r ? (r.label || (r.kind === 'expansion' ? '擴展區域' : r.kind === 'structured' ? '結構化節點' : '可中斷區域')) + ` (${r.id})` : id;
  }

  // A single structural commit owns both region creation and exit assignment.
  function interruptInspector(create) {
    if (!synced() || HU.active()) return;
    const { nodes, edges, interruptibleRegions: regions = [], interruptBindings: bindings = [] } = state.projection.document;
    const selectedId = state.sel.id;
    const counts = new Map();
    const names = new Map(nodes.map(node => {
      const label = shapeName(state.doc, node.id);
      if (!node.occurrence) return [node.id, label + ' · ' + node.id];
      const id = node.occurrence.interactionId;
      const nth = (counts.get(id) || 0) + 1;
      counts.set(id, nth);
      return [node.id, label + ' · 第 ' + nth + ' 次 · ' + node.occurrence.usageId];
    }));
    const current = bindings.find(b => b.exitEdgeId === selectedId);
    const initial = current?.regionId || regions.find(r => r.id === selectedId || r.memberNodeIds.includes(selectedId))?.id;
    const panel = $('#props');
    panel.innerHTML = `<h2>中斷設定</h2>
      ${create ? `<fieldset><legend>受保護節點</legend>${nodes.map(n =>
        `<label style="display:block;overflow-wrap:anywhere"><input type="checkbox" data-member value="${esc(n.id)}" ${n.id === selectedId ? 'checked' : ''}> ${esc(names.get(n.id))}</label>`).join('')}</fieldset>`
        : `<div class="row"><label for="interrupt-region">保護區域</label><select id="interrupt-region">${regions.map((r,i) =>
          opt(r.id, '區域 ' + (i+1) + ' · ' + r.memberNodeIds.map(id => shapeName(state.doc, id)).join('、'), initial)).join('')}</select></div>`}
      <div class="row"><label for="interrupt-trigger">觸發位置</label><select id="interrupt-trigger"></select></div>
      <div class="row"><label for="interrupt-exit">中斷出口</label><select id="interrupt-exit"></select></div>
      <p class="muted small" aria-live="polite"></p>
      <div class="btn-row"><button type="button" id="interrupt-apply">套用中斷</button><button type="button" id="interrupt-remove">解除中斷</button><button type="button" id="interrupt-cancel">取消</button></div>`;
    const region = panel.querySelector('#interrupt-region');
    const trigger = panel.querySelector('#interrupt-trigger');
    const exit = panel.querySelector('#interrupt-exit');
    const apply = panel.querySelector('#interrupt-apply');
    const hint = panel.querySelector('p');
    let members, binding;
    function refresh() {
      const existing = regions.find(r => r.id === region?.value);
      binding = current?.regionId === existing?.id ? current : bindings.find(b => b.regionId === existing?.id);
      members = new Set(existing?.memberNodeIds ?? Array.from(panel.querySelectorAll('[data-member]:checked'), el => el.value));
      const chosen = existing ? binding?.triggerUsageId : trigger.value || semanticNode(selectedId)?.occurrence?.usageId;
      trigger.innerHTML = nodes.filter(n => n.occurrence && members.has(n.id))
        .map(n => opt(n.occurrence.usageId, names.get(n.id), chosen)).join('');
      const preferred = existing ? binding?.exitEdgeId : exit.value;
      exit.innerHTML = edges.filter(e => e.kind === 'control' && members.has(e.source.nodeId) && !members.has(e.target.nodeId)
        && !bindings.some(b => b !== binding && b.exitEdgeId === e.id))
        .map(e => opt(e.id, shapeName(state.doc, e.source.nodeId) + ' → ' + shapeName(state.doc, e.target.nodeId) + ' · ' + e.id, preferred)).join('');
      panel.querySelector('#interrupt-remove').hidden = !binding;
      apply.disabled = !trigger.value || !exit.value;
      hint.textContent = !trigger.value ? '請選取至少一個互動節點。' : !exit.value ? '需要一條從區域內通往區域外的控制流。'
        : '出口的終點將成為處理節點。其他出口保留原有連線。';
    }
    for (const control of panel.querySelectorAll('[data-member], #interrupt-region')) control.onchange = refresh;
    refresh();
    panel.querySelector('#interrupt-remove').onclick = () => {
      if (!binding || !synced()) return;
      if (structural(draft => {
        const edge = draft.edges.find(e => e.id === binding.exitEdgeId);
        edge.kind = 'control';
        delete edge.interruptRegionId;
        return [{ type:'unbind-interrupt', bindingId:binding.id }];
      })) { renderProps(); render(); }
    };
    panel.querySelector('#interrupt-cancel').onclick = renderProps;
    apply.onclick = () => {
      if (!synced() || apply.disabled) return;
      const regionId = region?.value ?? crypto.randomUUID();
      const triggerUsageId = trigger.value, exitEdgeId = exit.value;
      if (binding?.triggerUsageId === triggerUsageId && binding.exitEdgeId === exitEdgeId) return renderProps();
      const ok = structural(draft => {
        const commands = [];
        if (create) {
          commands.push({ type: 'create-interruptible-region', region: { id: regionId, memberNodeIds: [...members] } });
          draft.regions ??= [];
          draft.regions.push({ id: regionId, kind: 'interruptible', members: [...members] });
        }
        const edge = draft.edges.find(e => e.id === exitEdgeId);
        if (binding) {
          const old = draft.edges.find(e => e.id === binding.exitEdgeId);
          old.kind = 'control';
          delete old.interruptRegionId;
          commands.push({ type: 'rebind-interrupt', bindingId: binding.id, triggerUsageId, exitEdgeId });
        } else {
          commands.push({ type: 'bind-interrupt', binding: { id: crypto.randomUUID(), regionId,
            triggerUsageId, exitEdgeId, handlerNodeId: edge.to } });
        }
        edge.kind = 'interrupt';
        edge.interruptRegionId = regionId;
        return commands;
      });
      if (ok) { select('region', regionId); renderProps(); render(); }
    };
  }

  function libraryChoices(group,field,value,filter=()=>true) {
    const lib=JSON.parse(state.projection?.contextKey || '{}').library;
    if (!lib) return '';
    return '<select '+field+'>'+opt('','—',value)+lib[group].filter(filter).map(row=>
      opt(row.id,(row.name || '')+' · '+row.id,value)).join('')+'</select>';
  }
  function addExpansionPair(doc,r,n) {
      for (const dir of ['in', 'out']) {
        const elementType = n.pins?.find(p => p.dir === dir)?.type || 'Object';
        M.addNode(doc, { type: 'object', label: '', lane: n.lane, x: n.x, y: n.y,
          boundary: { regionId: r.id, dir, collection: dir === 'in' ? 'inputs' : 'outputs', elementType } });
      }
  }

  function specialFields(n) {
    if (!opts.semantic?.actions || n.type !== 'action' || n.invocation || n.libraryBinding ||
        !(dataMode() || (!state.projection && !state.doc.meta.source))) return '';
    const a = n.specialAction;
    return '<details data-special><summary>特殊動作與 Pin 綁定</summary>' +
      (n.interaction ? '' : '<label>互動 ID<input data-special-id></label>') +
      '<label>動作<select data-special-kind>' + opts.semantic.actions.specialKinds.map(kind =>
        opt(kind,kind,a?.kind)).join('') + '</select></label>' +
      '<label>目標<input data-special-target value="'+esc(a?.target || '')+'"></label>' +
      '<label>具型別的 Pin<select data-special-pin>' + opt('','無（clearVariableValue）',a?.pinId) +
      (n.pins || []).filter(pin=>pin.type).map(pin =>
        opt(pin.id,pin.dir+' · '+pin.name+' : '+pin.type,a?.pinId)).join('') + '</select></label>' +
      '<button data-cmd="bind-special">套用特殊動作</button></details>';
  }

  function callFields(n) {
    if (!dataMode()) return n.ref ? '<p>Process · '+esc(n.ref)+'</p>' : '';
    if (n.ref) {
      const defs = JSON.parse(state.projection.contextKey).definitions || {};
      const names = Object.keys(defs).filter(id=>defs[id]?.kind==='AD' && defs[id].source);
      return '<label>Process<select data-field="processRef">'+
        (names.includes(n.ref)?'':opt(n.ref,'Missing · '+n.ref,n.ref))+
        names.map(id=>opt(id,id,n.ref)).join('')+'</select></label>'+
        '<button data-cmd="open-process" '+(names.includes(n.ref)?'':'disabled')+'>開啟參照流程</button>';
    }
    const a = n.invocation;
    if (!a) return '';
    const keys = a.kind==='operation' ? ['operation','signature','operationRefId','receiverRoleId','receiverTypeId'] : ['reference'];
    const pins=(dir,attr,current)=>'<select '+attr+'>'+opt('','—',current)+(n.pins||[])
      .filter(p=>p.dir===dir && p.type).map(p=>opt(p.id,p.name+' · '+p.type,current)).join('')+'</select>';
    const mapping=(a.arguments||[]).map((arg,i)=>'<label>'+esc(arg)+pins('in','data-argument-pin',a.argumentPins?.[i])+'</label>').join('')+
      (a.returnValue?'<label>Result '+pins('out','data-result-pin',a.resultPin)+'</label>':'');
    const operation=a.kind==='operation' ? libraryChoices('structure','data-field="operationChoice"',a.operationRefId,t=>t.kind==='operation') : '';
    return '<fieldset><legend>'+esc(a.kind)+'</legend>'+operation+(mapping?mapping+'<button data-cmd="map-values">套用 Pin 綁定</button>':'')+[...keys,'arguments','returnValue'].map(k=>
      '<label>'+k+'<input data-field="invoke-'+k+'" value="'+esc(k==='arguments'?JSON.stringify(a.arguments||[]):a[k]||'')+'"></label>'
    ).join('')+'</fieldset>';
  }

  function expansionFields(doc, node) {
    if (!dataMode()) return '';
    return M.expansionBindings(doc, node.id).map(row => {
      const title = row.side === 'element' ? '區內元素' : '區外集合';
      const options = row.choices.map((c, i) => opt(JSON.stringify([c.nodeId, c.pinId ?? null]),
        c.label, i === row.selected ? JSON.stringify([c.nodeId, c.pinId ?? null]) : '')).join('');
      return '<div class="row"><label>' + title + (row.edgeId ? ' · ' + esc(row.edgeId) : '') +
        '</label><select aria-label="' + title + '" data-expansion="' + row.side +
        '" data-flow="' + esc(row.edgeId || '') + '"' + (options ? '' : ' disabled') + '>' +
        '<option value="" disabled' + (row.selected < 0 ? ' selected' : '') + '>' +
        (options ? '選擇綁定端點' : '尚無可用端點') + '</option>' + options + '</select></div>';
    }).join('');
  }

  // Keep the whole draft in the inspector until all role and pin references validate.
  function loopInspector(doc,r) {
    const loop = r.loop;
    const members = r.members.map(id=>M.nodeById(doc,id) || M.regionById(doc,id));
    if (members.some(n=>!n)) return '';
    const outputs = members.flatMap(n=>(n.pins || []).filter(p=>p.dir==='out'));
    const options = (pins,current) => opt('', '—', current || '') +
      pins.map(p=>opt(p.id,(p.name || '')+' · '+p.id,current)).join('');
    const roles = members.map(n=>{
      const role = ['setup','test','body'].find(key=>loop?.[key].includes(n.id));
      return '<div class="row"><label>'+esc(n.label)+' · '+esc(n.id)+'</label><select data-loop-member="'+esc(n.id)+'">'+
        ['setup','test','body'].map(key=>opt(key,key,role)).join('')+'</select></div>';
    }).join('');
    const pins = r.pins || [];
    const vars = pins.filter(p=>p.dir==='in').map(p=>{
      const v = loop?.variables.find(x=>x.input===p.id);
      return '<fieldset data-loop-input="'+esc(p.id)+'"><legend>變數輸入 '+esc(p.name)+'</legend>'+
        '<input aria-label="變數名稱" data-loop-name placeholder="留空不綁定" value="'+esc(v?.name)+'">'+
        '<label>Body 輸出<select data-loop-update>'+options(outputs,v?.bodyOutput)+'</select></label>'+
        '<label>結果<select data-loop-result>'+options(pins.filter(x=>x.dir==='out'),v?.result)+'</select></label></fieldset>';
    }).join('');
    return '<details '+(loop?'open':'')+' data-loop-editor><summary>Loop Node</summary>'+roles+
      '<label>測試位置<select data-loop-position>'+opt('first','Test First',loop?.testedFirst!==false?'first':'')+
      opt('last','Test Last',loop?.testedFirst===false?'last':'')+'</select></label>'+
      '<label>條件<input data-loop-condition value="'+esc(loop?.condition)+'"></label>'+
      '<label>Decider<select data-loop-decider>'+options(outputs,loop?.decider)+'</select></label>'+
      vars+'<button data-cmd="apply-loop">套用迴圈</button></details>';
  }

  function clauseFields(doc,r,c) {
    const actions = doc.nodes.filter(n=>['action','call','send','accept','acceptTime'].includes(n.type) &&
      !doc.regions.some(other=>other!==r && other.members.includes(n.id))).concat(doc.regions.filter(child=>r.members.includes(child.id)));
    const outputs = actions.flatMap(n=>(n.pins || []).filter(p=>p.dir==='out'));
    const options = value=>opt('','—',value || '') + outputs.map(p=>opt(p.id,p.name+' · '+p.id,value)).join('');
    const roles = actions.map(n=>{
      const role = c.test.includes(n.id)?'test':c.body.includes(n.id)?'body':'';
      return '<label>'+esc(n.label)+' · '+esc(n.id)+'<select data-role-id="'+esc(n.id)+'">'+
        opt('','—',role)+opt('test','Test',role)+opt('body','Body',role)+'</select></label>';
    }).join('');
    const results = (r.pins || []).filter(p=>p.dir==='out').map(p=>
      '<label>Body → '+esc(p.name)+' · '+esc(p.id)+'<select data-result-id="'+esc(p.id)+'">'+
      options(c.bindings.find(b=>b.result===p.id)?.bodyOutput)+'</select></label>').join('');
    return '<fieldset data-clause="'+esc(c.id)+'"><legend>Clause · '+esc(c.id)+'</legend>'+
      '<button data-cmd="clause-up">上移</button><button data-cmd="clause-down">下移</button>'+
      '<button data-cmd="clause-remove">移除</button>'+roles+
      '<label>條件<input data-condition value="'+esc(c.condition)+'"></label>'+
      libraryChoices('conditions','data-clause-condition',c.conditionId)+
      '<label>Decider<select data-decider>'+options(c.decider)+'</select></label>'+results+
      '<label>前置子句 ID（逗號分隔）<input data-predecessors value="'+esc(c.predecessors?.join(', '))+'"></label></fieldset>';
  }

  function conditionalInspector(doc,r) {
    if (r.loop || r.members.some(id=>!M.nodeById(doc,id) && !M.regionById(doc,id))) return '';
    return '<details '+(r.conditional?'open':'')+' data-conditional-editor><summary>Conditional Node</summary>'+
      '<p>每個動作只能指定一次。未指定的動作會留在容器外。</p><div data-clauses>'+
      (r.conditional?.clauses || []).map(c=>clauseFields(doc,r,c)).join('')+'</div>'+
      '<button data-cmd="clause-add">新增子句</button><button data-cmd="apply-conditional">套用條件節點</button>'+
      (r.conditional?'<button data-cmd="clear-conditional">還原為一般結構化節點</button>':'')+'</details>';
  }

  function readClause(row) {
    const c = {id:row.dataset.clause,test:[],body:[],condition:row.querySelector('[data-condition]').value.trim(),
      decider:row.querySelector('[data-decider]').value,bindings:[]};
    for (const field of row.querySelectorAll('[data-role-id]')) if (field.value) c[field.value].push(field.dataset.roleId);
    for (const field of row.querySelectorAll('[data-result-id]'))
      c.bindings.push({result:field.dataset.resultId,bodyOutput:field.value});
    const conditionId=row.querySelector('[data-clause-condition]')?.value;
    if(conditionId) c.conditionId=conditionId;
    const prior = row.querySelector('[data-predecessors]').value.trim();
    if (prior) c.predecessors = prior.split(',').map(id=>id.trim());
    return c;
  }

  function parallelInspector(id) {
    const projection = state.projection;
    if (projection?.path !== 'branches' || HU.active()) return '';
    const { branches, nodes } = projection.graph;
    const owner = key => branches.find(g => g.operands.some(o => o.members.includes(key)));
    const group = branches.find(g => g.kind === 'par' && (g.head === id || g.tail === id)) || owner(id);
    if (group?.kind !== 'par') return '';
    const current = group.operands.find(o => o.members.includes(id));
    const action = key => owner(key) === group && nodes.some(n => n.id === key && n.kind === 'action');
    const title = key => esc(shapeName(state.doc,key) + ' · ' + key);
    const list = group.operands.map(o => {
      const members = o.members.map(key => title(key)).join(' → ');
      const label = esc(o.id) + (o.exits.length ? ' · 繼續' : ' · 終止');
      return '<p>' + (o.entry ? '<button data-par-entry="' + esc(o.entry) + '">' + label + '</button>' : label) +
        (current === o ? ' ✓' : '') + '<br>' + members + '</p>';
    }).join('');
    let swap = '';
    if (current && action(id)) {
      const choices = group.operands.filter(o => o !== current).flatMap(o =>
        o.members.filter(action).map(key => '<option value="' + esc(key) + '">' + esc(o.id) + ' · ' + title(key) + '</option>'));
      if (choices.length) swap = '<label>與另一分支交換動作<select data-par-swap="' + esc(group.head) +
        '"><option value="">選擇動作</option>' + choices.join('') + '</select></label>';
    }
    return '<h3>平行分支 · ' + esc(group.head) + '</h3>' + list + swap;
  }

  function exchangeParallel(head, first, second) {
    if (state.projection?.path !== 'branches' || HU.active() || !second) return;
    try {
      const doc = structuredClone(state.doc);
      const projection = opts.semantic.editBranches(state.projection, doc, { head, first, second });
      const edges = new Map(projection.graph.edges.map(edge => [edge.id, edge]));
      for (const edge of doc.edges) {
        const updated = edges.get(edge.id);
        edge.from = updated.from;
        edge.to = updated.to;
      }
      // Preserve the selected action and local routes, exchanging only the two positions.
      const a = M.nodeById(doc, first), b = M.nodeById(doc, second);
      for (const [key, size] of [['x','width'], ['y','height']]) {
        const delta = (b[size] - a[size]) / 2;
        [a[key], b[key]] = [b[key] + delta, a[key] - delta];
      }
      M.updateEdgesForNode(doc, first);
      M.updateEdgesForNode(doc, second);
      opts.semantic.verifyPreview(doc, projection);
      commit(snapshot(), { doc, projection });
    } catch (error) { toast(error.message, 5000); }
    renderProps();
  }

  function combinedControl(doc, join) {
    if (HU.active() || ![undefined, 'legacy', 'branches'].includes(state.projection?.path)) return '';
    const fork = M.adjacentFork(doc, join);
    if (!fork) return '';
    const current = join.combinedForkId || '';
    return '<div class="row"><label>Join / Fork</label><select data-field="combinedForkId">' +
      opt('', '分開顯示', current) + opt(fork.id, '合併為單一橫條 · ' + fork.id, current) + '</select></div>';
  }

  function parameterDirections(current) {
    return ['in','out','inout','return'].map(dir => opt(dir, dir, current)).join('');
  }

  function parameterCreator() {
    return `<details><summary>新增活動參數節點</summary>
      <div class="row"><label>名稱</label><input data-new-param="name"></div>
      <div class="row"><label>型別 ID</label><input data-new-param="typeId"></div>
      <div class="row"><label>方向</label><select data-new-param="direction">${parameterDirections('in')}</select></div>
      <div class="row"><label>Streaming <input type="checkbox" data-new-param="streaming"></label></div>
      <button data-cmd="add-parameter">新增宣告並綁定</button></details>`;
  }

  function addParameter() {
    const read = key => propsBox.querySelector('[data-new-param="' + key + '"]').value.trim();
    const p = { id: crypto.randomUUID(), name: read('name'), typeId: read('typeId'), direction: read('direction') };
    if (propsBox.querySelector('[data-new-param="streaming"]').checked) p.streaming = true;
    if (!p.name || !p.typeId) return toast('請填寫參數名稱與型別 ID。');
    const draft = structuredClone(state.doc);
    draft.meta.activity ??= { version: 1, id: crypto.randomUUID(), name: state.name || 'Activity', parameters: [] };
    draft.meta.activity.parameters.push(p);
    const node = M.addNode(draft, { type:'object', parameterId:p.id, label:p.name, objectType:p.typeId,
      x:0, y:0, lane:draft.lanes[0].id });
    if (commit(snapshot(), {doc:draft}) !== false) { select('node',node.id); fit(); }
  }

  function renderProps() {
    fieldBefore = null;
    pendingField = null;
    composing = false;
    const box = $('#props');
    const s = state.sel, doc = state.doc;
    if (!doc) return;
    let h = '';
    if (!s) {
      h = `<h2>選取項目</h2><p class="muted small">點選節點、連線、區域邊框、註解或泳道標題以編輯屬性。</p>`;
    } else if (s.kind === 'node') {
      const n = M.nodeById(doc, s.id);
      const semantic = semanticNode(n.id);
      const occurrence = semantic?.kind === 'action' ? semantic.occurrence : null;
      const ins = doc.edges.filter(e => e.to === n.id).length, outs = doc.edges.filter(e => e.from === (n.combinedForkId || n.id)).length;
      const isObj = OBJECT_KINDS.includes(n.type), isBar = n.type === 'fork' || n.type === 'join';
      const actionLike = !['initial', 'activityFinal', 'flowFinal', 'decision', 'merge', 'fork', 'join', 'connector'].includes(n.type);
      const regionOf = (doc.regions || []).find(r => r.members.includes(n.id));
      if (dataMode() && n.parameterId) h = `<h2>Activity Parameter Node</h2>
        <div class="row"><label>參數</label><select data-field="parameterId">${doc.meta.activity.parameters.map(p =>
          opt(p.id, p.name + ' · ' + p.direction + ' · ' + p.typeId + ' (' + p.id + ')', n.parameterId)).join('')}</select></div>
        <div class="row"><label>宣告名稱</label><input data-field="parameterName" value="${esc(n.label)}"></div>
        <div class="row"><label>型別 ID</label><input data-field="parameterType" value="${esc(n.objectType)}"></div>
        <div class="row"><label>方向</label><select data-field="parameterDirection">${parameterDirections(doc.meta.activity.parameters.find(p => p.id === n.parameterId).direction)}</select></div>
        <div class="row"><label>Streaming <input type="checkbox" data-field="parameterStreaming" ${doc.meta.activity.parameters.find(p => p.id === n.parameterId).streaming ? 'checked' : ''}></label></div>
        <p class="muted small">Parameter ID · ${esc(n.parameterId)}</p>`;
      else if (n.boundary) h = `<h2>${n.boundary.dir === 'in' ? 'Input' : 'Output'} Expansion Node</h2>
        <div class="row"><label>集合</label><input data-field="collection" value="${esc(n.boundary.collection)}"></div>
        <div class="row"><label>元素型別</label><input data-field="elementType" value="${esc(n.boundary.elementType)}"></div>
        ${libraryChoices("structure",'data-field="collectionChoice"',n.boundary.collectionId,t=>t.recordFamily==="features" && t.typeId)}
        <label>Collection ID<input data-field="collectionId" value="${esc(n.boundary.collectionId || '')}"></label>
        <label>Element Type ID<input data-field="elementTypeId" value="${esc(n.boundary.elementTypeId || '')}"></label>
        <label>方向<select data-field="boundaryDir" ${doc.edges.some(e=>e.from===n.id || e.to===n.id)?'disabled':''}>
          ${opt('in','Input',n.boundary.dir)}${opt('out','Output',n.boundary.dir)}</select></label>
        <button data-cmd="delete">刪除擴展節點</button>
        <p>Region · ${esc(n.boundary.regionId)}</p>${expansionFields(doc, n)}`;
      else h = `<h2>節點 ${esc(n.id)}${n.interaction ? ` <span class="muted">· ${esc(n.interaction)}</span>` : ''}</h2>
        <div class="row"><label>類型</label><select data-field="type">${TYPES.filter(([v]) => !isDataAction(v) ||
          v === n.type || dataMode() || (!state.projection && !doc.meta.source)).map(([v, t]) => opt(v, t, n.type)).join('')}</select></div>
        <div class="row"><label>${occurrence ? '此 occurrence 的標籤' : isObj ? '名稱' : '文字'}</label><textarea data-field="label" rows="2">${esc(n.label)}</textarea></div>
        ${occurrence ? `<div class="btn-row"><button data-cmd="clear-local-label" ${occurrence.local?.label === undefined ? 'disabled' : ''}>恢復共用名稱</button></div>` : ''}
        ${isObj ? `<div class="row"><label>型別</label><input type="text" data-field="objectType" value="${esc(n.objectType || '')}" placeholder="例如 Order"></div>
        <div class="row"><label>狀態</label><input type="text" data-field="state" value="${esc(n.state || '')}" placeholder="例如 paid"></div>` : ''}
        ${n.type === 'join' ? `<div class="row"><label>joinSpec</label><input type="text" data-field="joinSpec" value="${esc(n.joinSpec || '')}" placeholder="例如 ready"></div>` : ''}
        ${n.type === 'join' ? combinedControl(doc, n) : ''}
        ${n.type === 'decision' && (dataMode() || state.projection?.path === 'branches' || (!state.projection && !doc.meta.source))
          ? `<div class="row"><label for="decision-input-behavior">Decision Input Behavior</label>
            <input id="decision-input-behavior" type="text" data-field="decisionInputBehavior" value="${esc(n.decisionInputBehavior)}"></div>` : ''}
        ${isBar ? `<div class="row"><label>方向</label><select data-field="orientation">${opt('', '水平', n.orientation || '')}${opt('vertical', '垂直', n.orientation || '')}</select></div>` : ''}
        ${actionLike && !isObj ? `<div class="row"><label>關鍵字</label><input type="text" data-field="keyword" value="${esc(n.keyword || '')}" placeholder="例如 «iterative»"></div>` : ''}
        ${opts.semantic?.actions?.fields(n, esc, opt) || ''}
        ${callFields(n)}
        ${specialFields(n)}
        ${n.specialAction ? '<label>'+esc(n.specialAction.kind)+' · Target<input data-field="specialTarget" value="'+esc(n.specialAction.target)+'"></label>' : ''}
        ${actionLike ? pinFields(n, semantic || dataMode() || hasBoundPins(n.type)) : ''}
        <div class="row"><label>泳道</label><select data-field="lane">${doc.lanes.map(l => opt(l.id, l.implicit ? '（無泳道）' : l.name, n.lane)).join('')}</select></div>
        <div class="row"><label>區域</label><select data-field="region">${opt('', '（無）', regionOf ? regionOf.id : '')}${(doc.regions || []).map(r => opt(r.id, `${r.kind === 'expansion' ? '擴展' : r.kind === 'structured' ? '結構化' : '可中斷'} ${r.label || ''} (${r.id})`, regionOf ? regionOf.id : '')).join('')}</select></div>
        <div class="row"><label>X / Y</label><div class="pair"><input type="number" data-field="x" value="${r1(n.x)}"><input type="number" data-field="y" value="${r1(n.y)}"></div></div>
        <div class="row"><label>寬 / 高</label><div class="pair"><input type="number" data-field="width" min="4" value="${r1(n.width)}"><input type="number" data-field="height" min="4" value="${r1(n.height)}"></div></div>
        <div class="muted small">進入 ${ins} 條、離開 ${outs} 條連線</div>
        ${occurrence?.local?.arguments || occurrence?.local?.returnValue ? `<div data-action-values>
          <div>Arguments（參數） ${esc(occurrence.local.arguments?.join(', ') ?? '—')}</div>
          <div>Return value（回傳值） ${esc(occurrence.local.returnValue ?? '—')}</div>
        </div>` : ''}
        ${actionLike && typeof opts.editInteraction === 'function' ? `<div class="btn-row"><button data-cmd="edit-interaction">${occurrence ? 'Edit Interaction（編輯共用定義）…' : 'Edit Interaction（編輯互動）…'}</button></div>` : ''}
        <div class="btn-row"><button data-cmd="connect-from">從此節點連線</button><button data-cmd="autosize">自動大小</button><button data-cmd="add-note">附加註解</button></div>
        ${dataMode() && n.type === 'action' && !regionOf ? '<button data-cmd="new-expansion">建立 Expansion Region</button>' : ''}
        <div class="btn-row"><button data-cmd="new-region" data-kind="interruptible">建立可中斷區域</button><button data-cmd="new-region" data-kind="structured">建立結構化節點</button><button class="danger" data-cmd="delete">刪除節點</button></div>
        <div class="btn-row"><button data-cmd="hierarchy-root" title="以此節點為入口，沿連線計算合法區域">Create Subactivity Rooted Here</button></div>`;
    } else if (s.kind === 'hierarchy') {
      h = HU.propsMarkup(doc, s.id);
      if (h == null) { state.sel = null; renderProps(); return; }
    } else if (s.kind === 'edge') {
      const e = doc.edges.find(x => x.id === s.id);
      const a = M.shapeById(doc, e.from), b = M.shapeById(doc, e.to);
      const pinSel = (owner, field, dir) => {
        if (owner && M.regionsOf(doc, field === 'sourcePin' ? e.to : e.from).includes(owner.id))
          dir = dir === 'in' ? 'out' : 'in';
        const pins = (owner && owner.pins || []).filter(p => p.dir === dir || p.role === 'exception');
        if (!pins.length) return '';
        return `<div class="row"><label>${field === 'sourcePin' ? '起點 pin' : '終點 pin'}</label><select data-field="${field}">${opt('', '（節點外框）', e[field] || '')}${pins.map(p => opt(p.id, p.name || p.role || p.id, e[field] || '')).join('')}</select></div>`;
      };
      const targetGroup = state.projection?.path === 'branches' &&
        state.projection.graph.branches.find(g => (g.kind === 'alt' || g.kind === 'fork') &&
          g.head === e.from && g.operands.some(o => o.entryEdgeId === e.id));
      const targets = targetGroup && targetGroup.operands.map(o => {
        const flow = doc.edges.find(edge => edge.id === o.entryEdgeId);
        const repeated = !o.entry && targetGroup.operands.filter(p => !p.entry).length > 1;
        return { flow, value: repeated ? 'bypass:' + flow.id : flow.to,
          label: (o.entry ? '' : 'Bypass ' + o.id + ' → ') + shapeName(doc, flow.to) + ' · ' + flow.to };
      });
      const endpointField = field => targetGroup && field === 'to'
        ? `<select data-field="branchTarget" title="交換同一${targetGroup.kind === 'fork' ? '顯式 Fork' : '決策'}的兩個分支目標">${targets.map(t => opt(t.value, t.label, t.flow.id === e.id ? t.value : null)).join('')}</select>`
        : synced() || dataMode()
        ? `<select data-field="${field}">${doc.nodes.concat(dataMode() ? doc.regions.filter(r=>r.kind==='structured') : []).map(n => opt(n.id, (n.label || n.type) + ' · ' + n.id, e[field])).join('')}</select>`
        : `<span>${esc(shapeName(doc, e[field]))}</span>`;
      const loop = state.projection?.path === 'branches' && state.projection.graph.branches
        .find(g => g.kind === 'loop' && g.operands[0].entryEdgeId === e.id);
      h = `<h2>連線 ${esc(e.id)}</h2>
        <div class="row"><label>起點</label>${endpointField('from')}</div>
        <div class="row"><label>${targetGroup?.kind === 'fork' ? 'Fork 目標（交換）' : '終點'}</label>${endpointField('to')}</div>
        <div class="row"><label>類型</label><select data-field="kind">${EDGE_KIND_NAMES.map(([v, t]) => opt(v, t, e.kind || 'control')).join('')}</select></div>
        ${dataMode() && e.kind==='object' && M.nodeById(doc,e.to)?.type==='decision'
          ? '<label>Decision input flow<select data-field="decisionInput">'+opt('true','Decision input',String(!!e.decisionInput))+opt('false','Ordinary',String(!!e.decisionInput))+'</select></label>' : ''}
        ${loop ? '<div class="row"><label>迴圈條件與界限</label><input data-field="loopSpec" value="' +
          esc([e.label,e.loopBounds ? UML.PrettyAD.loopBoundLabel(e.loopBounds) : e.constraint].filter(Boolean).join(' ')) + '" placeholder="[retry] {min = 1, max = 3}"></div>' : ''}
        <div class="row"><label>Guard</label><input type="text" data-field="label" value="${esc(e.label || '')}" placeholder="例如 [approved]"></div>
        ${semanticProperty(s, 'label') ? `<p class="muted small" data-shared-guard ${hasSharedGuard(e) ? '' : 'hidden'}>此欄只修改這條控制流。其他連線會保留原本的共用條件。</p>` : ''}
        ${e.kind === 'object' ? rateFields(e) : ''}
        ${e.kind === 'object' && (synced() || dataMode() || (!state.projection && !doc.meta.source) ||
          ((!state.projection || state.projection.path === 'legacy') && e.transformationBehavior)) ? transformationFields(e) : ''}
        ${e.loopBounds ? `<fieldset><legend>Loop bounds</legend>
          <label class="row">Min<input type="text" inputmode="numeric" data-bound="min" value="${esc(e.loopBounds.min ?? '')}"></label>
          <label class="row">Max<input type="text" inputmode="numeric" data-bound="max" value="${esc(e.loopBounds.max ?? '')}"></label>
          <button data-cmd="apply-bounds">Apply bounds</button>
          <button data-cmd="clear-bounds">Clear bounds</button></fieldset>` : ''}
        <div class="row"><label>限制</label><input type="text" data-field="constraint" value="${esc(e.constraint || '')}" placeholder="例如 {min = 1, max = 3}"></div>
        <div class="row"><label>權重</label><input type="text" data-field="weight" value="${esc(e.weight || '')}" placeholder="例如 3 或 batchSize + 1"></div>
        <div class="row"><label>機率</label><input type="text" inputmode="decimal" data-field="probability" value="${esc(e.probability ?? '')}" placeholder="0 到 1，例如 0.75"></div>
        <div class="row"><label>名稱</label><input type="text" data-field="name" value="${esc(e.name || '')}" placeholder="例外型別 / 中斷名稱"></div>
        ${synced() && e.kind === 'control' ? '' : pinSel(a, 'sourcePin', 'out') + pinSel(b, 'targetPin', 'in')}
        <div class="row"><label>路徑</label><span>${e.manual ? '手動調整' : '自動'}，${(e.waypoints || []).length} 個控制點</span></div>
        <p class="muted small">拖曳連線上的方形把手可移動該段路徑。</p>
        <div class="btn-row"><button data-cmd="reset-edge">重設為自動路徑</button><button data-cmd="reverse-edge">反轉方向</button><button class="danger" data-cmd="delete">刪除連線</button></div>`;
    } else if (s.kind === 'region') {
      const r = M.regionById(doc, s.id);
      const used = doc.edges.filter(e => e.from === r.id || e.to === r.id).length;
      const structured = dataMode() && r.kind === 'structured';
      const parent = structured && doc.regions.find(p=>p.kind==='structured' && p.members.includes(r.id));
      h = `<h2>區域 ${esc(r.id)}</h2>
        ${r.kind==='interruptible' ? '<label>額外邊距<input type="number" min="0" max="300" data-field="padding" value="'+esc(r.padding||0)+'"></label>' : ''}
        ${r.kind === 'expansion' ? `<div class="row"><label>模式</label><select data-field="mode">${['iterative','parallel','stream'].map(v => opt(v,v,r.mode)).join('')}</select></div>
        <div class="row"><label>額外邊距</label><input type="number" min="0" max="300" data-field="padding" value="${r.padding || 0}"></div>`
          : `<div class="row"><label>類型</label><select data-field="kind">${opt('interruptible', '可中斷區域 Interruptible', r.kind)}${opt('structured', '結構化節點 «structured»', r.kind)}</select></div>`}
        <div class="row"><label>標籤</label><input type="text" data-field="label" value="${esc(r.label || '')}"></div>
        ${dataMode() && r.kind==='expansion' ? (r.unbound
          ? '<button data-cmd="add-expansion-pair">建立輸入與輸出集合</button>'
          : '<button data-cmd="add-boundary" data-dir="in">新增輸入集合</button>'+
          '<button data-cmd="add-boundary" data-dir="out">新增輸出集合</button>')+
          '<button data-cmd="wrap-structured">建立外層結構化節點</button>' : ''}
        ${structured ? '<div class="row"><label>父節點</label><select data-field="structuredParent">' +
          opt('', '頂層', parent?.id || '') + doc.regions.filter(p=>p.kind==='structured' && p.id!==r.id && !M.regionsOf(doc,p.id).includes(r.id))
            .map(p=>opt(p.id,p.label+' · '+p.id,parent?.id)).join('') + '</select></div>' +
          '<div class="row"><label>邊界 Pins</label><textarea rows="3" data-field="structuredPins" placeholder="in item : Item @left">' +
          esc((r.pins || []).map(pinLine).join('\n')) + '</textarea></div>' +
          (r.conditional ? (r.pins || []).map(p=>'<label>Pin · '+esc(p.id)+
            '<input data-field="boundaryName" data-boundary-id="'+esc(p.id)+'" value="'+esc(p.name)+'"></label>').join('') : '') +
          '<button data-cmd="wrap-structured">建立外層結構化節點</button>' + (r.conditional?'':loopInspector(doc,r)) + conditionalInspector(doc,r) : ''}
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
    if (s && synced() && !HU.active() && state.projection.document.interruptibleRegions?.length &&
        ['region', 'node', 'edge'].includes(s.kind)) {
      h = '<div class="btn-row"><button data-cmd="edit-interrupt">中斷設定</button></div>' + h;
    }
    if (state.projection?.path === 'handlers' && !HU.active()) {
      const controls = doc.regions.map(r => {
        const folded = state.projection.collapsed.includes(r.id);
        return `<button data-cmd="toggle-scope" data-region-id="${esc(r.id)}">${folded ? '展開' : '摺疊'} ${r.kind === 'structured' ? '結構區域' : '中斷區域'} ${esc(r.id)}</button>`;
      }).join('');
      const fields = doc.edges.filter(edge => edge.handler).map(edge => {
        const { kind, event, conditionId } = edge.handler;
        const target = esc(shapeName(doc, edge.to));
        const region = kind === 'interrupt' && doc.regions.find(r=>r.id===edge.interruptRegionId);
        const choices = region && doc.edges.filter(e=>e.id===edge.id || (e.kind==='control' && !e.handler &&
          region.members.includes(e.from) && !region.members.includes(e.to)));
        const exit = choices?.length > 1 ? '<label>中斷出口<select data-handler-exit="'+esc(edge.handler.sourceEdgeId || edge.id)+'">'+
          choices.map(e=>opt(e.id,e.id+' · '+shapeName(doc,e.from)+' → '+shapeName(doc,e.to),edge.id)).join('')+
          '</select></label>' : '';
        if (kind === 'accept' || kind === 'interrupt') return exit + '<label>' +
          (kind === 'accept' ? '普通接收 ' : '中斷事件 ') + esc(event) + ' → ' + target +
          (libraryChoices('interactions','data-event-edge="'+esc(edge.id)+'"',event) ||
          '<input data-event-edge="' + esc(edge.id) + '" value="' + esc(event) + '">')+'</label>';
        if (!['region', 'catch'].includes(kind)) return '';
        const title = kind === 'region' ? '區域條件 ID' : '例外型別';
        const siblings=doc.edges.filter(e=>e.handler?.kind==='catch' && e.from===edge.from);
        const picker=kind==='catch' && siblings.length>1 ? '<label>Handler<select data-catch="'+esc(edge.id)+'">'+
          siblings.map(e=>opt(e.to,shapeName(doc,e.to)+' · '+e.targetPin,edge.to)).join('')+'</select></label>' : '';
        return picker+`<label>${title} · ${esc(edge.from)} → ${target}
          ${libraryChoices(kind==="region"?"conditions":"structure",'data-handler-id="'+esc(edge.id)+'"',conditionId ?? edge.name,t=>kind==="region" || t.recordFamily==="definitions") || `<input type="text" data-handler-id="${esc(edge.id)}" value="${esc(conditionId ?? edge.name)}">`}</label>`;
      }).join('');
      h = `<h2>巢狀區域與處理器</h2><div class="btn-row">${controls}</div>${fields}
        <div class="btn-row"><button data-cmd="apply-handlers">套用處理器設定</button></div>` + h;
    }
    if (s?.kind === 'node') h += parallelInspector(s.id);
    if (partitionMode() && s && ['lane','node'].includes(s.kind)) h += partitionInspector(s);
    if (s && !HU.active() && (!state.projection || synced() || dataMode() || partitionMode() || state.projection.path === 'legacy')) {
      h += opts.semantic?.selectionBehavior?.fields(doc,s,esc) || '';
    }
    if (dataMode() && !HU.active() && (!s || (s.kind === 'node' && M.nodeById(doc,s.id)?.parameterId)))
      h += parameterCreator();
    box.innerHTML = h;
    if (partitionMode() && s?.kind === 'lane' && state.projection.graph.plan.parts.some(p => p.id === s.id && p.objectId)) {
      box.querySelector('[data-field=name]').disabled = true;
    }
  }

  /** Refresh numeric fields (positions change while dragging) without rebuilding the panel. */
  function refreshPropsValues() {
    const s = state.sel;
    if (!s || !state.doc) return;
    const obj = s.kind === 'node' ? M.nodeById(state.doc, s.id) : s.kind === 'lane' ? M.laneById(state.doc, s.id)
      : s.kind === 'note' ? M.noteById(state.doc, s.id) : s.kind === 'region' ? M.regionById(state.doc, s.id)
      : s.kind === 'hierarchy' ? (state.doc.hierarchies || []).find(h => h.id === s.id)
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
  propsBox.addEventListener('change', event => {
    const { expansion, flow } = event.target.dataset;
    if (!expansion || !dataMode() || state.sel?.kind !== 'node' || HU.active()) return;
    try {
      const [nodeId, pinId] = JSON.parse(event.target.value);
      const draft = structuredClone(state.doc);
      M.bindExpansion(draft, state.sel.id, expansion, flow || undefined, nodeId, pinId ?? undefined);
      commit(snapshot(), { doc: draft });
    } catch (error) { toast(error.message, 5000); }
    renderProps();
  });
  propsBox.addEventListener('click', event => {
    const entry = event.target.dataset.parEntry;
    if (entry && !HU.active()) { select('node', entry); render(); }
  });
  propsBox.addEventListener('change', event => {
    const head = event.target.dataset.parSwap;
    if (head && state.sel?.kind === 'node') exchangeParallel(head, state.sel.id, event.target.value);
  });
  propsBox.addEventListener('change',handlePartition);
  propsBox.addEventListener('click',handlePartition);
  propsBox.addEventListener('focusin', () => { fieldBefore = snapshot(); });
  propsBox.addEventListener('compositionstart', () => { composing = true; });
  propsBox.addEventListener('compositionend', () => { composing = false; });
  propsBox.addEventListener('input', e => {
    const f = e.target.dataset.field;
    const s = state.sel;
    if (!f || !s) return;
    if (partitionMode() || dataMode() || state.projection?.path === 'branches') return;
    if (synced() && s.kind === 'edge' && ['name', 'constraint', 'weight'].includes(f)) return;
    if (semanticProperty(s, f, e.target.value, e.target.dataset.pinId)) return;
    if (e.target.matches('input:not([type=checkbox]),textarea')) pendingField = e.target;
    // Text previews do not expand a lane on every keystroke.
    if (s.kind === 'node' && (f === 'label' || f === 'objectType' || f === 'state')) { M.updateNode(state.doc, s.id, { [f]: e.target.value }, true); afterChange(); }
    if (s.kind === 'edge' && (f === 'label' || f === 'constraint' || f === 'name')) { const ed = state.doc.edges.find(x => x.id === s.id); ed[f] = e.target.value || undefined; requestRender(); }
    if (s.kind === 'lane' && f === 'name') { M.laneById(state.doc, s.id).name = e.target.value; requestRender(); }
    if (!synced() && s.kind === 'note' && f === 'text') { M.updateNote(state.doc, s.id, { text: e.target.value }); afterChange(); }
    if (s.kind === 'region' && f === 'label') { M.updateRegion(state.doc, s.id, { label: e.target.value }); afterChange(); }
  });
  propsBox.addEventListener('change', e => {
    if (e.target.dataset.catch) {
      const edge=state.doc.edges.find(x=>x.id===e.target.dataset.catch);
      const other=[...propsBox.querySelectorAll('[data-catch]')].find(x=>x!==e.target && x.value===e.target.value);
      if(other) other.value=e.target.dataset.previous || edge.to;
      for(const field of propsBox.querySelectorAll('[data-catch]')) field.dataset.previous=field.value;
      return;
    }
    if (['structuralOperation', 'linkOperation'].includes(e.target.dataset.sem)) {
      for (const group of propsBox.querySelectorAll('[data-action-operations]')) {
        group.hidden = !group.dataset.actionOperations.split(' ').includes(e.target.value);
      }
    }
    const f = e.target.dataset.field;
    const s = state.sel;
    if (!f || !s) return;
    if (partitionMode() && f === 'lane' && s.kind === 'node') return partitionAction('assign','',e.target.value);
    if (pendingField === e.target) {
      try { validateField(e.target); }
      catch (error) { toast(error.message,5000); return; }
      pendingField = null;
    }
    const doc = state.doc;
    const before = partitionMode() || dataMode() ? snapshot() : fieldBefore || snapshot();
    let val = e.target.value;
    if (s.kind === 'node' && f === 'combinedForkId' && !HU.active()) {
      const draft = structuredClone(doc);
      const join = M.nodeById(draft, s.id);
      if (val) join.combinedForkId = val;
      else delete join.combinedForkId;
      commit(snapshot(), { doc: draft });
      renderProps();
      return;
    }
    if (s.kind === 'edge' && f === 'probability') {
      const raw = val.trim();
      if (raw && (!/^(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(raw) || Number(raw) > 1)) {
        e.target.value = doc.edges.find(edge => edge.id === s.id).probability ?? '';
        toast('機率必須是 0 到 1 的數值，例如 0.75。', 5000);
        return;
      }
      const value = raw ? Number(raw) : undefined;
      e.target.value = value ?? '';
      const assign = draft => {
        const edge = draft.edges.find(edge => edge.id === s.id);
        if (value === undefined) delete edge.probability;
        else edge.probability = value;
      };
      if (synced()) {
        structural(draft => {
          assign(draft);
          return [{ type: 'edge-probability', edgeId: s.id, value }];
        });
      } else {
        assign(doc);
        commit(before);
      }
      renderProps();
      return;
    }
    if (s.kind === 'edge' && f === 'weight') e.target.value = val = val.trim();
    if (state.projection?.path === 'branches' && s.kind === 'edge') {
      const selectedEdge = doc.edges.find(edge => edge.id === s.id);
      if (f === 'loopSpec') {
        const loop = state.projection.graph.branches.find(g => g.kind === 'loop' && g.operands[0].entryEdgeId === s.id);
        const spec = /^\s*(\[.+\])(?:\s+(\{.*\}))?\s*$/.exec(val);
        if (!loop || !spec) { renderProps(); toast('請輸入 [條件] 及選填的迴圈界限'); return; }
        const draft = structuredClone(doc);
        const test = draft.edges.find(edge => edge.id === s.id);
        test.label = spec[1];
        const match = /^\{(?:min\s*=\s*(\d+),\s*)?max\s*=\s*(\d+)\}$/.exec(spec[2] || '');
        if (spec[2] && !match) { renderProps(); return toast('Invalid loop bounds'); }
        const bounds = match ? { ...(match[1] && { min:Number(match[1]) }), max:Number(match[2]) } : {};
        try { UML.PrettyAD.loopBoundLabel(bounds); } catch (error) { renderProps(); return toast(error.message); }
        if (!test.constraint || test.constraint === UML.PrettyAD.loopBoundLabel(test.loopBounds || {})) test.constraint = spec[2];
        test.loopBounds = bounds;
        commit(snapshot(), { doc: draft });
        renderProps();
        return;
      }
      if (f === 'branchTarget') {
        const group = state.projection?.path === 'branches' && state.projection.graph.branches
          .find(g => ['alt','fork'].includes(g.kind) && g.head === selectedEdge.from);
        const other = group && doc.edges.find(edge => edge.from === group.head &&
          group.operands.some(o => o.entryEdgeId === edge.id &&
            (edge.to === val || (!o.entry && val === 'bypass:' + edge.id))));
        if (!other || other.to === selectedEdge.to) { renderProps(); return; }
        // Preserve the port and route to each destination, including hand-routed segments.
        for (const key of ['to', 'sourcePort', 'targetPort', 'waypoints', 'manual']) {
          [selectedEdge[key], other[key]] = [other[key], selectedEdge[key]];
        }
        commit(before);
        renderProps();
        return;
      }
      if (f === 'label') {
        val = val.trim();
        if (val && !val.startsWith('[')) val = '[' + val + ']';
        e.target.value = val;
      }
    }
    try {
      if ((f === 'type' && s.kind === 'node' && !OBJECT_KINDS.includes(val) && M.nodeById(doc,s.id)?.selectionBehavior) ||
          (f === 'kind' && s.kind === 'edge' && val !== 'object' && doc.edges.find(edge => edge.id === s.id)?.selectionBehavior))
        throw Error('請先解除 Selection Behavior 綁定。');
      if (synced() && s.kind === 'edge' && ['from', 'to', 'sourcePin', 'targetPin', 'name', 'constraint', 'weight'].includes(f)) {
        structural(draft => {
          const edge = draft.edges.find(item => item.id === s.id);
          if (val) edge[f] = val; else delete edge[f];
          if (f === 'name' || f === 'constraint' || f === 'weight') {
            return [{ type: 'edge-text', edgeId: s.id, field: f, value: val }];
          }
          if (edge.kind === 'object' && (f === 'from' || f === 'to')) {
            const pin = choosePin(draft, val, f === 'from' ? 'out' : 'in');
            if (!pin) return;
            edge[f === 'from' ? 'sourcePin' : 'targetPin'] = pin;
          }
          M.resetEdge(draft, edge);
          return [{ type: 'reconnect-edge', edgeId: s.id, ...endpoints(edge) }];
        });
        renderProps();
        return;
      }
      const rateField = ['rateKind', 'rate', 'units'].includes(f);
      if (s.kind === 'edge' && rateField) {
        const update = draft => {
          const edge = draft.edges.find(item => item.id === s.id);
          if (edge.kind !== 'object') throw Error('Expected object flow');
          changeRate(edge, f, val);
          const properties = {};
          for (const key of ['rateKind', 'rate', 'units']) {
            if (edge[key] !== undefined) properties[key] = edge[key];
          }
          return [{ type: 'object-rate', edgeId: edge.id, properties }];
        };
        if (synced()) structural(update);
        else { update(doc); commit(before); }
        renderProps();
        return;
      }
      if (s.kind === 'node' && (f === 'pin-streaming' || rateField)) {
        const pins = structuredClone(M.nodeById(doc, s.id).pins);
        const pin = pins.find(p => p.id === e.target.dataset.pinId);
        if (rateField) changeRate(pin, f, val);
        else pin.streaming = val === 'true';
        if (synced()) {
          structural(draft => {
            M.setPins(draft, s.id, pins);
            return [{ type: 'replace-pins', nodeId: s.id,
              pins: pins.map(({ dir, ...p }) => ({ ...p, direction: dir })) }];
          });
          renderProps();
        } else {
          M.setPins(doc, s.id, pins);
          commit(before);
          renderProps();
        }
        return;
      }
      const edit = semanticProperty(s, f, val, e.target.dataset.pinId);
      if (edit) {
        try { commitSemanticProperty(edit); }
        catch (err) { refreshSemanticFields(); toast(err.message, 5000); }
        return;
      }
      if (s.kind === 'node') {
        const n = M.nodeById(doc, s.id);
        const specialPins = hasBoundPins(n.type);
        if (f==='label' && (state.projection?.path==='branches' || dataMode()) && n.type==='action') {
          M.updateNodeOnly(doc, s.id, {label:val});
        } else if (dataMode() && f==='processRef' && n.ref) {
          const ctx=JSON.parse(state.projection.contextKey);
          const scope=ctx.library?.processes.find(p=>p.id===ctx.processId)?.scope ?? '';
          // An explicit local definition can shadow an unscoped library process.
          const target=ctx.library?.processes.find(p=>p.name===val && (p.scope ?? '')===scope &&
            (ctx.processId || p.id===ctx.definitions?.[val]?.origin));
          M.updateNodeOnly(doc,n.id,{ref:val,label:val,targetProcessId:target?.id,
            ...(n.invocation && {interaction:val,invocation:{...n.invocation,reference:val}})});
        } else if (dataMode() && f==='operationChoice' && val) {
          const op=JSON.parse(state.projection.contextKey).library.structure.find(o=>o.id===val);
          const a={...n.invocation,operationRefId:op.id,operation:op.name,receiverTypeId:op.ownerId};
          if (a.receiverTypeId!==n.invocation.receiverTypeId) delete a.receiverRoleId;
          if (val!==n.invocation.operationRefId) delete a.signature;
          M.updateNodeOnly(doc,n.id,{invocation:a,label:n.label});
        } else if (dataMode() && f.startsWith('invoke-') && n.invocation) {
          const a = {...n.invocation}, key=f.slice(7);
          if (key==='arguments') delete a.argumentPins;
          if (key==='returnValue' && !val.trim()) delete a.resultPin;
          if (!val.trim()) delete a[key];
          else a[key] = key==='arguments' ? JSON.parse(val) : val.trim();
          M.updateNodeOnly(doc,n.id,{invocation:a,label:n.label});
        } else if (dataMode() && f==='label' && n.interaction) {
          M.updateNodeOnly(doc,n.id,{label:val});
        } else if (f==='specialTarget' && n.specialAction) {
          M.updateNodeOnly(doc,n.id,{specialAction:{...n.specialAction,target:val.trim()}});
        } else if (f === 'decisionInputBehavior' && n.type === 'decision') {
          const behavior = val.trim();
          if (behavior && !state.projection && !doc.meta.source) {
            editLocalData(draft => { M.nodeById(draft, n.id).decisionInputBehavior = behavior; });
            renderProps();
            return;
          }
          if (behavior) n.decisionInputBehavior = behavior;
          else delete n.decisionInputBehavior;
        } else if (dataMode() && n.parameterId && ['parameterId', 'parameterName', 'parameterType', 'parameterDirection', 'parameterStreaming'].includes(f)) {
          const p = doc.meta.activity.parameters.find(p => p.id === (f === 'parameterId' ? val : n.parameterId));
          if (!p) throw Error('Unknown activity parameter');
          if (f === 'parameterName') p.name = val.trim();
          if (f === 'parameterDirection') p.direction = val;
          if (f === 'parameterType') p.typeId = val.trim();
          if (f === 'parameterStreaming') p.streaming = e.target.checked;
          for (const node of doc.nodes) if (node === n || node.parameterId === p.id)
            M.updateNodeOnly(doc, node.id, { parameterId: p.id, label: p.name, objectType: p.typeId });
        } else if (dataMode() && OBJECT_KINDS.includes(n.type) && ['label', 'objectType', 'state'].includes(f)) {
          // The data graph owns these fields. Sharing the edit would rewrite
          // the PA import context and invalidate the original source binding.
          if (!val && f !== 'label') delete n[f];
          M.updateNodeOnly(doc, s.id, !val && f !== 'label' ? { type: n.type } : { [f]: val });
        } else if ((dataMode() || specialPins) && ['pin-name', 'pin-type'].includes(f)) {
          const pins = structuredClone(n.pins);
          const pin = pins.find(p => p.id === e.target.dataset.pinId);
          pin[f === 'pin-name' ? 'name' : 'type'] = val.trim();
          if (specialPins) opts.semantic.actions.validateAction({ ...n, pins });
          M.setPins(doc, n.id, pins);
        } else if (n.boundary && f==='boundaryDir') n.boundary.dir = val;
        else if(n.boundary && f==='collectionChoice' && val) {
          const rows=JSON.parse(state.projection.contextKey).library.structure;
          const feature=rows.find(t=>t.id===val);
          const type=rows.find(t=>t.id===feature.typeId);
          Object.assign(n.boundary,{collectionId:val,elementTypeId:type.id,elementType:type.name||type.id});
        }
        else if (n.boundary && ['collectionId','elementTypeId'].includes(f)) {
          if (val.trim()) n.boundary[f]=val.trim(); else delete n.boundary[f];
        }
        else if (n.boundary && ['collection', 'elementType'].includes(f)) n.boundary[f] = val.trim();
        else if (f === 'x' || f === 'y') M.moveNode(doc, s.id, f === 'x' ? +val : n.x, f === 'y' ? +val : n.y);
        else if (f === 'width' || f === 'height') M.updateNode(doc, s.id, { [f]: Math.max(4, +val || n[f]) });
        else if (f === 'pins') {
          const base = e.target.dataset.base ?? e.target.defaultValue;
          if ((semanticNode(n.id) || dataMode()) && base !== (n.pins || []).map(pinLine).join('\n')) {
            toast('Pin 已更新，請先複製草稿並重新選取節點後合併。', 5000);
            return;
          }
          const pins = parsePins(val, n.pins, synced() || dataMode() || specialPins);
          if (specialPins) opts.semantic.actions.validateAction({ ...n, pins });
          if ((semanticNode(n.id) || dataMode() || specialPins) && doc.edges.some(edge => [[edge.from, edge.sourcePin], [edge.to, edge.targetPin]]
            .some(([owner, pinId]) => owner === n.id && pinId && !pins.some(pin => pin.id === pinId)))) {
            throw new Error('此 pin 仍有連線。改名時請使用對應的 pin 名稱欄位。');
          }
          if (synced()) {
            if (structural(draft => {
              for (const pin of pins) pin.id ||= crypto.randomUUID();
              M.setPins(draft, s.id, pins);
              return [{ type: 'replace-pins', nodeId: s.id,
                pins: pins.map(({ dir, ...pin }) => ({ ...pin, direction: dir })) }];
            })) renderProps();
            return;
          }
          M.setPins(doc, s.id, pins);
        }
        else if (f === 'region') M.setNodeRegion(doc, s.id, val || null);
        else if (['objectType', 'state', 'keyword', 'joinSpec', 'orientation'].includes(f)) {
          if (val) M.updateNode(doc, s.id, { [f]: val });
          else { delete n[f]; M.updateNode(doc, s.id, { type: n.type }); }
        } else {
          if (f === 'type' && val !== n.type && opts.semantic?.actions) {
            if (n.decisionInputBehavior) throw Error('請先清除此決策的 Decision Input Behavior。');
            const keys = opts.semantic.actions.actionKeys(n.type);
            if (keys) for (const key of keys.split(' ')) delete n[key];
          }
          M.updateNode(doc, s.id, { [f]: val });
        }
      } else if (s.kind === 'edge') {
        const ed = doc.edges.find(x => x.id === s.id);
        if (f === 'kind' && ed.transformationBehavior && val !== 'object') {
          throw Error('請先移除此物件流的 Transformation Behavior。');
        }
        if (dataMode() && f==='decisionInput') {
          if (val==='true') ed.decisionInput=true; else delete ed.decisionInput;
        } else if (dataMode() && ['from', 'to'].includes(f)) {
          dataEndpoint(doc, ed, f, val);
          M.resetEdge(doc, ed);
        } else if (val) ed[f] = val; else delete ed[f];
        if (f === 'kind' && val !== 'control') delete ed.loopBounds;
        if (f === 'sourcePin' || f === 'targetPin') M.resetEdge(doc, ed);
      } else if (s.kind === 'lane') {
        if (f === 'name') M.laneById(doc, s.id).name = val || '(unnamed)';
        if (f === 'width') {
          if (M.resizeLane(doc, s.id, +val) === false) toast('無法保留連線，已還原寬度。');
          else if (M.laneById(doc,s.id).width > +val) toast('已套用可容納同層節點的最小寬度。');
        }
      } else if (s.kind === 'note') {
        M.updateNote(doc, s.id, { [f]: val });
      } else if (s.kind === 'region') {
        if (dataMode() && f === 'boundaryName') {
          const r = M.regionById(doc,s.id);
          const pin = r.pins.find(p=>p.id===e.target.dataset.boundaryId);
          if (r.pins.some(p=>p!==pin && p.dir===pin.dir && p.name===val.trim())) throw Error('同方向的 pin 需要不同名稱。');
          pin.name = val.trim();
        } else if (dataMode() && f === 'structuredParent') {
          for (const p of doc.regions) if (p.kind==='structured') p.members = p.members.filter(id=>id!==s.id);
          if (val) M.regionById(doc,val).members.push(s.id);
        } else if (dataMode() && f === 'structuredPins') {
          const r = M.regionById(doc,s.id);
          const pins = parsePins(val,r.pins,true).map(p=>({...p,id:p.id || crypto.randomUUID()}));
          M.updateRegion(doc,s.id,{pins});
        } else M.updateRegion(doc, s.id, { [f]: f === 'padding' ? Math.min(300, Math.max(0, +val || 0)) : val });
      }
    } catch (err) { toast(err.message, 5000); renderProps(); return; }
    commit(before, { rerouteObstructions: s.kind === 'node' && ['x','y','lane','width','height','label','type','orientation'].includes(f) });
    if (e.target.type === 'number' && (s.kind === 'lane' || s.kind === 'node')) {
      const item = s.kind === 'lane' ? M.laneById(state.doc,s.id) : M.nodeById(state.doc,s.id);
      if (Number.isFinite(item?.[f])) e.target.value = r1(item[f]);
    }
    fieldBefore = snapshot();
    if (f.startsWith('pin-') && hasBoundPins(M.nodeById(doc,s.id)?.type)) renderProps();
    else if (dataMode() && f.startsWith('pin-')) refreshSemanticFields();
    if (f.startsWith('parameter')) renderProps();
    if (['type', 'lane', 'region', 'pins', 'kind', 'orientation', 'from', 'to', 'structuredPins', 'boundaryName', 'boundaryDir'].includes(f)) renderProps();
  });
  propsBox.addEventListener('click', e => {
    const cmd = e.target.dataset && e.target.dataset.cmd;
    const s = state.sel;
    if (s && (cmd === 'bind-selection' || cmd === 'clear-selection')) {
      const read = key => propsBox.querySelector('[data-selection="' + key + '"]').value;
      const target = read('owner');
      const binding = cmd === 'bind-selection'
        ? {id:read('id').trim() || crypto.randomUUID(), reference:read('reference').trim()} : undefined;
      const update = draft => opts.semantic.selectionBehavior.update(draft,s,target,binding);
      try {
        if (synced()) structural(update);
        else mutate(() => update(state.doc));
        renderProps();
      } catch (error) { toast(error.message,5000); }
      return;
    }
    if (s?.kind === 'edge' && ['apply-transformation', 'clear-transformation'].includes(cmd)) {
      try {
        const binding = cmd === 'clear-transformation' ? undefined : Object.fromEntries(
          Array.from(propsBox.querySelectorAll('[data-transformation]'), input => [input.dataset.transformation, input.value.trim()]));
        if (binding && Object.values(binding).some(value => !value)) throw Error('請輸入轉換參照、來源型別和結果型別。');
        const update = doc => {
          const edge = doc.edges.find(item => item.id === s.id);
          if (edge?.kind !== 'object') throw Error('Expected object flow');
          if (binding) edge.transformationBehavior = binding;
          else delete edge.transformationBehavior;
          return [{ type: 'object-transformation', edgeId: edge.id, binding }];
        };
        if (synced()) structural(update);
        else if (dataMode()) mutate(() => update(state.doc));
        else if (!state.projection && !state.doc.meta.source) editLocalData(update);
        else if (!state.projection || state.projection.path === 'legacy') mutate(() => update(state.doc));
        renderProps();
      } catch (err) { toast(err.message, 5000); }
      return;
    }
    if ((cmd === 'apply-bounds' || cmd === 'clear-bounds') && s?.kind === 'edge') {
      const edge = state.doc.edges.find(item => item.id === s.id);
      if (!edge?.loopBounds) return;
      const bounds = {};
      try {
        if (cmd === 'apply-bounds') {
          for (const field of propsBox.querySelectorAll('[data-bound]')) {
            const value = field.value.trim();
            if (!value) continue;
            if (!/^\d+$/.test(value)) throw Error('Invalid loop bounds');
            bounds[field.dataset.bound] = Number(value);
          }
        }
        UML.PrettyAD.loopBoundLabel(bounds);
        mutate(() => {
          if (edge.constraint === UML.PrettyAD.loopBoundLabel(edge.loopBounds)) delete edge.constraint;
          edge.loopBounds = bounds;
        });
        renderProps();
      } catch (err) { toast(err.message, 5000); }
      return;
    }
    if (cmd === 'bind-special' && s?.kind === 'node' && !HU.active()) {
      try {
        const node = M.nodeById(state.doc,s.id);
        const value = key => propsBox.querySelector('[data-special-'+key+']').value.trim();
        const interaction = node.interaction || value('id');
        const pinId = value('pin');
        const specialAction = {kind:value('kind'), target:value('target'), usageId:node.id,
          libraryId:interaction, ...(pinId && {pinId})};
        const patch = doc => M.updateNodeOnly(doc,s.id,{interaction,specialAction});
        if (dataMode()) mutate(()=>patch(state.doc));
        else if (!state.projection && !state.doc.meta.source) editLocalData(patch);
        renderProps();
      } catch (error) { toast(error.message,5000); }
      return;
    }
    if (cmd === 'apply-action' && s?.kind === 'node') {
      try {
        const node = M.nodeById(state.doc, s.id);
        const changes = opts.semantic.actions.patch(node,
          key => propsBox.querySelector('[data-sem="' + key + '"]').value,
          Array.from(propsBox.querySelectorAll('[data-sem="payloadPin"]:checked'), p => p.value));
        if (isDataAction(node.type)) changes.type = node.type;
        if (isDataAction(node.type) && !state.projection && !state.doc.meta.source) {
          editLocalData(doc => M.updateNodeOnly(doc, s.id, changes));
        } else {
          mutate(() => M.updateNodeOnly(state.doc, s.id, changes));
        }
        renderProps();
      } catch (err) { toast(err.message, 5000); }
      return;
    }
    if (cmd === 'add-parameter' && dataMode() && !HU.active()) return addParameter();
    if (state.projection?.path === 'handlers' && !HU.active()) {
      if (cmd === 'toggle-scope') {
        const id = e.target.dataset.regionId;
        const collapsed = new Set(state.projection.collapsed);
        if (collapsed.has(id)) collapsed.delete(id); else collapsed.add(id);
        const before = snapshot();
        select(null);
        commit(before, { projection: { ...state.projection, collapsed: [...collapsed] }, fresh: true });
        renderProps(); render();
        return;
      }
      if (cmd === 'apply-handlers') {
        try {
          const { source, contextKey, collapsed } = state.projection;
          const context = JSON.parse(contextKey);
          for (const field of propsBox.querySelectorAll('[data-catch]')) {
            (context.options.catchTargets ??= {})[field.dataset.catch]=field.value;
          }
          for (const field of propsBox.querySelectorAll('[data-handler-exit]')) {
            const sourceId = field.dataset.handlerExit;
            const exits = context.options.interruptExits ??= {};
            if (sourceId === field.value) delete exits[sourceId];
            else exits[sourceId] = field.value;
          }
          for (const field of propsBox.querySelectorAll('[data-event-edge]')) {
            const edge = state.doc.edges.find(e => e.id === field.dataset.eventEdge);
            if (edge.handler.event !== field.value.trim())
              (context.options.handlerEvents ??= {})[edge.handler.sourceEdgeId || edge.id] = field.value.trim();
          }
          for (const field of propsBox.querySelectorAll('[data-handler-id]')) {
            const edge = state.doc.edges.find(e => e.id === field.dataset.handlerId);
            const value = field.value.trim();
            if (!value) throw Error('請填寫條件 ID 和例外型別。');
            if (edge.handler.kind === 'region') context.options.regionConditions[edge.handler.event] = value;
            else (context.options.exceptionTypes ??= {})[edge.id] = value;
          }
          const { input, projection } = opts.semantic.generate({ name: state.name, source, context }, 'smart', UML);
          if (projection.path !== 'handlers') throw Error('無法重建處理器。');
          projection.collapsed = [...collapsed];
          const doc = structuredClone(state.doc);
          doc.meta.source = input.meta.source;
          for (const edge of doc.edges) {
            const next = input.edges.find(e => e.id === edge.id);
            if (!next.handler && !edge.handler) continue;
            edge.kind = next.kind;
            edge.handler = next.handler;
            edge.interruptRegionId = next.interruptRegionId;
            edge.name = next.name;
            if (!next.handler) continue;
            if (['accept','interrupt'].includes(edge.handler.kind)) {
              const trigger = edge.handler.triggerNodeId || edge.from;
              M.nodeById(doc, trigger).label = input.nodes.find(n=>n.id===trigger).label;
            }
            if (edge.kind === 'exception') {
              edge.name = next.name;
              if (edge.to!==next.to) {
                edge.to=next.to;
                edge.targetPin=next.targetPin;
                M.resetEdge(doc,edge);
              }
              const target = M.nodeById(doc, edge.to) || M.regionById(doc, edge.to);
              target.pins.find(pin => pin.id === edge.targetPin).type = next.name;
            }
          }
          const updated = withHandlerAnnotations(projection, doc);
          opts.semantic.verifyPreview(doc, updated);
          commit(snapshot(), { doc, projection: updated, fresh: true });
          renderProps();
        } catch (error) { toast(error.message, 5000); }
        return;
      }
    }
    if (!cmd || !s) return;
    if (HU.run(cmd, s.id)) return;
    const doc = state.doc;
    switch (cmd) {
      case 'delete': deleteSelection(); break;
      case 'clear-local-label':
        try { commitSemanticProperty({ type: 'occurrence-label', nodeId: s.id }); }
        catch (err) { toast(err.message, 5000); }
        break;
      case 'edit-interaction': {
        // Task 4: the host's shared interaction editor; the edit is one undo step.
        if (HU.active() || typeof opts.editInteraction !== 'function') break;
        const node = semanticNode(s.id);
        const projection = state.projection;
        const openingRevision = state.revision;
        opts.editInteraction({
          nodeId: s.id,
          doc,
          prepareDraft: () => {
            const draft = M.clone(doc);
            return { doc: draft, updateNode: (id, props) => {
              const occurrence = semanticNode(id)?.occurrence;
              const keepLocal = occurrence?.local?.label !== undefined &&
                occurrence.interactionId === M.nodeById(draft, id)?.interaction;
              M.updateNodeOnly(draft, id, keepLocal ? { ...props, label: occurrence.local.label } : props);
            } };
          },
          commit: draft => { commit(snapshot(), { doc: draft }); renderProps(); },
          isCurrent: () => state.doc === doc && state.projection === projection && state.revision === openingRevision && !destroyed,
          ...(node?.kind === 'action' && {
            semanticDocument: projection.document,
            saveAction: value => {
              commitSemanticProperty({ type: 'action-input', nodeId: s.id, value });
              renderProps();
            },
          }),
        });
        break;
      }
      case 'connect-from': setMode('connect'); state.connectFrom = s.id; $('#mode-hint').textContent = '點擊終點節點（Esc 取消）'; render(); break;
      case 'autosize': mutate(() => { const n = M.nodeById(doc, s.id); M.updateNode(doc, s.id, { type: n.type }); }, {rerouteObstructions:true}); renderProps(); break;
      case 'add-note': {
        const q = mutate(() => M.addNote(doc, { text: '註解', attachTo: s.id }));
        select('note', q.id); render(); focusField('text');
        break;
      }
      case 'map-values': {
        const n=M.nodeById(doc,s.id);
        const a={...n.invocation};
        const args=Array.from(propsBox.querySelectorAll('[data-argument-pin]'),field=>field.value);
        const result=propsBox.querySelector('[data-result-pin]')?.value;
        if (args.some(Boolean)) a.argumentPins=args; else delete a.argumentPins;
        if (result) a.resultPin=result; else delete a.resultPin;
        return mutate(()=>M.updateNodeOnly(doc,n.id,{invocation:a,label:n.label}));
      }
      case 'open-process': {
        const ref = M.nodeById(doc,s.id)?.ref;
        const context=JSON.parse(state.projection.contextKey);
        const def=context.definitions?.[ref];
        if (def?.kind!=='AD' || !def.source) return toast('Missing process');
        try {
          const process=context.library?.processes.find(p=>p.id===M.nodeById(doc,s.id)?.targetProcessId);
          const childProject = process ? opts.semantic.projectInput(context.library,process.id) :
            {source:def.source,context:{interactions:context.interactions || {},definitions:context.definitions,
              ...(context.library && !context.processId && {library:context.library})}};
          const child=M.prepare(opts.semantic.generate({...childProject,name:ref},'smart',UML).input).doc;
          const dialog=document.createElement('dialog');
          const history=[];
          function preview(current,model) {
          const name=current?.name ?? ref;
          const image=document.createElement('img');
          image.alt=name;
          image.style.maxWidth='80vw';
          image.style.maxHeight='70vh';
          image.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(UML.exportSVG(M.toDrawing(model),name));
          const close=document.createElement('button');
          close.textContent='返回';
          close.onclick=()=>{
            const last=history.pop();
            if (last) preview(...last); else dialog.close();
          };
          dialog.onclose=()=>dialog.remove();
          dialog.replaceChildren(current ? (current.scope || '/')+' · '+name+' ('+current.id+')' : name,image,close);
          for (const call of model.nodes.filter(n=>n.targetProcessId)) {
            const next=context.library.processes.find(p=>p.id===call.targetProcessId);
            const button=document.createElement('button');
            button.textContent=call.ref+' ('+call.targetProcessId+')';
            button.disabled=!next || current?.id===next.id || history.some(([p])=>p?.id===next.id);
            if(button.disabled) button.title='循環或不存在的流程參照';
            button.onclick=()=>{
              try {
                const p=opts.semantic.projectInput(context.library,next.id);
                const view=M.prepare(opts.semantic.generate({...p,name:next.name},'smart',UML).input).doc;
                history.push([current,model]);
                preview(next,view);
              } catch(e) { button.textContent=e.message; }
            };
            dialog.append(button);
          }
          }
          preview(process,child);
          document.body.append(dialog);
          dialog.showModal();
        } catch (error) { toast(error.message,5000); }
        return;
      }
      case 'edit-interrupt': return interruptInspector(false);
      case 'add-expansion-pair': {
        if (!dataMode() || s.kind!=='region') return;
        const draft = structuredClone(doc);
        const owner = M.regionById(draft,s.id);
        if (!owner.unbound) return;
        delete owner.unbound;
        addExpansionPair(draft,owner,M.nodeById(draft,owner.members[0]));
        commit(snapshot(),{doc:draft});
        renderProps(); render();
        return;
      }
      case 'add-boundary': {
        if (!dataMode() || s.kind!=='region') return;
        const draft = structuredClone(doc);
        const owner = M.regionById(draft,s.id);
        const dir = e.target.dataset.dir;
        const member = M.nodeById(draft,owner.members[0]);
        const names = new Set(draft.nodes.filter(n=>n.boundary?.regionId===s.id).map(n=>n.boundary.collection));
        const prefix = dir==='in'?'inputs':'outputs';
        let i = 1;
        while (names.has(prefix+i)) i++;
        const node = M.addNode(draft,{type:'object',label:'',lane:member.lane,x:member.x,y:member.y,
          boundary:{regionId:s.id,dir,collection:prefix+i,elementType:'Object'}});
        if (commit(snapshot(),{doc:draft})!==false) select('node',node.id);
        renderProps(); render();
        return;
      }
      case 'new-expansion': {
        const n = M.nodeById(doc, s.id);
        const region = mutate(() => {
          const r = M.addRegion(doc, { kind: 'expansion', mode: 'iterative', members: [n.id] });
          addExpansionPair(doc,r,n);
          return r;
        });
        select('region', region.id); render();
        break;
      }
      case 'clause-add':
      case 'clause-up':
      case 'clause-down':
      case 'clause-remove': {
        const rows = propsBox.querySelector('[data-clauses]');
        const row = e.target.closest('[data-clause]');
        if (cmd==='clause-add') rows.insertAdjacentHTML('beforeend',clauseFields(doc,M.regionById(doc,s.id),
          {id:crypto.randomUUID(),test:[],body:[],bindings:[]}));
        else if (cmd==='clause-remove') row.remove();
        else if (cmd==='clause-up' && row.previousElementSibling) row.previousElementSibling.before(row);
        else if (cmd==='clause-down' && row.nextElementSibling) row.nextElementSibling.after(row);
        return;
      }
      case 'clear-conditional':
      case 'apply-conditional': {
        if (!dataMode() || s.kind!=='region') return;
        const draft = structuredClone(doc);
        const r = M.regionById(draft,s.id);
        if (cmd==='clear-conditional') delete r.conditional;
        else {
          const clauses = Array.from(propsBox.querySelectorAll('[data-clause]'),readClause);
          r.conditional = {clauses};
          r.members = clauses.flatMap(c=>[...c.test,...c.body]);
        }
        commit(snapshot(),{doc:draft});
        renderProps(); render();
        return;
      }
      case 'apply-loop': {
        if (!dataMode() || s.kind!=='region') return;
        const draft = structuredClone(doc);
        const r = M.regionById(draft,s.id);
        if (r.kind!=='structured') return;
        const loop = {setup:[],test:[],body:[],variables:[],
          testedFirst:propsBox.querySelector('[data-loop-position]').value==='first',
          condition:propsBox.querySelector('[data-loop-condition]').value.trim(),
          decider:propsBox.querySelector('[data-loop-decider]').value};
        for (const field of propsBox.querySelectorAll('[data-loop-member]')) loop[field.value].push(field.dataset.loopMember);
        for (const row of propsBox.querySelectorAll('[data-loop-input]')) {
          const input = row.dataset.loopInput;
          const name = row.querySelector('[data-loop-name]').value.trim();
          const bodyOutput = row.querySelector('[data-loop-update]').value;
          const result = row.querySelector('[data-loop-result]').value;
          if (name || bodyOutput || result) loop.variables.push({
            id:r.loop?.variables.find(v=>v.input===input)?.id || crypto.randomUUID(),name,input,bodyOutput,result});
        }
        r.loop = loop;
        commit(snapshot(),{doc:draft});
        renderProps(); render();
        return;
      }
      case 'wrap-structured': {
        if (!dataMode() || s.kind!=='region') return;
        const draft = structuredClone(doc);
        const parent = draft.regions.find(p=>p.members.includes(s.id));
        const outer = M.addRegion(draft,{kind:'structured',label:'Group',members:[s.id]});
        if (parent) parent.members = parent.members.map(id=>id===s.id ? outer.id : id);
        if (commit(snapshot(),{doc:draft}) !== false && M.regionById(state.doc,outer.id)) select('region',outer.id);
        renderProps(); render();
        break;
      }
      case 'new-region': {
        if (synced() && !HU.active() && e.target.dataset.kind === 'interruptible') return interruptInspector(true);
        const r = mutate(() => { const reg = M.addRegion(doc, { kind: e.target.dataset.kind, members: [] }); M.setNodeRegion(doc, s.id, reg.id); return reg; });
        select('region', r.id); render();
        toast('已建立區域；在其他節點的屬性中選擇此區域即可加入');
        break;
      }
      case 'reset-edge': mutate(() => M.resetEdge(doc, doc.edges.find(x => x.id === s.id))); renderProps(); break;
      case 'reverse-edge': if (synced()) {
        structural(draft => {
          const edge = draft.edges.find(item => item.id === s.id);
          [edge.from, edge.to] = [edge.to, edge.from];
          if (edge.kind === 'object') {
            edge.sourcePin = choosePin(draft, edge.from, 'out');
            if (!edge.sourcePin) return;
            edge.targetPin = choosePin(draft, edge.to, 'in');
            if (!edge.targetPin) return;
          }
          M.resetEdge(draft, edge);
          return [{ type: 'reconnect-edge', edgeId: s.id, ...endpoints(edge) }];
        });
        renderProps();
        break;
      }
      mutate(() => {
        const ed = doc.edges.find(x => x.id === s.id);
        const t = ed.from; ed.from = ed.to; ed.to = t;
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
      ['穿回來源', 'sourcePenetrations', 'zero'], ['穿回目標', 'targetPenetrations', 'zero'], ['斜線段', 'illegalDiagonals', 'zero'],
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
    const status = $('#doc-status');
    const semantic = state.projection?.path === 'semantic' ? state.projection : null;
    for (const control of $$('#semantic-kind, [data-action="object-flow"]')) control.hidden = !synced() && !(dataMode() && control.dataset.action === 'object-flow');
    status.dataset.projectionPath = state.projection?.path ?? 'none';
    status.dataset.projectionReason = state.projection?.path === 'legacy' ? state.projection.reason : '';
    status.dataset.semanticStatus = ['handlers', 'branches', 'data', 'partitions'].includes(state.projection?.path) ? 'synced' : semantic ? (semantic.stale ? 'stale' : 'synced') : 'none';
    status.dataset.processId = semantic?.document.processId ?? '';
    status.dataset.sourceStale = String(doc.meta.sourceStale === true);
    status.dataset.dirty = String(isDirty());
    status.textContent = `${st}${isDirty() ? ' · 有未儲存的變更' : ' · 已儲存'}${semantic?.stale ? ' · 語意模型尚未同步' : ''}`;
    $('[data-action="undo"]').disabled = !state.undo.length;
    $('[data-action="redo"]').disabled = !state.redo.length;
    if (document.activeElement !== $('#doc-name')) $('#doc-name').value = state.name;
  }

  // --------------------------------------------------- file operations --
  function prepareInput(data, strict = false) {
    const result = M.prepare(data, layoutOptions(), strict);
    // Older nested layouts identify the trigger on the outgoing handler edge.
    for (const node of result.doc.nodes.filter(n => n.type === 'accept' || isDataAction(n.type))) {
      if (node.type === 'accept' && result.doc.edges.some(e => e.from === node.id && ['accept','interrupt'].includes(e.handler?.kind)))
        node.handlerTrigger = true;
      opts.semantic?.actions?.validateAction(node);
    }
    if (strict && (result.mode !== 'restored' || result.warnings.length)) {
      throw new Error('Activity project data has invalid elements or missing layout coordinates.');
    }
    const validation = HL.validateDocument(result.doc);
    if (!validation.ok) throw new Error(strict ? validation.message : '子活動資料不合法：' + validation.message);
    if (result.doc.hierarchies) HL.refresh(result.doc);
    return result;
  }

  function verifyProjectionWarnings(warnings, projection) {
    // Native PA can report an unguarded choice or local termination without losing any records.
    const errors = warnings.filter(warning => projection?.path !== 'branches' ||
      !/^(alt without guards:|par: a branch that terminates)/.test(warning));
    if (errors.length) throw Error(errors.join('\n'));
  }

  function prepareSaved(data, strict, preview) {
    data = opts.semantic?.normalizeTransformationSnapshot?.(data) ?? data;
    const projection = preview ?? opts.semantic?.restore?.(data, UML);
    if (preview) opts.semantic.verifyPreview(data, preview);
    const result = prepareInput(data, strict);
    if (['handlers', 'branches', 'data', 'partitions'].includes(projection?.path) || (projection?.path === 'semantic' && !projection.stale)) {
      verifyProjectionWarnings(result.warnings, projection);
      opts.semantic.verifyPreview(result.doc, projection);
    }
    return { ...result, projection };
  }

  function loadInput(data, name, quiet, loadOpts) {
    if (HU.active()) { toast('請先 Accept 或 Reject 目前的子活動修改。'); return false; }
    let res;
    try {
      res = prepareSaved(data, false, loadOpts?.projection);
    } catch (err) { toast('無法載入：' + err.message, 5000); return false; }
    const applied = applyInput(res, name, quiet, loadOpts);
    if (applied) opts.onNewDocument?.();
    return applied;
  }

  function applyInput(res, name, quiet, loadOpts) {
    HU.reset();
    HU.resetView();
    state.lastDown = null;
    state.doc = res.doc;
    const camera=navigation.load(state.doc);
    state.projection = res.projection ?? null;
    state.name = name || (res.doc.meta && res.doc.meta.name) || 'untitled';
    state.undo = []; state.redo = []; state.sel = null; state.mode = 'select';
    state.documentId = state.revision = ++nextRevision;
    state.savedRevision = loadOpts?.clean || (!loadOpts?.generated && res.mode === 'restored') ? state.revision : null;
    state.savedName = state.name;
    if (res.mode === 'auto') res.doc.meta.autoMetrics = AL.computeMetrics(res.doc);
    afterChange();
    clearTimeout(metricsTimer);
    renderMetrics();
    if(!loadOpts?.work && camera && state.doc.meta.navigationGH.display?.expansion) HU.restoreView(state.doc.meta.navigationGH.display);
    restoreView(loadOpts?.work);
    if(!loadOpts?.work && camera){state.view=camera;render();}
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
  function confirmDiscard() { return !isDirty() || confirm('目前有未儲存的變更，確定要放棄嗎？'); }

  let lastSave = 0;
  async function save() {
    try { flushInspector(); }
    catch (error) { toast(error.message, 5000); return; }
    const request = ++lastSave;
    const name = ST.safeName($('#doc-name').value || state.name);
    state.name = name;
    state.doc.meta.name = name;
    const revision = state.revision;
    const documentId = state.documentId;
    try {
      const data = snapshotForSave();
      const res = await ST.save(name, data);
      if (destroyed || state.documentId !== documentId || request !== lastSave) return;
      markSaved(revision, name);
      if (isActive()) toast(`已儲存「${res.name}」到 ${res.where.join(' 與 ')}`);
    } catch (err) {
      if (!destroyed && state.documentId === documentId && request === lastSave) toast(err.message, 5000);
    }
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

  function copyMembership(input) {
    if (!state.doc.hierarchies?.length) return;
    input.hierarchies = structuredClone(state.doc.hierarchies);
    for (const group of input.hierarchies) delete group.geometry;
    input.meta.processAlgebraSynchronized = false;
  }

  function freshProjection() {
    if (HU.active()) return toast('請先完成子活動編輯。');
    // Legacy loops have no semantic document. Rebuild placement from PA, keeping edited edges.
    if ((!state.projection || state.projection.path === 'legacy') &&
        state.doc.meta.source?.processAlgebra && state.doc.edges.some(edge => edge.loopBounds)) {
      return runStructuredLayout($('#fresh-layout').value);
    }
    if (!['handlers', 'branches', 'data', 'partitions'].includes(state.projection?.path) && !synced()) return toast('此圖缺少同步語意，請使用一般排版。', 5000);
    try {
      const layout = $('#fresh-layout').value;
      const projection = dataMode() && opts.semantic.refreshActivityReferences
        ? opts.semantic.refreshActivityReferences(state.projection, opts.semantic.shared?.()?.library)
        : state.projection;
      const input = opts.semantic.fresh(projection, layout, UML);
      // Handler scope is regenerated from PA. Ordinary Accept bindings belong to the occurrence.
      if (state.projection.path === 'handlers') {
        for (const node of input.nodes.filter(n => n.type === 'accept' && !n.handlerTrigger)) {
          const old = M.nodeById(state.doc, node.id);
          if (old?.acceptEvent) node.acceptEvent = structuredClone(old.acceptEvent);
        }
      }
      copyMembership(input);
      const { doc, warnings } = prepareInput(input);
      // PrettyAD can route across the target when the input pin faces away.
      // Keep its node placement and route against the final editor obstacles.
      // Branch diagrams have no pins. Keep the builder's separate decision ports.
      if (layout === 'structured' && state.projection.path !== 'branches') {
        for (const edge of doc.edges) M.resetEdge(doc, edge);
      }
      verifyProjectionWarnings(warnings, projection);
      opts.semantic.verifyPreview(doc, projection);
      doc.meta.name = state.name;
      if (state.doc.meta.sourceStale) doc.meta.sourceStale = true;
      doc.meta.layoutState = layout === 'smart' ? 'auto' : 'structured';
      commit(snapshot(), { doc, projection, keepState: true, fresh: true });
      validateSelection();
      renderProps();
      fit();
      toast('已從語意模型重新投影 · ' + layout);
    } catch (error) { toast('重新投影失敗：' + error.message, 5000); }
  }

  function runStructuredLayout(loopLayout) {
    const src = state.doc.meta.source;
    if (!src || !src.processAlgebra) return;
    if (partitionMode()) return applyPartition(state.projection,'structured');
    const projection = state.projection?.path === 'semantic' ? state.projection : null;
    if (projection?.stale) {
      toast('語意模型尚未同步，請使用智慧排版保留目前圖形。', 5000);
      return;
    }
    let fresh;
    try {
      const input = dataMode() || state.projection?.path === 'branches'
        ? opts.semantic.fresh(state.projection, 'structured', UML)
        : projection ? opts.semantic.draw(projection.document, src.processAlgebra, src.context, 'structured', UML)
        : UML.fromProcessAlgebra(src.processAlgebra, src.context, loopLayout || 'structured');
      fresh = M.prepare(input).doc;
    } catch (err) { toast('結構化排版失敗：' + err.message, 5000); return; }
    const doc = state.doc;
    const ids = list => list.map(o => o.id).sort().join('\u0001');
    const same = ids(doc.nodes) === ids(fresh.nodes) && ids(doc.edges) === ids(fresh.edges) && ids(doc.lanes) === ids(fresh.lanes);
    if (loopLayout && (!same || doc.edges.some(edge => !fresh.edges.some(f =>
        f.id === edge.id && f.from === edge.from && f.to === edge.to && f.kind === edge.kind)))) {
      return toast('Loop structure changed. Use Smart Layout.', 5000);
    }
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
      state.doc.meta.layoutState = loopLayout === 'smart' ? 'auto' : 'structured';
      delete state.doc.meta.autoMetrics;
    }, { keepState: true });
    validateSelection(); renderProps(); fit();
    if (loopLayout) return toast('Loop layout · ' + loopLayout);
    toast('已套用結構化排版（PrettyAD）');
  }

  // ------------------------------------------------- process algebra --
  const branchingExample = {
    name: 'Branching and joins',
    pa: '((i1 . C) alt (i2 . 0) alt (i3 . C)) >> fork(i4 . C, i5 . C, i6 . 0) >> join[ready] >> ([activityFinal]: i7 . 0)',
    context: { interactions: { i1: { guard: 'yes' }, i2: { guard: 'no' }, i3: { guard: 'else' } } },
  };
  const nestedExample = {
    name: 'Nested region handlers',
    pa: '([interrupt[iCancel: iRecover . C]]: ([accept[iEvent: iHandle . C]]: ([catch["PaymentError": iRefund . C]]: iCheck . iPay . C)))',
    context: { interactions: {}, options: { regionConditions: { iCancel: 'orderExpired' } } },
  };
  const paExample = value => value === 'parameters' ? opts.semantic.parameterExample : value === 'partitions' ? opts.semantic.partitionExample : value === 'objects' ? opts.semantic.objectExample : value === 'data' ? opts.semantic.dataExample : value === 'branches' ? branchingExample : value === 'nested' ? nestedExample : UML.examples()[+value];
  const PA_EXAMPLES = UML.examples().filter(ex => !/^Invalid/.test(ex.category));
  const paDialog = $('#pa-dialog');
  function refreshLibrary() {
    const shared=opts.semantic?.shared?.();
    if (!shared || !$('#ad-sync')) return;
    const context=JSON.parse(state.projection?.contextKey || '{}');
    const stale=context.library && opts.semantic.contextIdentity(context.library)!==opts.semantic.contextIdentity(shared.library);
    $('#ad-write').disabled=!!stale || !context.processId || !state.projection?.graph?.nodes.some(n=>n.referenceId);
    $('#ad-sync').textContent=stale ? '共享資料已變更，請重新載入' : context.processId || '';
    if (stale && !paDialog.open) toast('共享資料已變更，圖面保留本機版本');
  }
  $('#ad-read')?.addEventListener('click',()=>{
    try {
      const p=opts.semantic.projectInput(opts.semantic.shared().library,$('#ad-library').value);
      $('#pa-example').value='';
      $('#pa-source').value=p.source;
      $('#pa-context').value=JSON.stringify(p.context);
      $('#pa-error').textContent='';
    } catch(e) { $('#pa-error').textContent=e.message; }
  });
  $('#ad-write')?.addEventListener('click',()=>{
    try {
      const shared=opts.semantic.shared();
      const ctx=JSON.parse(state.projection.contextKey);
      const next=opts.semantic.proposeReferences(state.projection.graph,ctx,shared.library);
      const target=next.processes.find(p=>p.id===ctx.processId);
      if (confirm('更新共享流程 '+ctx.processId+' 的參照？其他本機編輯不會發布。\n'+target.expression)) {
        shared.onChange(next);
        $('#pa-error').textContent='';
      }
    } catch(e) { $('#pa-error').textContent=e.message; }
  });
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
      sel.innerHTML = h + '</optgroup><option value="nested">B · 巢狀區域與例外處理</option><option value="branches">C · 分支與匯合</option><option value="data">D · 資料與擴展（本機 AD 綁定）</option><option value="partitions">E · 多維分區與配置</option><option value="objects">E · 結構物件泳道</option>';
      sel.add(new Option('6.8 · 活動參數節點（宣告 v1）', 'parameters'));
    }
    if (index != null) { sel.value = String(index); fillPA(UML.examples()[index]); }
    else if (!$('#pa-source').value) { sel.value = '0'; fillPA(UML.examples()[0]); }
    paDialog.showModal();
    refreshLibrary();
  }
  $('#pa-example').addEventListener('change', e => { if (e.target.value !== '') fillPA(paExample(e.target.value)); });
  /** Builds a document from process algebra; returns false (and shows why) on errors. */
  function loadProcessAlgebra(source, context, layout, name, loadOpts) {
    let input;
    let projection;
    try {
      if (opts.semantic) {
        context = opts.semantic.resolveActivityReferences?.(source, context, opts.semantic.shared?.()?.library) ?? context;
        const targets = opts.semantic.structuralParts?.();
        if (targets && (context.options?.partitionBindings || source.includes('swimlanes'))) {
          context = structuredClone(context);
          context.options ??= {};
          context.options.partitionBindings = {...context.options.partitionBindings, targets, modelId:'project.structure'};
        }
        ({ input, projection } = opts.semantic.generate({ name, source, context }, layout, UML, { previous: state.projection }));
        if (projection.path === 'semantic' && state.projection?.path === 'semantic' &&
            projection.document.processId === state.projection.document.processId && state.doc.meta.sourceStale) {
          input.meta.sourceStale = true;
          copyMembership(input);
        }
      } else {
        input = UML.fromProcessAlgebra(source, context, layout);
      }
    } catch (err) {
      const where = err.line ? `（第 ${err.line} 行第 ${err.column} 欄）` : '';
      return { error: `${err.stage === 'parse' || err.line ? '語法錯誤' : '語意錯誤'}${where}：${err.message}` };
    }
    if (!loadInput(input, name, true, { ...loadOpts, projection, generated: true })) return { error: '無法載入活動圖，請查看工作區訊息。' };
    state.doc.meta.layoutState = layout === 'structured' ? 'structured' : 'auto';
    // Built from process algebra: the (empty) subactivity hierarchy matches the source.
    state.doc.meta.processAlgebraSynchronized = true;
    updateStatus();
    clearTimeout(metricsTimer);
    renderMetrics();
    toast(layout === 'structured' ? '已由程序代數建立（結構化排版 PrettyAD）' : '已由程序代數建立（智慧初始排版）', 4000);
    return { ok: true };
  }
  $('#pa-load').addEventListener('click', () => {
    $('#pa-error').textContent = '';
    let context = {};
    const raw = $('#pa-context').value.trim();
    if (raw) {
      try { context = JSON.parse(raw); } catch (err) { $('#pa-error').textContent = '互動定義不是合法的 JSON：' + err.message; return; }
    }
    if (!confirmDiscard()) return;
    const layout = ($('input[name=pa-layout]:checked') || {}).value || 'structured';
    const sel = $('#pa-example');
    const name = sel.value !== '' ? 'pa-' + ST.safeName(paExample(sel.value).name).toLowerCase() : 'process-algebra';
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
      case 'fresh-projection': freshProjection(); break;
      case 'structured-layout': runStructuredLayout(); break;
      case 'mode-add-node': setMode(state.mode === 'addNode' ? 'select' : 'addNode'); break;
      case 'object-flow': setMode('connect'); state.objectFlow = true; break;
      case 'mode-connect': setMode(state.mode === 'connect' ? 'select' : 'connect'); break;
      case 'add-lane': {
        if (partitionMode()) {
          const id = crypto.randomUUID();
          if (partitionAction('add',state.projection.graph.plan.dimensions[0].id,'新泳道',id)) select('lane',id);
          break;
        }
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
      case 'hierarchy-back': HU.run('hierarchy-back'); break;
      case 'hierarchy-reset-view': HU.run('hierarchy-reset-view'); break;
      case 'save': save(); break;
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
  $('#activity-depth')?.addEventListener('change', e => {
    navigation.reset();
    HU.changeView({ kind: 'depth', depth: Number(e.target.value) || null });
  });
  const sampleSel = $('#sample-select');
  let lastSampleValue = 'order-fulfilment';
  sampleSel.innerHTML = '<option value="">—</option><optgroup label="圖資料（智慧初始排版）">' +
    SAMPLES.list.map(s => `<option value="${s.name}">${esc(s.title)}</option>`).join('') + '</optgroup>' +
    '<optgroup label="程序代數範例（結構化排版）">' +
    PA_EXAMPLES.map(ex => `<option value="pa:${UML.examples().indexOf(ex)}">${esc(ex.name)}</option>`).join('') + '</optgroup>';
  function loadSample(value) {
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
  $('#doc-name').addEventListener('change', e => { state.name = ST.safeName(e.target.value); updateStatus(); });
  const extentButton = $('[data-action=original-extent]');
  const toggleExtent = () => {
    originalExtent = !originalExtent;
    extentButton.setAttribute('aria-pressed', String(originalExtent));
    syncCanvas();
  };
  extentButton?.addEventListener('click', toggleExtent);
  const observer = new ResizeObserver(syncCanvas);
  observer.observe(svg.parentElement);

  // ------------------------------------------------------------ startup --
  (async function start() {
    sampleSel.value = 'order-fulfilment';
    lastSampleValue = 'order-fulfilment';
    loadInput(SAMPLES.get('order-fulfilment'), 'order-fulfilment', true, { clean: true });
  }());

  function importJsonText(text, filename, projection) {
    const data = JSON.parse(text);
    const baseName = ST.safeName(String(filename || 'activity').replace(/\.json$/i, ''));
    const ok = loadInput(data, baseName, false, { projection });
    if (ok) {
      sampleSel.value = '';
      lastSampleValue = '';
    }
    return ok;
  }

  return {
    render,
    refreshLibrary, refreshPartitionTargets,
    fit,
    importJsonText,
    captureEditorState() {
      const { undo, redo, documentId, revision, savedRevision, savedName } = state;
      const projection = JSON.stringify(state.projection);
      return () => {
        Object.assign(state, { undo: undo.slice(), redo: redo.slice(), documentId, revision, savedRevision, savedName, projection: JSON.parse(projection) });
        updateStatus();
        renderProps();
        render();
      };
    },
    readView() {
      if (state.drag) throw Error('請先完成拖曳。');
      return { ...state.view, hierarchy: HU.captureView() };
    },
    restoreView,
    markProjectSaved() {
      // A completed project save supersedes any pending browser-save callback.
      lastSave++;
      markSaved();
    },
    exportProjectSnapshot() {
      if (HU.active()) throw new Error('Accept or reject the current Activity hierarchy edit before saving.');
      if (!state.doc) throw new Error('No Activity diagram is open.');
      const snapshot = snapshotForSave(true);
      snapshot.meta.name = state.name;
      return snapshot;
    },
    prepareProjectSnapshot(snapshot) {
      if (HU.active()) throw new Error('Accept or reject the current Activity hierarchy edit before opening a project.');
      if (snapshot.format !== M.FORMAT || snapshot.version !== M.VERSION ||
          !Array.isArray(snapshot.lanes) || !Array.isArray(snapshot.nodes) || !Array.isArray(snapshot.edges)) {
        throw new Error('Invalid Activity layout snapshot.');
      }
      const prepared = prepareSaved(snapshot, true);
      return work => {
        const openDlg = $('#open-dialog');
        if (openDlg && openDlg.open) openDlg.close();
        applyInput(prepared, prepared.doc.meta.name, true, { clean: true, work });
        sampleSel.value = '';
        lastSampleValue = '';
      };
    },
    getProcessAlgebra() {
      if (!state.doc) return null;
      return {
        name: state.name,
        meta: state.doc.meta,
        hasNativeObjectFlows: state.doc.edges.some(({ kind }) => kind === 'object'),
      };
    },
    destroy() {
      destroyed = true;
      resetClickSequence();
      navigation.destroy();
      HU.destroy();
      clearTimeout(toastTimer);
      clearTimeout(metricsTimer);
      unregisterKeyboard();
      extentButton?.removeEventListener('click', toggleExtent);
      observer.disconnect();
    },
  };
};
