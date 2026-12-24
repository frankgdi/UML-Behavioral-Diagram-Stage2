/*
 * Document model: normalisation of input from other teams, persistence
 * (serialise / restore without re-layout) and pure editing operations used
 * by the interactive editor. Works in the browser and in Node.
 *
 * This is the ONE representation of an activity diagram in the integrated
 * editor. Nodes carry the UML kinds and attributes of the PrettyAD symbol
 * library (pins, object type, state, join specification, ...); edges carry
 * their UML kind (control / object / interrupt / exception); interruptible
 * regions, structured nodes and notes are stored alongside.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./layout-engine.js'), require('./uml-bridge.js'));
  else root.ActivityModel = factory(root.ActivityLayout, root.ActivityUML);
}(typeof self !== 'undefined' ? self : this, function (AL, UML) {
  'use strict';

  const FORMAT = 'activity-diagram-layout';
  const VERSION = 2;
  const EDGE_KINDS = ['control', 'object', 'interrupt', 'exception'];
  function edgeKind(v) {
    if (v == null || v === '') return null;
    const k = String(v).toLowerCase().replace(/[\s_-]/g, '').replace(/(flow|edge)$/, '');
    if (EDGE_KINDS.includes(k)) return k;
    if (k === 'data') return 'object';
    if (k === 'interrupting') return 'interrupt';
    if (k === 'exceptionhandler') return 'exception';
    return null;
  }
  const REGION_KINDS = ['interruptible', 'structured'];
  const HEADER_H = AL.DEFAULTS.laneHeaderHeight;
  const MIN_LANE_W = 100;

  const clone = o => JSON.parse(JSON.stringify(o));
  const num = v => (v === null || v === undefined || v === '' ? NaN : Number(v));
  const pick = (o, keys) => { for (const k of keys) if (o && o[k] !== undefined && o[k] !== null) return o[k]; return undefined; };

  // ============================================================ normalise --
  /**
   * Accepts the formats other teams are likely to produce:
   *  - lanes as strings or objects ({id, name|label|title, order, width})
   *  - nodes with lane|swimlane|laneId|partition, label|name|text, type|kind
   *  - edges with from|source|src, to|target|dst, label|guard, waypoints|points
   * Returns {doc, warnings}.
   */
  function normalize(input) {
    const warnings = [];
    if (typeof input === 'string') input = JSON.parse(input);
    if (!input || typeof input !== 'object') throw new Error('Diagram must be a JSON object');
    let src = input.diagram && !input.nodes ? input.diagram : input;
    // PrettyAD Diagram Model (static renderer, process algebra): convert first
    if (UML && UML.isPadModel(src)) src = UML.fromPadModel(src, src.meta);
    const lanesIn = src.lanes || src.swimlanes || src.partitions || [];
    const nodesIn = src.nodes || src.activities || [];
    const edgesIn = src.edges || src.flows || src.transitions || [];

    const lanes = [];
    const laneIds = new Set();
    lanesIn.forEach((l, i) => {
      const o = typeof l === 'string' ? { id: l, name: l } : Object.assign({}, l);
      o.id = String(pick(o, ['id', 'name', 'label', 'title']) ?? ('L' + (i + 1)));
      o.name = String(pick(o, ['name', 'label', 'title']) ?? o.id);
      const ord = num(o.order);
      o.order = Number.isFinite(ord) ? ord : i;
      const w = num(o.width);
      if (Number.isFinite(w) && w > 0) o.width = w; else delete o.width;
      o._i = i;
      if (laneIds.has(o.id)) { warnings.push(`Duplicate lane id "${o.id}" ignored`); return; }
      laneIds.add(o.id);
      lanes.push(o);
    });

    const nodes = [];
    const nodeIds = new Set();
    nodesIn.forEach((n, i) => {
      const o = Object.assign({}, n);
      o.id = String(pick(o, ['id', 'key', 'name']) ?? ('N' + (i + 1)));
      o.label = String(pick(o, ['label', 'name', 'text', 'title']) ?? '');
      // `kind` is the UML node kind in PrettyAD models, where `type` is the
      // classifier of an object node ("order : Order")
      const kind = o.kind, typ = pick(o, ['type', 'nodeType']);
      if (typeof kind === 'string' && AL.TYPES.includes(kind)) {
        o.type = kind;
        if (typ !== undefined && !AL.TYPES.includes(typ) && !o.objectType) o.objectType = String(typ);
      } else o.type = AL.normType(typ ?? kind);
      delete o.kind; delete o.nodeType;
      if (Array.isArray(o.pins) && UML) o.pins = o.pins.map(UML.cleanPin); else delete o.pins;
      if (o.type !== 'action' && o.label === o.id && /^(start|end|initial|final|fork|join|merge)/i.test(o.id)) o.label = '';
      let lane = pick(o, ['lane', 'swimlane', 'laneId', 'partition']);
      delete o.swimlane; delete o.laneId; delete o.partition;
      if (lane && typeof lane === 'object') lane = lane.id;
      if (lane === undefined && !lanesIn.length) lane = '__main';
      else if (lane === undefined) {
        lane = '__unassigned';
        warnings.push(`Node "${o.id}" has no lane; put into "(unassigned)"`);
      }
      lane = String(lane);
      if (!laneIds.has(lane)) {
        laneIds.add(lane);
        if (lane === '__main') lanes.push({ id: lane, name: '', implicit: true, order: Infinity, _i: lanes.length });
        else lanes.push({ id: lane, name: lane === '__unassigned' ? '(unassigned)' : lane, order: Infinity, _i: lanes.length });
      }
      o.lane = lane;
      for (const k of ['x', 'y', 'width', 'height']) {
        const v = num(o[k]);
        if (Number.isFinite(v)) o[k] = v; else delete o[k];
      }
      if (nodeIds.has(o.id)) { warnings.push(`Duplicate node id "${o.id}" ignored`); return; }
      nodeIds.add(o.id);
      nodes.push(o);
    });

    // interruptible regions / structured nodes: membership only, the box follows the members
    const regions = [];
    for (const [i, r] of (src.regions || []).entries()) {
      if (!r || typeof r !== 'object') continue;
      const id = String(r.id || ('R' + (i + 1)));
      if (nodeIds.has(id) || regions.some(x => x.id === id)) { warnings.push(`Duplicate region id "${id}" ignored`); continue; }
      const o = Object.assign({}, r, { id });
      o.kind = REGION_KINDS.includes(r.kind) ? r.kind : (r.type === 'structured' ? 'structured' : 'interruptible');
      o.members = (r.members || []).concat(r.children || []).map(String);
      delete o.children; delete o.type;
      for (const k of ['x', 'y', 'w', 'h', 'width', 'height']) delete o[k];
      if (Array.isArray(o.pins) && UML) o.pins = o.pins.map(UML.cleanPin); else delete o.pins;
      regions.push(o);
    }
    const regionIds = new Set(regions.map(r => r.id));
    for (const r of regions) r.members = r.members.filter(m => nodeIds.has(m) || (regionIds.has(m) && m !== r.id));
    const endpoint = id => nodeIds.has(id) || regionIds.has(id);

    const edges = [];
    const edgeIds = new Set();
    edgesIn.forEach((e, i) => {
      const o = Object.assign({}, e);
      o.from = pick(o, ['from', 'source', 'src', 'start']);
      o.to = pick(o, ['to', 'target', 'dst', 'end']);
      delete o.source; delete o.target; delete o.src; delete o.dst;
      if (o.from && typeof o.from === 'object') o.from = o.from.id;
      if (o.to && typeof o.to === 'object') o.to = o.to.id;
      o.from = String(o.from); o.to = String(o.to);
      if (!endpoint(o.from) || !endpoint(o.to)) {
        warnings.push(`Edge ${o.id || i + 1} (${o.from} → ${o.to}) refers to an unknown node and was dropped`);
        return;
      }
      let id = String(pick(o, ['id']) ?? ('E' + (i + 1)));
      while (edgeIds.has(id)) id += '_';
      edgeIds.add(id);
      o.id = id;
      // label = guard (drawn at the source end); name = exception type / interrupt name
      const guard = pick(o, ['guard', 'label']);
      const name = o.guard !== undefined && o.label !== undefined && o.label !== o.guard ? o.label : o.name;
      if (guard !== undefined && guard !== '') o.label = String(guard); else delete o.label;
      if (name !== undefined && name !== '' && String(name) !== o.label) o.name = String(name); else delete o.name;
      delete o.guard;
      // kind is canonical; flowType / edgeType / type spellings such as "objectFlow"
      // (Group I&P files) or "ControlFlow" are accepted on import.
      const kind = edgeKind(o.kind) || edgeKind(o.flowType) || edgeKind(o.edgeType) || edgeKind(o.type) || 'control';
      o.kind = kind;
      delete o.type; delete o.flowType; delete o.edgeType;
      const wps = pick(o, ['waypoints', 'points', 'bendpoints']);
      delete o.points; delete o.bendpoints;
      o.waypoints = Array.isArray(wps) ? wps.map(p => Array.isArray(p) ? { x: +p[0], y: +p[1] } : { x: +p.x, y: +p.y })
        .filter(p => Number.isFinite(p.x) && Number.isFinite(p.y)) : [];
      if (Array.isArray(wps) && pick(e, ['points']) && o.waypoints.length >= 2 && !e.waypoints) {
        // a full polyline (endpoints included) was given
        o.waypoints = o.waypoints.slice(1, -1);
      }
      o.manual = !!o.manual;
      edges.push(o);
    });

    const notes = [];
    for (const [i, q] of (src.notes || src.comments || []).entries()) {
      if (!q) continue;
      const o = typeof q === 'string' ? { text: q } : Object.assign({}, q);
      o.id = String(o.id || ('Q' + (i + 1)));
      while (nodeIds.has(o.id) || regionIds.has(o.id) || notes.some(x => x.id === o.id)) o.id += '_';
      o.text = String(pick(o, ['text', 'body', 'label']) ?? '');
      delete o.body; delete o.label;
      if (o.attachTo != null) o.attachTo = String(o.attachTo);
      if (o.attachTo && !endpoint(o.attachTo)) delete o.attachTo;
      for (const k of ['x', 'y', 'width', 'height']) {
        const v = num(o[k]);
        if (Number.isFinite(v)) o[k] = v; else delete o[k];
      }
      notes.push(o);
    }

    lanes.sort((a, b) => (a.order - b.order) || (a._i - b._i));
    lanes.forEach((l, i) => { l.order = i; delete l._i; });
    const doc = { lanes, nodes, regions, edges, notes, meta: Object.assign({}, src.meta || {}) };
    // Group I&P subactivity hierarchies: membership by node id, validated by ActivityHierarchy.
    if (src.hierarchies != null) {
      if (!Array.isArray(src.hierarchies)) throw new Error('Invalid hierarchy records.');
      doc.hierarchies = clone(src.hierarchies);
    }
    if (input.name && !doc.meta.name) doc.meta.name = input.name;
    if (input.title && !doc.meta.title) doc.meta.title = input.title;
    return { doc, warnings };
  }

  function hasLayout(doc) {
    return doc.nodes.length > 0 && doc.nodes.every(n => Number.isFinite(n.x) && Number.isFinite(n.y));
  }

  // ============================================================ geometry --
  function sortedLanes(doc) { return doc.lanes.slice().sort((a, b) => a.order - b.order); }

  function ensureCollections(doc) {
    if (!Array.isArray(doc.regions)) doc.regions = [];
    if (!Array.isArray(doc.notes)) doc.notes = [];
    if (!doc.meta) doc.meta = {};
    return doc;
  }
  /** A diagram without swimlanes has one implicit lane that is not drawn. */
  function isImplicit(doc) { return doc.lanes.length === 1 && !!doc.lanes[0].implicit; }

  /** Recomputes lane x from order + width (lanes are contiguous, starting at x = 0). */
  function syncLanes(doc) {
    ensureCollections(doc);
    const lanes = sortedLanes(doc);
    let x = 0;
    lanes.forEach((l, i) => {
      l.order = i;
      if (!(l.width > 0)) l.width = AL.DEFAULTS.minLaneWidth;
      if (l.implicit && lanes.length === 1) l.width = Math.max(AL.DEFAULTS.minLaneWidth * 2, Math.ceil(contentRight(doc) + 60));
      l.x = x; x += l.width;
    });
    doc.lanes = lanes;
    const h = contentHeight(doc);
    lanes.forEach(l => { l.height = h; });
    return doc;
  }
  function contentHeight(doc) {
    let maxY = HEADER_H + 200;
    for (const n of doc.nodes) maxY = Math.max(maxY, n.y + n.height + AL.DEFAULTS.bottomMargin);
    for (const e of doc.edges) for (const p of e.waypoints || []) maxY = Math.max(maxY, p.y + AL.DEFAULTS.bottomMargin);
    for (const q of doc.notes || []) if (Number.isFinite(q.y)) maxY = Math.max(maxY, q.y + q.height + AL.DEFAULTS.bottomMargin);
    for (const r of doc.regions || []) { const b = UML.regionBox(doc, r); if (b) maxY = Math.max(maxY, b.y + b.height + AL.DEFAULTS.bottomMargin); }
    return Math.ceil(maxY);
  }
  function contentRight(doc) {
    let maxX = 0;
    for (const n of doc.nodes) if (Number.isFinite(n.x)) maxX = Math.max(maxX, UML.extentBox(n).x + UML.extentBox(n).width);
    for (const e of doc.edges) for (const p of e.waypoints || []) maxX = Math.max(maxX, p.x);
    for (const q of doc.notes || []) if (Number.isFinite(q.x)) maxX = Math.max(maxX, q.x + q.width);
    return maxX;
  }
  /** Node, or region used as an edge endpoint (structured node). */
  function shapeById(doc, id) { return UML.shapeById(doc, id); }
  function regionById(doc, id) { return (doc.regions || []).find(r => r.id === id); }
  function noteById(doc, id) { return (doc.notes || []).find(q => q.id === id); }
  /** Regions that contain the node, directly or through nested regions. */
  function regionsOf(doc, nodeId) {
    const out = [];
    let frontier = [nodeId];
    while (frontier.length) {
      const next = [];
      for (const r of doc.regions || []) if (!out.includes(r.id) && r.members.some(m => frontier.includes(m))) { out.push(r.id); next.push(r.id); }
      frontier = next;
    }
    return out;
  }
  /** Ports of an edge, with pins resolved freshly from the owner's pin list. */
  function edgePorts(doc, edge, s, t) {
    const sp = edge.sourcePin ? UML.pinPort(s, edge.sourcePin) : null;
    const tp = edge.targetPin ? UML.pinPort(t, edge.targetPin) : null;
    return [sp || edge.sourcePort, tp || edge.targetPort];
  }
  function laneById(doc, id) { return doc.lanes.find(l => l.id === id); }
  function nodeById(doc, id) { return doc.nodes.find(n => n.id === id); }
  function laneAtX(doc, x) {
    const lanes = sortedLanes(doc);
    for (const l of lanes) if (x >= l.x && x < l.x + l.width) return l;
    if (!lanes.length) return null;
    return x < lanes[0].x ? lanes[0] : lanes[lanes.length - 1];
  }
  function edgePoints(doc, edge) {
    const s = shapeById(doc, edge.from), t = shapeById(doc, edge.to);
    if (!s || !t) return [];
    const [sp, tp] = edgePorts(doc, edge, s, t);
    return AL.edgePolyline(Object.assign({}, edge, { sourcePort: sp, targetPort: tp }), s, t);
  }
  /** PrettyAD Diagram Model of the document (what the canvas and the export draw). */
  // A folded frame is a view of its members. Never mutate the saved edges.
  function foldRegions(doc) {
    const folded = (doc.regions || []).filter(r => r.collapsed);
    if (!folded.length) return doc;
    const hidden = new Map();
    const boxes = new Map();
    for (const region of folded) {
      const box = UML.regionBox(doc, region);
      if (!box) continue;
      boxes.set(region.id, box);
      const members = new Set(region.members);
      for (const id of members) {
        hidden.set(id, region.id);
        for (const child of regionById(doc,id)?.members || []) members.add(child);
      }
    }
    const owner = id => {
      const seen = new Set();
      while (hidden.has(id) && !seen.has(id)) { seen.add(id); id = hidden.get(id); }
      return id;
    };
    const shown = { ...doc,
      nodes: doc.nodes.filter(n => !hidden.has(n.id)),
      regions: doc.regions.filter(r => !hidden.has(r.id)).map(r => boxes.has(r.id)
        ? { ...r, foldedBox:boxes.get(r.id), label:'[+] ' + (r.label || r.id) } : r),
      notes: (doc.notes || []).filter(n => !hidden.has(n.attachTo)),
      edges: [],
    };
    for (const edge of doc.edges) {
      if (!hidden.has(edge.from) && !hidden.has(edge.to)) { shown.edges.push(edge); continue; }
      const from = owner(edge.from), to = owner(edge.to);
      if (from === to) continue;
      const copy = { ...edge, from, to, manual:false, waypoints:[] };
      delete copy.sourcePort; delete copy.targetPort;
      routeEdge(shown, copy);
      shown.edges.push(copy);
    }
    return shown;
  }

  function toDrawing(doc, opts) {
    syncLanes(doc);
    const shown = foldRegions(doc);
    return UML.toPadModel(shown, e => edgePoints(shown, e), opts);
  }

  // ===================================================== load / save ------
  /**
   * Turns any input into an editable document.
   *  - Saved layout (all nodes have x/y)  -> restored exactly, NO re-layout
   *  - Partially positioned               -> only the missing nodes are placed
   *  - Pure logical data                  -> smart initial layout
   */
  function prepare(input, layoutOptions, restoreEmpty = false) {
    const { doc, warnings } = normalize(input);
    let mode;
    if (hasLayout(doc) || (restoreEmpty && doc.nodes.length === 0)) {
      mode = 'restored';
      doc.nodes.forEach(n => {
        if (!(n.width > 0 && n.height > 0)) Object.assign(n, AL.nodeSize(n, true));
      });
      syncLanes(doc);
      doc.edges.forEach(e => {
        if (!e.sourcePort || !e.targetPort) routeEdge(doc, e);
      });
      placeNotes(doc, false);
      syncLanes(doc);
    } else if (doc.nodes.some(n => Number.isFinite(n.x) && Number.isFinite(n.y))) {
      mode = 'partial';
      syncLanes(doc);
      placeMissing(doc);
      placeNotes(doc, false);
    } else {
      mode = 'auto';
      smartLayout(doc, layoutOptions);
    }
    const parameters = doc.nodes.filter(n => n.parameter && n.type === 'object');
    if (parameters.length) {
      const body = doc.nodes.filter(n => !n.parameter);
      const left = Math.min(0, ...body.map(n => n.x - 24));
      const right = Math.max(120, ...body.map(n => n.x + n.width + 24));
      for (const n of parameters) {
        const x = (n.parameterDirection === 'out' ? right : left) - n.width/2;
        if (n.x !== x) { n.x = x; updateEdgesForNode(doc, n.id); }
      }
    }
    if (mode === 'restored') doc.meta.layoutState = doc.meta.layoutState || 'restored';
    if (doc.meta.importWarnings) { warnings.push(...doc.meta.importWarnings); delete doc.meta.importWarnings; }
    return { doc, mode, warnings };
  }

  /**
   * Smart initial placement (swimlane-aware Sugiyama) for any document.
   * Edges that start or end at a structured node are laid out through one of
   * its member nodes, then routed to the region's outline; pin edges are
   * routed to their pins; notes are put next to what they annotate.
   */
  function smartLayout(doc, layoutOptions) {
    ensureCollections(doc);
    const nodeIds = new Set(doc.nodes.map(n => n.id));
    const member = (id, last, seen) => {
      if (nodeIds.has(id)) return id;
      const r = regionById(doc, id);
      if (!r || (seen = seen || new Set()).has(id)) return null;
      seen.add(id);
      const list = last ? r.members.slice().reverse() : r.members;
      for (const m of list) { const v = member(m, last, seen); if (v) return v; }
      return null;
    };
    const special = new Set();
    const edges = [];
    for (const e of doc.edges) {
      if (nodeIds.has(e.from) && nodeIds.has(e.to) && !e.sourcePin && !e.targetPin) { edges.push(e); continue; }
      special.add(e.id);
      const from = member(e.from, true), to = member(e.to, false);
      if (from && to) edges.push(Object.assign({}, e, { from, to }));
    }
    const opts = Object.assign({}, layoutOptions, { nodeMargin: n => UML.layoutMargin(n, regionsOf(doc, n.id).length) });
    const laid = AL.layout({ lanes: sortedLanes(doc), nodes: doc.nodes, edges }, opts);
    const laidEdges = new Map(laid.edges.map(e => [e.id, e]));
    doc.lanes = laid.lanes;
    doc.nodes = laid.nodes;
    doc.edges = doc.edges.map(e => special.has(e.id) ? Object.assign({}, e) : (laidEdges.get(e.id) || e));
    syncLanes(doc);
    for (const id of clearRegions(doc)) for (const e of doc.edges) if (e.from === id || e.to === id) special.add(e.id);
    for (const e of doc.edges) if (special.has(e.id)) resetEdge(doc, e);
    placeNotes(doc, true);
    doc.meta = Object.assign({}, doc.meta, { lastAutoLayout: laid.layout, layoutState: 'auto' });
    syncLanes(doc);
    return laid.layout;
  }

  /**
   * The layered layout does not know regions, so a node that is not a member
   * can end up inside a region's rectangle (e.g. an interrupt handler placed
   * between the members). Such a node, and every non-member below it, moves
   * down under the region. Returns the ids of the moved nodes.
   */
  function clearRegions(doc) {
    const moved = new Set();
    const inter = (p, q) => p.x < q.x + q.width && q.x < p.x + p.width && p.y < q.y + q.height && q.y < p.y + p.height;
    for (let pass = 0; pass < 8; pass++) {
      let changed = false;
      for (const r of doc.regions || []) {
        const box = UML.regionBox(doc, r);
        if (!box) continue;
        const inside = new Set(doc.nodes.filter(n => regionsOf(doc, n.id).includes(r.id)).map(n => n.id));
        const intruders = doc.nodes.filter(n => !inside.has(n.id) && inter(box, UML.extentBox(n)));
        if (!intruders.length) continue;
        const shift = (from, dy, keep) => {
          for (const n of doc.nodes) if (!keep(n) && n.y >= from - 0.5) { n.y += dy; moved.add(n.id); }
          for (const e of doc.edges) for (const p of e.waypoints || []) if (p.y >= from - 0.5) p.y += dy;
        };
        // 1. sideways, when the node's lane has room next to the region
        const GAP = 24;
        const blocked = (n, x) => {
          const ext = UML.extentBox(n), dx = x - n.x;
          const me = { x: ext.x + dx - 10, y: ext.y - 10, width: ext.width + 20, height: ext.height + 20 };
          const lane = laneById(doc, n.lane);
          if (lane && !lane.implicit && (x < lane.x + 4 || x + n.width > lane.x + lane.width - 4)) return true;
          if (isImplicit(doc) && x < 4) return true;
          if (doc.nodes.some(o => o !== n && inter(me, UML.extentBox(o)))) return true;
          return (doc.regions || []).some(q => { const bb = UML.regionBox(doc, q); return bb && !regionsOf(doc, n.id).includes(q.id) && inter(me, bb); });
        };
        const rest = [];
        for (const n of intruders) {
          const ext = UML.extentBox(n);
          const left = box.x - GAP - (ext.x + ext.width - n.x), right = box.x + box.width + GAP + (n.x - ext.x);
          const cx = n.x + n.width / 2, bc = box.x + box.width / 2;
          const order = cx < bc ? [left, right] : [right, left];
          const x = order.find(v => !blocked(n, v));
          if (x === undefined) { rest.push(n); continue; }
          n.x = x; moved.add(n.id);
        }
        // 2. otherwise the node and everything below it move under the region
        if (rest.length) {
          const top = Math.min(...rest.map(n => n.y));
          shift(top, box.y + box.height + AL.DEFAULTS.layerGap / 2 - top, n => inside.has(n.id));
        }
        changed = true;
      }
      if (!changed) break;
    }
    return moved;
  }

  /** Applies the smart layout to an existing document (keeps ids and extra fields). */
  function autoLayout(doc, layoutOptions) { return smartLayout(doc, layoutOptions); }

  /** Puts notes without a position (or all notes, with `all`) next to what they annotate. */
  function placeNotes(doc, all) {
    for (const q of doc.notes || []) {
      if (!(q.width > 0 && q.height > 0)) Object.assign(q, UML.noteSize(q.text));
      if (!all && Number.isFinite(q.x) && Number.isFinite(q.y)) continue;
      const target = q.attachTo ? shapeById(doc, q.attachTo) : null;
      if (target) {
        const box = target.type === 'region' ? target : UML.extentBox(target);
        q.x = box.x + box.width + 36; q.y = Math.max(HEADER_H + 6, box.y - q.height - 8);
      } else {
        q.x = contentRight(doc) + 30; q.y = HEADER_H + 20;
      }
    }
  }

  /**
   * Canonical JSON object that is written to disk / localStorage.
   * Values are stored losslessly so that a reload reproduces the layout exactly.
   */
  function serialize(doc) {
    syncLanes(doc);
    return clone({
      format: FORMAT,
      version: VERSION,
      meta: Object.assign({}, doc.meta, { savedAt: new Date().toISOString() }),
      lanes: sortedLanes(doc),
      nodes: doc.nodes,
      edges: doc.edges.map(e => Object.assign({}, e, { waypoints: e.waypoints || [], manual: !!e.manual })),
      regions: doc.regions || [],
      notes: doc.notes || [],
      ...(doc.hierarchies && doc.hierarchies.length ? { hierarchies: doc.hierarchies } : {}),
    });
  }

  // ======================================================= editing ops ----
  function obstaclesFor(doc) { return doc.nodes; }
  /** Automatic (obstacle-avoiding) route for one edge. */
  function routeEdge(doc, edge) {
    const s = shapeById(doc, edge.from), t = shapeById(doc, edge.to);
    if (!s || !t) return edge;
    const opts = { selfLoop: edge.from === edge.to, sourcePort: edge.sourcePort, targetPort: edge.targetPort };
    const sp = edge.sourcePin ? UML.pinPort(s, edge.sourcePin) : null;
    const tp = edge.targetPin ? UML.pinPort(t, edge.targetPin) : null;
    if (sp || tp) {
      const [a, b] = AL.choosePorts(s, t, edge.sourcePort, edge.targetPort);
      opts.ports = [sp || a, tp || b];
      opts.selfLoop = false;
    }
    // members of a region that is an endpoint are inside it: not obstacles for this edge
    const inside = new Set();
    for (const id of [edge.from, edge.to]) if (regionById(doc, id)) for (const n of doc.nodes) if (regionsOf(doc, n.id).includes(id)) inside.add(n.id);
    const obstacles = inside.size ? obstaclesFor(doc).filter(n => !inside.has(n.id)) : obstaclesFor(doc);
    const r = AL.routeEdge(s, t, obstacles, opts);
    edge.sourcePort = r.sourcePort; edge.targetPort = r.targetPort; edge.waypoints = r.waypoints;
    return edge;
  }

  /**
   * Keeps connected edges consistent after a node moved.
   *  - automatic edges are re-routed around obstacles
   *  - manual edges (user-edited) keep their waypoints; only the waypoint next
   *    to the moved end follows, so the user's path is preserved.
   */
  function updateEdgesForNode(doc, nodeId) {
    const ends = new Set([nodeId].concat(regionsOf(doc, nodeId)));
    for (const e of doc.edges) {
      if (!ends.has(e.from) && !ends.has(e.to)) continue;
      if (!e.manual || !e.waypoints || !e.waypoints.length || e.from === e.to) { routeEdge(doc, e); continue; }
      const s = shapeById(doc, e.from), t = shapeById(doc, e.to);
      if (!s || !t) continue;
      const [sp, tp] = edgePorts(doc, e, s, t);
      const wps = e.waypoints;
      if (ends.has(e.from)) {
        const a = AL.portPoint(s, sp);
        const side = (sp || {}).side || 'bottom';
        if (side === 'left' || side === 'right') wps[0].y = a.y; else wps[0].x = a.x;
      }
      if (ends.has(e.to)) {
        const b = AL.portPoint(t, tp);
        const side = (tp || {}).side || 'top';
        const last = wps[wps.length - 1];
        if (side === 'left' || side === 'right') last.y = b.y; else last.x = b.x;
      }
    }
  }

  /** Moves a node (top-left = x,y). The lane is derived from the node centre. */
  function moveNode(doc, id, x, y, opts) {
    const n = nodeById(doc, id);
    if (!n) return null;
    n.x = Math.round(x); n.y = Math.round(Math.max(HEADER_H + 4, y));
    if (isImplicit(doc)) n.x = Math.max(4, n.x);
    const lane = isImplicit(doc) ? doc.lanes[0] : laneAtX(doc, n.x + n.width / 2);
    if (lane) {
      n.lane = lane.id;
      if (!(opts && opts.free) && !lane.implicit) {
        // keep the node inside its lane
        const lo = lane.x + 4, hi = lane.x + lane.width - 4 - n.width;
        n.x = hi < lo ? lane.x + (lane.width - n.width) / 2 : Math.min(Math.max(n.x, lo), hi);
      }
    }
    updateEdgesForNode(doc, id);
    return n;
  }

  /** Piecewise translation of x when lanes move: every x follows its lane. */
  function makeLaneMap(oldLanes, newLanes) {
    const newById = new Map(newLanes.map(l => [l.id, l]));
    const sorted = oldLanes.slice().sort((a, b) => a.x - b.x);
    return x => {
      let lane = sorted.find(l => x >= l.x && x < l.x + l.width);
      if (!lane) lane = x < sorted[0].x ? sorted[0] : sorted[sorted.length - 1];
      const nl = newById.get(lane.id);
      return nl ? x - lane.x + nl.x : x;
    };
  }
  function applyLaneMap(doc, before) {
    const map = makeLaneMap(before, doc.lanes);
    for (const n of doc.nodes) {
      const cx = n.x + n.width / 2;
      n.x += map(cx) - cx;
    }
    for (const e of doc.edges) for (const p of e.waypoints || []) p.x = map(p.x);
    for (const q of doc.notes || []) {
      if (!Number.isFinite(q.x)) continue;
      const cx = q.x + q.width / 2;
      q.x += map(cx) - cx;
    }
  }

  /** Reorders lanes; nodes and edge waypoints move together with their lane. */
  function reorderLanes(doc, orderedIds) {
    syncLanes(doc);
    const before = doc.lanes.map(l => ({ id: l.id, x: l.x, width: l.width }));
    const pos = new Map(orderedIds.map((id, i) => [id, i]));
    doc.lanes.forEach(l => { l.order = pos.has(l.id) ? pos.get(l.id) : 1e6 + l.order; });
    syncLanes(doc);
    applyLaneMap(doc, before);
    doc.edges.forEach(e => { if (e.from === e.to && !e.manual) routeEdge(doc, e); });
  }
  function moveLane(doc, id, delta) {
    const ids = sortedLanes(doc).map(l => l.id);
    const i = ids.indexOf(id), j = i + delta;
    if (i < 0 || j < 0 || j >= ids.length) return false;
    ids.splice(i, 1); ids.splice(j, 0, id);
    reorderLanes(doc, ids);
    return true;
  }

  function minLaneWidth(doc, id) {
    let w = MIN_LANE_W;
    for (const n of doc.nodes) if (n.lane === id) w = Math.max(w, n.width + 16);
    return w;
  }
  /** Changes the width of a lane; lanes to the right shift, nodes stay inside. */
  function resizeLane(doc, id, width) {
    syncLanes(doc);
    const lane = laneById(doc, id);
    if (!lane) return;
    width = Math.max(minLaneWidth(doc, id), Math.round(width));
    const right = lane.x + lane.width;
    lane.width = width;
    syncLanes(doc);
    // lanes to the right translate; points inside the lane are kept, but clamped
    const delta = lane.x + width - right;
    for (const n of doc.nodes) {
      const cx = n.x + n.width / 2;
      if (cx >= right) n.x += delta;
      else if (n.lane === id && n.x + n.width > lane.x + width - 4) {
        n.x = lane.x + width - 4 - n.width;
        updateEdgesForNode(doc, n.id);
      }
    }
    for (const e of doc.edges) for (const p of e.waypoints || []) {
      if (p.x >= right) p.x += delta;
      else if (p.x > lane.x + width && p.x < right) p.x = lane.x + width - 2;
    }
    for (const q of doc.notes || []) if (q.x + q.width / 2 >= right) q.x += delta;
  }

  let seq = 0;
  function uniqueId(prefix, taken) {
    let id;
    do { id = prefix + (++seq).toString(36) + Math.floor(Math.random() * 1296).toString(36); } while (taken.has(id));
    return id;
  }

  function allIds(doc) {
    return new Set([].concat(doc.nodes.map(n => n.id), doc.edges.map(e => e.id), (doc.regions || []).map(r => r.id),
      (doc.notes || []).map(q => q.id), doc.lanes.map(l => l.id)));
  }
  function addLane(doc, name) {
    syncLanes(doc);
    const id = uniqueId('L', allIds(doc));
    if (isImplicit(doc)) {
      // the first explicit lane: the implicit lane becomes a visible lane
      const l = doc.lanes[0];
      l.implicit = false; l.name = name || 'Lane 1';
      return l;
    }
    doc.lanes.push({ id, name: name || 'New lane', order: doc.lanes.length, width: AL.DEFAULTS.minLaneWidth });
    syncLanes(doc);
    return laneById(doc, id);
  }
  /** Removes nodes and everything that depends on them (edges, empty regions, note anchors). */
  function removeNodes(doc, ids) {
    const removed = new Set(ids);
    doc.nodes = doc.nodes.filter(n => !removed.has(n.id));
    let changed = true;
    while (changed) {
      changed = false;
      for (const r of doc.regions || []) r.members = r.members.filter(m => !removed.has(m));
      for (const r of doc.regions || []) if (!r.members.length && !removed.has(r.id)) { removed.add(r.id); changed = true; }
      doc.regions = (doc.regions || []).filter(r => !removed.has(r.id));
    }
    doc.edges = doc.edges.filter(e => !removed.has(e.from) && !removed.has(e.to));
    for (const q of doc.notes || []) if (removed.has(q.attachTo)) delete q.attachTo;
  }
  function deleteLane(doc, id) {
    removeNodes(doc, doc.nodes.filter(n => n.lane === id).map(n => n.id));
    syncLanes(doc);
    const before = doc.lanes.map(l => ({ id: l.id, x: l.x, width: l.width }));
    doc.lanes = doc.lanes.filter(l => l.id !== id);
    syncLanes(doc);
    applyLaneMap(doc, before);
  }

  function addNode(doc, props) {
    const id = props.id || uniqueId('N', allIds(doc));
    const node = Object.assign({ id, label: 'New activity', type: 'action' }, props, { id });
    node.type = AL.normType(node.type);
    Object.assign(node, AL.nodeSize(node, true));
    const cx = Number.isFinite(props.cx) ? props.cx : props.x + node.width / 2;
    const cy = Number.isFinite(props.cy) ? props.cy : props.y + node.height / 2;
    delete node.cx; delete node.cy;
    node.x = cx - node.width / 2; node.y = cy - node.height / 2;
    doc.nodes.push(node);
    moveNode(doc, id, node.x, node.y);
    return node;
  }
  function updateNode(doc, id, props) {
    const n = nodeById(doc, id);
    if (!n) return null;
    const before = Object.assign({}, n);
    const cx = n.x + n.width / 2, cy = n.y + n.height / 2;
    Object.assign(n, props);
    if ('type' in props) n.type = AL.normType(n.type);
    if (['label', 'type', 'objectType', 'state', 'keyword', 'orientation'].some(k => k in props)) {
      Object.assign(n, AL.nodeSize(n, true));
      n.x = cx - n.width / 2; n.y = cy - n.height / 2;
    }
    if ('lane' in props) {
      const lane = laneById(doc, props.lane);
      if (lane) n.x = lane.x + (lane.width - n.width) / 2;
    }
    updateEdgesForNode(doc, id);
    shareInteraction(doc, id, before);
    return n;
  }
  /*
   * Task 4 (shared interaction model, src/shared/interaction): nodes that reference the same
   * interaction share its definition. The Stage 2 app installs globalThis.UMLInteraction before
   * loading these scripts; without it (Node tests, standalone use) nothing changes.
   */
  let sharing = false;
  function shareInteraction(doc, id, before) {
    const shared = typeof globalThis !== 'undefined' ? globalThis.UMLInteraction : null;
    if (sharing || !shared || typeof shared.shareActivityNodeEdit !== 'function') return;
    sharing = true;
    try { shared.shareActivityNodeEdit(doc, id, before, (nodeId, props) => updateNode(doc, nodeId, props)); }
    finally { sharing = false; }
  }
  /** updateNode without sharing the edit with nodes of the same interaction. */
  function updateNodeOnly(doc, id, props) {
    const was = sharing;
    sharing = true;
    try { return updateNode(doc, id, props); } finally { sharing = was; }
  }
  function deleteNode(doc, id) { removeNodes(doc, [id]); }
  function addEdge(doc, from, to, props) {
    const id = (props && props.id) || uniqueId('E', allIds(doc));
    const edge = Object.assign({ id, from, to, kind: 'control', waypoints: [], manual: false }, props || {}, { id });
    doc.edges.push(edge);
    routeEdge(doc, edge);
    return edge;
  }
  function deleteEdge(doc, id) { doc.edges = doc.edges.filter(e => e.id !== id); }

  /**
   * Places nodes that have no coordinates (e.g. added by another tool) next to
   * their already placed neighbours without touching the existing layout.
   */
  function placeMissing(doc) {
    syncLanes(doc);
    const missing = doc.nodes.filter(n => !(Number.isFinite(n.x) && Number.isFinite(n.y)));
    for (const n of missing) {
      Object.assign(n, AL.nodeSize(n, true));
      const lane = laneById(doc, n.lane) || sortedLanes(doc)[0];
      const placedPred = doc.edges.map(e => e.to === n.id ? nodeById(doc, e.from) : null)
        .find(p => p && Number.isFinite(p.x) && Number.isFinite(p.y));
      let y = placedPred ? placedPred.y + placedPred.height + 50 : HEADER_H + 30;
      const x = lane.x + (lane.width - n.width) / 2;
      const placed = doc.nodes.filter(o => o !== n && Number.isFinite(o.x) && Number.isFinite(o.y));
      const hit = yy => placed.some(o => x < o.x + o.width + 10 && o.x < x + n.width + 10 && yy < o.y + o.height + 16 && o.y < yy + n.height + 16);
      let guard = 0;
      while (hit(y) && guard++ < 500) y += 20;
      n.x = x; n.y = y;
    }
    doc.edges.forEach(e => { if (!e.sourcePort || !e.targetPort || missing.some(n => n.id === e.from || n.id === e.to)) routeEdge(doc, e); });
    syncLanes(doc);
    return missing.length;
  }

  // ======================================================== edge editing --
  /**
   * Prepares an edge for dragging segment `index` of its polyline.
   * If the segment touches a port, a short stub is inserted so the port stays
   * attached while the segment moves. Returns {pts, a, b, axis}.
   */
  function beginSegmentDrag(doc, edge, index) {
    const pts = edgePoints(doc, edge).map(p => ({ x: p.x, y: p.y }));
    if (index < 0 || index >= pts.length - 1) return null;
    const horizontal = Math.abs(pts[index].y - pts[index + 1].y) < 0.5;
    const axis = horizontal ? 'y' : 'x';
    const STUB = 16;
    const NRM = { top: [0, -1], bottom: [0, 1], left: [-1, 0], right: [1, 0] };
    let a = index, b = index + 1;
    if (b === pts.length - 1) {
      // segment ends at the target port: insert [moving, stub] before the port
      const T = pts[pts.length - 1], nrm = NRM[(edge.targetPort || {}).side || 'top'];
      const st = { x: T.x + nrm[0] * STUB, y: T.y + nrm[1] * STUB };
      const m = horizontal ? { x: st.x, y: pts[a].y } : { x: pts[a].x, y: st.y };
      pts.splice(pts.length - 1, 0, m, st);
      b = a + 1;
    }
    if (a === 0) {
      // segment starts at the source port: insert [stub, moving] after the port
      const S = pts[0], nrm = NRM[(edge.sourcePort || {}).side || 'bottom'];
      const st = { x: S.x + nrm[0] * STUB, y: S.y + nrm[1] * STUB };
      const m = horizontal ? { x: st.x, y: pts[1].y } : { x: pts[1].x, y: st.y };
      pts.splice(1, 0, st, m);
      a = 2; b += 2;
    }
    return { pts, a, b, axis, origin: pts[a][axis] };
  }
  function dragSegment(edge, drag, value) {
    drag.pts[drag.a][drag.axis] = value;
    drag.pts[drag.b][drag.axis] = value;
    edge.waypoints = drag.pts.slice(1, -1).map(p => ({ x: p.x, y: p.y }));
    edge.manual = true;
  }
  function endSegmentDrag(edge, drag) {
    const pts = AL.simplifyPoints(drag.pts);
    edge.waypoints = pts.slice(1, -1);
    edge.manual = true;
  }
  function resetEdge(doc, edge) {
    edge.manual = false;
    edge.waypoints = [];
    delete edge.sourcePort; delete edge.targetPort;
    routeEdge(doc, edge);
  }

  // ========================================================= pins --------
  /** Replaces the pins of a node; edges that used a removed pin fall back to the outline. */
  function setPins(doc, nodeId, pins) {
    const n = nodeById(doc, nodeId);
    if (!n) return;
    const taken = new Set();
    n.pins = (pins || []).map((p, i) => {
      const pin = UML.cleanPin(Object.assign({}, p, { id: p.id || `${nodeId}.${p.dir === 'out' ? 'out' : 'in'}.${p.name || i + 1}` }), i);
      while (taken.has(pin.id)) pin.id += '_';
      taken.add(pin.id);
      return pin;
    });
    if (!n.pins.length) delete n.pins;
    const ids = new Set((n.pins || []).map(p => p.id));
    for (const e of doc.edges) {
      if (e.from === nodeId && e.sourcePin && !ids.has(e.sourcePin)) delete e.sourcePin;
      if (e.to === nodeId && e.targetPin && !ids.has(e.targetPin)) delete e.targetPin;
    }
    updateEdgesForNode(doc, nodeId);
  }

  // ===================================================== regions --------
  function addRegion(doc, props) {
    ensureCollections(doc);
    const r = Object.assign({ kind: 'interruptible', members: [] }, props || {});
    r.id = r.id || uniqueId('R', allIds(doc));
    r.kind = REGION_KINDS.includes(r.kind) ? r.kind : 'interruptible';
    if (r.kind === 'structured' && r.label == null) r.label = '«structured»';
    doc.regions.push(r);
    for (const m of r.members) updateEdgesForNode(doc, m);
    return r;
  }
  function updateRegion(doc, id, props) {
    const r = regionById(doc, id);
    if (!r) return null;
    Object.assign(r, props);
    if (!REGION_KINDS.includes(r.kind)) r.kind = 'interruptible';
    if (!r.label) delete r.label;
    for (const e of doc.edges) if (e.from === id || e.to === id) routeEdge(doc, e);
    return r;
  }
  /** Puts a node into a region (or takes it out with regionId = null). */
  function setNodeRegion(doc, nodeId, regionId) {
    for (const r of doc.regions || []) r.members = r.members.filter(m => m !== nodeId);
    const r = regionId && regionById(doc, regionId);
    if (r) r.members.push(nodeId);
    const empty = (doc.regions || []).filter(x => !x.members.length).map(x => x.id);
    if (empty.length) removeNodes(doc, empty);
    updateEdgesForNode(doc, nodeId);
    for (const e of doc.edges) if (regionById(doc, e.from) || regionById(doc, e.to)) routeEdge(doc, e);
  }
  function deleteRegion(doc, id) {
    // the members stay; edges that used the region as a structured node are removed
    doc.edges = doc.edges.filter(e => e.from !== id && e.to !== id);
    doc.regions = (doc.regions || []).filter(r => r.id !== id);
    for (const r of doc.regions) r.members = r.members.filter(m => m !== id);
    for (const q of doc.notes || []) if (q.attachTo === id) delete q.attachTo;
  }

  // ======================================================= notes ---------
  function addNote(doc, props) {
    ensureCollections(doc);
    const q = Object.assign({ text: 'Note' }, props || {});
    q.id = q.id || uniqueId('Q', allIds(doc));
    Object.assign(q, UML.noteSize(q.text));
    if (!Number.isFinite(q.x) || !Number.isFinite(q.y)) { delete q.x; delete q.y; doc.notes.push(q); placeNotes(doc, false); }
    else doc.notes.push(q);
    return q;
  }
  function moveNote(doc, id, x, y) {
    const q = noteById(doc, id);
    if (!q) return null;
    q.x = Math.round(isImplicit(doc) ? Math.max(4, x) : x); q.y = Math.round(Math.max(HEADER_H + 4, y));
    return q;
  }
  function updateNote(doc, id, props) {
    const q = noteById(doc, id);
    if (!q) return null;
    Object.assign(q, props);
    if (!q.attachTo) delete q.attachTo;
    if ('text' in props) Object.assign(q, UML.noteSize(q.text));
    return q;
  }
  function deleteNote(doc, id) { doc.notes = (doc.notes || []).filter(q => q.id !== id); }

  return {
    FORMAT, VERSION, EDGE_KINDS, REGION_KINDS, normalize, isImplicit, shapeById, regionById, noteById, regionsOf, foldRegions, toDrawing,
    smartLayout, placeNotes, setPins, addRegion, updateRegion, setNodeRegion, deleteRegion, removeNodes,
    addNote, moveNote, updateNote, deleteNote, contentRight, hasLayout, prepare, autoLayout, serialize, syncLanes, sortedLanes,
    contentHeight, laneById, nodeById, laneAtX, edgePoints, routeEdge, updateEdgesForNode,
    moveNode, reorderLanes, moveLane, resizeLane, minLaneWidth, addLane, deleteLane,
    addNode, updateNode, updateNodeOnly, deleteNode, addEdge, deleteEdge, placeMissing,
    beginSegmentDrag, dragSegment, endSegmentDrag, resetEdge, clone,
  };
}));
