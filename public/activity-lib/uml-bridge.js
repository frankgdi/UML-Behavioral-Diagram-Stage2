/*
 * uml-bridge.js — joins the two original programs.
 *
 *   ActivityLayout / ActivityModel  (dynamic editor: smart layout, editing, persistence)
 *   PrettyAD                        (static renderer: UML symbols, process algebra, structured layout)
 *
 * The editor keeps ONE document format (see README, "Document format"). This
 * module converts between that document and the PrettyAD Diagram Model:
 *
 *   sizes      document node  -> size of its UML symbol (installed into the layout engine)
 *   drawing    document       -> PrettyAD Diagram Model -> SVG (canvas and export)
 *   import     PrettyAD model (from process algebra or from another group) -> document
 *
 * Works in the browser (window.ActivityUML) and in Node.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./layout-engine.js'), require('./pad/node-entry.js'));
  else root.ActivityUML = factory(root.ActivityLayout, root.PrettyAD);
}(typeof self !== 'undefined' ? self : this, function (AL, AD) {
  'use strict';
  if (!AD || !AD.symbols) throw new Error('uml-bridge.js needs the PrettyAD library (public/js/pad/*.js)');

  const S = AD.symbols;
  const HEADER = AL.DEFAULTS.laneHeaderHeight;
  const PIN = AD.STYLE.pinSize;
  const BAR_LENGTH = 100;     // default length of a fork / join bar in the editor
  const REGION_PAD = 18;      // same padding as PrettyAD's structured layout
  const REGION_LABEL = 14;    // extra room for a «structured» keyword

  const clone = o => JSON.parse(JSON.stringify(o));
  const isNum = v => typeof v === 'number' && Number.isFinite(v);
  const UML_FIELDS = ['loop','branchKind','weakSequence','combinedFork','interactionId','usageRecordId','conditionId','triggers','wrapper','operationRefId','signalRefId','targetProcessId','usageId','occurrence','objectId','memberships','dimensions','excluded','ref','operation','behavior','bindings','signal','payload','target','event','time','actionKind','feature','association','ends','parameter','parameterDirection','streaming','rate','units','rateKind','selection','decisionInput','state', 'keyword', 'joinSpec', 'orientation'];

  // ================================================================ sizes --
  /** PrettyAD node (centre coordinates) for a document node (top-left coordinates). */
  function padNode(n) {
    const m = {
      id: n.id, kind: AL.normType(n.type), label: n.label == null ? '' : String(n.label),
      x: n.x + n.width / 2, y: n.y + n.height / 2, w: n.width, h: n.height,
    };
    if (n.objectType) m.type = n.objectType;
    for (const k of UML_FIELDS) if (n[k] != null && n[k] !== '') m[k] = n[k];
    if (n.lane != null) m.lane = n.lane;
    if (Array.isArray(n.pins) && n.pins.length) m.pins = n.pins.map(cleanPin);
    const annotations = [m.keyword, n.actionKind && '«' + n.actionKind + '»', n.feature, n.association, n.parameter, n.streaming && '«stream»', n.rateKind && '«' + n.rateKind + '»', n.rate, n.units, n.selection && '«selection» ' + n.selection].filter(Boolean);
    if (annotations.length) m.keyword = annotations.join(' ');
    return m;
  }
  function cleanPin(p, i) {
    const pin = { id: String(p.id || ('pin' + (i + 1))), name: p.name == null ? '' : String(p.name), dir: p.dir === 'out' ? 'out' : 'in' };
    if (p.type) pin.type = String(p.type);
    if (['left', 'right', 'top', 'bottom'].includes(p.side)) pin.side = p.side;
    if (isNum(p.offset)) pin.offset = p.offset;
    if (p.role) pin.role = p.role;
    for (const k of ['streaming','rate','units','rateKind','collection','element']) if (p[k] != null) pin[k] = p[k];
    return pin;
  }

  /** Size of the UML symbol of a document node (installed into the layout engine). */
  function symbolSize(n) {
    const kind = AL.normType(n.type);
    if (kind === 'fork' || kind === 'join') {
      const t = AD.STYLE.barThickness;
      return n.orientation === 'vertical' ? { width: t, height: BAR_LENGTH } : { width: BAR_LENGTH, height: t };
    }
    const m = padNode(Object.assign({}, n, { x: 0, y: 0, width: 0, height: 0 }));
    delete m.w; delete m.h;
    S.measureNode(m);
    return { width: Math.ceil(m.w), height: Math.ceil(m.h) };
  }
  AL.setNodeSizer(symbolSize);

  /*
   * A labelled decision (e.g. "In stock?" from other teams' data): PrettyAD
   * puts the label right of the diamond, where the guard of an edge leaving to
   * the right is also drawn. In the editor such edges are common, so the label
   * goes above-left of the diamond instead. Registered through the library's
   * own extension point (symbols.register); the library files stay unchanged.
   */
  const diamond = S.get('decision');
  const labelOpts = { size: AD.STYLE.labelSize, anchor: 'end', halo: true };
  const decisionLike = Object.assign({}, diamond, {
    extent: n => n.label ? { l: 6 + AD.text.textWidth(n.label, AD.STYLE.labelSize), r: 0, t: 18, b: 0 } : { l: 0, r: 0, t: 0, b: 0 },
    draw: n => {
      const label = n.label;
      const shape = diamond.draw(Object.assign({}, n, { label: '' }));
      return label ? shape + AD.svg.text(n.x - n.w / 2 + 2, n.y - n.h / 2 - 8, label, labelOpts) : shape;
    },
  });
  S.register('decision', decisionLike);
  S.register('merge', decisionLike);

  /** Box (top-left) that also covers pins and side labels of a node. */
  function extentBox(n) {
    const m = padNode(n);
    m.lines = S.get(m.kind).measure(Object.assign({}, m)).lines;
    const e = S.nodeExtent(m);
    const cx = n.x + n.width / 2, cy = n.y + n.height / 2;
    return { x: cx - e.l, y: cy - e.t, width: e.l + e.r, height: e.t + e.b };
  }

  /**
   * Room to keep free around a node during automatic layout: pins and side
   * labels, plus the padding of every region that encloses it.
   */
  function layoutMargin(n, regionDepth) {
    const e = extentBox(Object.assign({}, n, { x: 0, y: 0 }));
    const mx = Math.max(-e.x, e.x + e.width - n.width);
    const my = Math.max(-e.y, e.y + e.height - n.height);
    const d = regionDepth || 0;
    return { x: Math.ceil(mx + d * REGION_PAD), y: Math.ceil(my + d * (REGION_PAD + REGION_LABEL / 2)) };
  }

  // ============================================================== regions --
  /**
   * Interruptible regions and structured nodes are stored by membership only;
   * their rectangle always follows the member nodes, so moving a node keeps
   * the region around it.
   */
  function regionBox(doc, region, seen) {
    if (region.foldedBox) return region.foldedBox;
    seen = seen || new Set();
    if (seen.has(region.id)) return null;
    seen.add(region.id);
    let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity;
    for (const id of region.members || []) {
      const n = doc.nodes.find(x => x.id === id);
      let box = n && Number.isFinite(n.x) ? extentBox(n) : null;
      if (!box) {
        const child = (doc.regions || []).find(x => x.id === id);
        box = child ? regionBox(doc, child, seen) : null;
      }
      if (!box) continue;
      l = Math.min(l, box.x); t = Math.min(t, box.y); r = Math.max(r, box.x + box.width); b = Math.max(b, box.y + box.height);
    }
    if (!Number.isFinite(l)) return null;
    const top = REGION_PAD + (region.label || region.mode ? REGION_LABEL : 0);
    return { x: l - REGION_PAD, y: t - top, width: r - l + 2 * REGION_PAD, height: b - t + top + REGION_PAD };
  }
  /** Edge endpoint: a node, or a region used as a structured node. */
  function shapeById(doc, id) {
    const n = doc.nodes.find(x => x.id === id);
    if (n) return n;
    const r = (doc.regions || []).find(x => x.id === id);
    if (!r) return null;
    const box = regionBox(doc, r);
    return box && Object.assign({ id: r.id, type: 'region', pins: r.pins || [] }, box);
  }

  // ================================================================= pins --
  /** Port {side, ratio, out} of a pin, for the layout engine's portPoint(). */
  function pinPort(owner, pinId) {
    if (!owner || !pinId) return null;
    const pin = (owner.pins || []).find(p => p.id === pinId);
    if (!pin) return null;
    const c = { x: owner.x + owner.width / 2, y: owner.y + owner.height / 2, w: owner.width, h: owner.height };
    const g = S.pinGeometry(c, cleanPin(pin));
    const horiz = g.side === 'left' || g.side === 'right';
    const ratio = horiz ? (g.cy - owner.y) / owner.height : (g.cx - owner.x) / owner.width;
    return { side: g.side, ratio, out: PIN, pin: pinId };
  }

  // ============================================================== drawing --
  /**
   * PrettyAD Diagram Model of a document. `pointsOf(edge)` returns the edge's
   * polyline ([{x,y}]) as computed by the editor's model.
   */
  function toPadModel(doc, pointsOf, opts) {
    opts = opts || {};
    const model = { version: 1, nodes: [], edges: [], regions: [], partitions: [], notes: [] };
    const ids = new Set();
    for (const n of doc.nodes) { model.nodes.push(padNode(n)); ids.add(n.id); }
    for (const r of doc.regions || []) {
      const b = regionBox(doc, r);
      if (!b) continue;
      model.regions.push({
        structuredKind: r.structuredKind, mode: r.mode, regionInterrupt: r.regionInterrupt,
        ...(r.interruptTriggers ? { interruptTriggers: r.interruptTriggers.slice() } : {}),
        id: r.id, kind: r.kind === 'structured' ? 'structured' : 'interruptible', label: r.label || '',
        x: b.x, y: b.y, w: b.width, h: b.height, members: (r.members || []).slice(),
        pins: (r.pins || []).map(cleanPin),
      });
      ids.add(r.id);
    }
    const lanes = doc.lanes || [];
    if (model.nodes.some(n => n.parameter && n.kind === 'object')) {
      const body = model.nodes.filter(n => !n.parameter);
      const left = Math.min(0, ...body.map(n => n.x - n.w/2 - 24));
      const right = Math.max(120, ...body.map(n => n.x + n.w/2 + 24));
      const bottom = Math.max(160, ...model.nodes.map(n => n.y + n.h/2 + 24));
      model.activityFrame = { x:left, y:0, width:right-left, height:bottom };
    }
    const visibleLanes = !(lanes.length === 1 && lanes[0].implicit);
    if (visibleLanes && !opts.noLanes) {
      for (const l of lanes) {
        const target = opts.structureNames?.get(l.allocation) || l.allocation;
        model.partitions.push({ ancestors:l.ancestors, allocation:l.allocation, target, parentId:l.parentId, id: 'lane·' + l.id, label: fitText((l.objectRef && l.name === l.objectRef && opts.structureNames?.get(l.objectRef)) || l.name, l.width - 44), x: l.x, y: 0, w: l.width, h: l.height, headerH: HEADER });
      }
    }
    for (const e of doc.edges) {
      if (!ids.has(e.from) || !ids.has(e.to)) continue;
      const pts = pointsOf(e);
      if (!pts || pts.length < 2) continue;
      const pe = {
        id: e.id, kind: ['object', 'interrupt', 'exception'].includes(e.kind) ? e.kind : 'control',
        source: e.from, target: e.to, points: pts.map(p => [p.x, p.y]),
      };
      if (e.interruptRegionId) pe.interruptRegionId = e.interruptRegionId;
      if (e.interruptTriggerId) pe.interruptTriggerId = e.interruptTriggerId;
      if (e.label) pe.guard = e.label;
      if (e.constraint) pe.constraint = e.constraint;
      if (e.name) pe.label = e.name;
      const props = ['weight','probability','selection','transformation','sourceType','resultType','rate','units'].filter(k => e[k] != null && e[k] !== '').map(k => k + '=' + e[k]);
      if (e.rateKind) props.push('«' + e.rateKind + '»');
      if (e.decisionInputFlow) props.push('«decisionInputFlow»');
      if (props.length) pe.constraint = [pe.constraint, '{' + props.join(', ') + '}'].filter(Boolean).join(' ');
      model.edges.push(pe);
    }
    for (const q of doc.notes || []) {
      const note = { id: q.id, text: q.text || '', x: q.x + q.width / 2, y: q.y + q.height / 2, w: q.width, h: q.height };
      if (q.attachTo && ids.has(q.attachTo)) note.attachTo = q.attachTo;
      model.notes.push(note);
    }
    return model;
  }

  /** Shortens a (bold) header text with an ellipsis so it fits `max` pixels. */
  function fitText(text, max) {
    const w = t => AD.text.textWidth(t, AD.STYLE.fontSize) * 1.08;
    text = String(text == null ? '' : text);
    if (w(text) <= max) return text;
    const chars = Array.from(text);
    while (chars.length > 1 && w(chars.join('') + '…') > max) chars.pop();
    return chars.join('') + '…';
  }

  /** Inner SVG markup (no <svg> wrapper, no background) drawn by the PrettyAD renderer. */
  function drawingMarkup(model) {
    const m = Object.assign({}, model, { width: 1, height: 1 });
    const svg = AD.renderer.renderSVG(m);
    let inner = svg.slice(svg.indexOf('>') + 1, svg.lastIndexOf('</svg>'));
    inner = inner.replace(/<rect x="0" y="0" width="1" height="1" fill="#fff"\/>/, '');
    return inner;
  }

  /** Complete standalone SVG, white background, cropped to the drawing. */
  function exportSVG(model, title) {
    const done = AD.renderer.complete(model);
    const b = AD.geometry.bounds(done);
    const pad = 16;
    const x0 = Math.floor(b.l - pad), y0 = Math.floor(b.t - pad);
    const W = Math.ceil(b.r - b.l + 2 * pad), H = Math.ceil(b.b - b.t + 2 * pad);
    const esc = AD.text.escapeXml;
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="${x0} ${y0} ${W} ${H}" ` +
      `font-family="${esc(AD.STYLE.fontFamily)}" role="img" aria-label="${esc(title || 'UML activity diagram')}">` +
      (title ? `<title>${esc(title)}</title>` : '') +
      `<rect x="${x0}" y="${y0}" width="${W}" height="${H}" fill="#fff"/>${drawingMarkup(model)}</svg>`;
  }

  // =============================================================== import --
  /** True when the JSON looks like a PrettyAD Diagram Model (nodes have `kind`, edges `source`/`target`). */
  function isPadModel(json) {
    if (!json || !Array.isArray(json.nodes) || !Array.isArray(json.edges)) return false;
    if (json.format === 'activity-diagram-layout') return false;
    const n = json.nodes[0], e = json.edges[0];
    return !!n && typeof n.kind === 'string' && S.kinds().includes(n.kind) && (!e || ('source' in e && 'target' in e));
  }

  /** Side and ratio of the point `p` on the outline of `box` (top-left box). */
  function portFromPoint(box, p) {
    const d = [
      ['top', Math.abs(p[1] - box.y)], ['bottom', Math.abs(p[1] - (box.y + box.height))],
      ['left', Math.abs(p[0] - box.x)], ['right', Math.abs(p[0] - (box.x + box.width))],
    ];
    let side = 'bottom', best = Infinity;
    for (const [s, v] of d) {
      const along = s === 'top' || s === 'bottom' ? p[0] >= box.x - 1 && p[0] <= box.x + box.width + 1 : p[1] >= box.y - 1 && p[1] <= box.y + box.height + 1;
      if (along && v < best) { best = v; side = s; }
    }
    const ratio = side === 'top' || side === 'bottom' ? (p[0] - box.x) / box.width : (p[1] - box.y) / box.height;
    return { side, ratio: Math.min(1, Math.max(0, ratio)) };
  }

  /**
   * PrettyAD model (semantic or positioned) -> document input for ActivityModel.
   * Positioned models keep their coordinates and edge routes; semantic models
   * have no coordinates, so the editor's smart layout places them.
   */
  function fromPadModel(model, meta) {
    const positioned = model.nodes.length > 0 && model.nodes.every(n => isNum(n.x) && isNum(n.y));
    const parts = model.partitions || [];
    const byId = new Map(parts.map(p => [p.id, p]));
    const hasChild = new Set(parts.filter(p => p.parent).map(p => p.parent));
    let leaves = parts.filter(p => !hasChild.has(p.id));
    if (positioned && leaves.every(p => isNum(p.x))) leaves = leaves.slice().sort((a, b) => a.x - b.x);
    const leafOf = new Map();
    for (const p of parts) {
      // a node placed in a parent partition goes to that partition's first leaf
      let q = p;
      while (q && hasChild.has(q.id)) q = parts.find(c => c.parent === q.id && (leaves.includes(c) || hasChild.has(c.id)));
      leafOf.set(p.id, q ? q.id : p.id);
    }

    const lanes = leaves.map(p => {
      const ancestors = [];
      for (let q = byId.get(p.parent); q; q = byId.get(q.parent)) ancestors.unshift({ id:q.id, name:q.label });
      return { id:p.id, name:p.label, objectRef:p.objectRef, parentId:p.parent || undefined, ancestors };
    });
    const implicit = !lanes.length;
    if (implicit) lanes.push({ id: 'main', name: '', implicit: true });

    // ---- geometry shift (positioned models only)
    let dx = 0, dy = 0;
    if (positioned) {
      if (!implicit && leaves.every(p => isNum(p.x) && isNum(p.w))) {
        dx = -leaves[0].x;
        const top = Math.max(...leaves.map(p => (p.y || 0) + (p.headerH == null ? 30 : p.headerH)));
        dy = HEADER - top;
        leaves.forEach((p, i) => { lanes[i].width = i + 1 < leaves.length ? leaves[i + 1].x - p.x : p.w; });
      } else {
        const done = AD.renderer.complete(Object.assign({}, model, { partitions: [] }));
        const b = AD.geometry.bounds(done);
        dx = 30 - b.l; dy = HEADER + 24 - b.t;
      }
    }

    const nodes = model.nodes.map(n => {
      const size = { width: n.w, height: n.h };
      const o = { id: n.id, type: n.kind, label: n.label || '' };
      if (n.type) o.objectType = n.type;
      for (const k of UML_FIELDS) if (n[k] != null && n[k] !== '') o[k] = n[k];
      if (Array.isArray(n.pins) && n.pins.length) o.pins = n.pins.map(cleanPin);
      for (const k of ['interaction', 'exception', 'continuation']) if (n[k] != null) o[k] = n[k];
      if (n.lane != null && leafOf.has(n.lane)) o.lane = leafOf.get(n.lane);
      if (positioned) {
        if (!(size.width > 0 && size.height > 0)) Object.assign(size, symbolSize(o));
        o.width = size.width; o.height = size.height;
        o.x = n.x - size.width / 2 + dx; o.y = n.y - size.height / 2 + dy;
      }
      return o;
    });

    // nodes outside every partition (initial / final nodes) join a neighbour's lane
    if (implicit) nodes.forEach(n => { n.lane = 'main'; });
    else {
      const nodeById = new Map(nodes.map(n => [n.id, n]));
      const regionMembers = new Map((model.regions || []).map(r => [r.id, (r.members || []).concat(r.children || [])]));
      const firstNode = id => { if (nodeById.has(id)) return nodeById.get(id); const m = regionMembers.get(id) || []; for (const x of m) { const n = firstNode(x); if (n) return n; } return null; };
      if (positioned) {
        // by position: the lane under the node's centre
        let x = 0;
        const spans = lanes.map(l => { const s = { id: l.id, x0: x, x1: x + l.width }; x += l.width; return s; });
        for (const n of nodes) if (n.lane == null) {
          const cx = n.x + n.width / 2;
          const s = spans.find(q => cx >= q.x0 && cx < q.x1) || (cx < 0 ? spans[0] : spans[spans.length - 1]);
          n.lane = s.id;
        }
      }
      for (let pass = 0; pass < 4; pass++) {
        for (const e of model.edges) {
          const a = firstNode(e.source), b = firstNode(e.target);
          if (!a || !b) continue;
          if (a.lane == null && b.lane != null) a.lane = b.lane;
          if (b.lane == null && a.lane != null) b.lane = a.lane;
        }
      }
      for (const n of nodes) if (n.lane == null) n.lane = lanes[0].id;
    }

    const regions = (model.regions || []).map(r => {
      const o = { id: r.id, kind: r.kind === 'structured' ? 'structured' : 'interruptible', members: (r.members || []).concat(r.children || []) };
      if (r.regionInterrupt) o.regionInterrupt = true;
      if (r.mode) o.mode = r.mode;
      if (r.interruptTriggers) o.interruptTriggers = r.interruptTriggers.slice();
      if (r.label) o.label = r.label;
      if (Array.isArray(r.pins) && r.pins.length) o.pins = r.pins.map(cleanPin);
      return o;
    });

    const doc = { lanes, nodes, regions, edges: [], notes: [], meta: Object.assign({}, meta || {}) };
    const tmp = { nodes, regions };
    for (const e of model.edges) {
      const o = { id: e.id, from: e.source, to: e.target, kind: e.kind || 'control' };
      if (e.interruptRegionId) o.interruptRegionId = e.interruptRegionId;
      if (e.interruptTriggerId) o.interruptTriggerId = e.interruptTriggerId;
      if (e.guard) o.label = e.guard;
      if (e.constraint) o.constraint = e.constraint;
      if (e.label) o.name = e.label;
      if (e.sourcePin) o.sourcePin = e.sourcePin;
      if (e.targetPin) o.targetPin = e.targetPin;
      if (positioned && Array.isArray(e.points) && e.points.length >= 2) {
        const pts = e.points.map(p => [p[0] + dx, p[1] + dy]);
        const s = shapeById(tmp, e.source), t = shapeById(tmp, e.target);
        if (s && t) {
          o.sourcePort = (e.sourcePin && pinPort(s, e.sourcePin)) || portFromPoint(s, pts[0]);
          o.targetPort = (e.targetPin && pinPort(t, e.targetPin)) || portFromPoint(t, pts[pts.length - 1]);
          o.waypoints = pts.slice(1, -1).map(p => ({ x: p[0], y: p[1] }));
          o.manual = true;
        }
      }
      doc.edges.push(o);
    }
    for (const q of model.notes || []) {
      const o = { id: q.id, text: q.text || '' };
      if (q.attachTo) o.attachTo = q.attachTo;
      if (positioned && isNum(q.x) && isNum(q.y)) {
        const m = S.measureNote(q);
        o.width = q.w || m.w; o.height = q.h || m.h;
        o.x = q.x - o.width / 2 + dx; o.y = q.y - o.height / 2 + dy;
      }
      doc.notes.push(o);
    }
    if (Array.isArray(model.warnings) && model.warnings.length) doc.meta.importWarnings = model.warnings.slice();
    return doc;
  }

  /**
   * Process algebra + interaction definitions -> document input.
   * layout: 'structured' keeps PrettyAD's structured layout, 'smart' leaves
   * the coordinates out so the editor's smart initial placement runs.
   */
  // Store only semantic changes, keyed by generated identity. Routes, dimensions
  // of shapes and viewport state are deliberately never projection inputs.
  const fields = {
    nodes: 'type label lane pins objectType state keyword joinSpec ref targetProcessId interaction exception behavior bindings signal payload target event time operation actionKind feature association ends parameter parameterDirection streaming rate rateKind units selection decisionInput memberships dimensions excluded',
    edges: 'from to kind sourcePin targetPin label constraint name weight probability selection transformation sourceType resultType decisionInputFlow rate rateKind units',
    regions: 'structuredKind kind label members pins mode regionInterrupt setup test body testPosition variables clauses results',
    lanes: 'name order allocation parentId ancestors',
    notes: 'text attachTo',
  };
  const allowed = Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, value.split(' ')]));
  function recordChanges(previous, doc) {
    const src = doc.meta.source;
    if (!src?.processAlgebra || doc.meta.sourceStale || doc.hierarchies?.length) return false;
    const edits = clone(src.context?.activityEdits || []);
    for (const [key, keys] of Object.entries(allowed)) {
      const old = new Map((previous[key] || []).map(item => [item.id, item]));
      for (const item of doc[key] || []) {
        const before = old.get(item.id);
        old.delete(item.id);
        const values = {};
        for (const k of keys) {
          if (JSON.stringify(before?.[k]) !== JSON.stringify(item[k])) values[k] = item[k] ?? null;
        }
        if (!Object.keys(values).length) continue;
        const prior = edits.slice().reverse().find(e => e.key === key && e.id === item.id && !e.remove);
        if (prior && before) Object.assign(prior.values, values);
        else edits.push({ key, id: item.id, create: !before, values });
      }
      for (const id of old.keys()) {
        const index = edits.findLastIndex(e => e.key === key && e.id === id && !e.remove);
        if (index >= 0 && edits.splice(index, 1)[0].create) continue;
        edits.push({ key, id, remove: true });
      }
    }
    if (edits.length) src.context = { ...src.context, activityEdits: clone(edits) };
    else if (src.context?.activityEdits) delete src.context.activityEdits;
    return true;
  }

  function applyChanges(doc, context) {
    for (const { key, id, create, remove, values } of context?.activityEdits || []) {
      if (!Object.hasOwn(allowed, key) || typeof id !== 'string') throw Error('Invalid activity record');
      const list = doc[key];
      let item = list.find(x => x.id === id);
      if (create && item) throw Error('Duplicate activity ID: ' + id);
      if (create) { item = { id }; list.push(item); }
      if (!item) throw Error('Unresolved activity ID: ' + id);
      if (remove) { list.splice(list.indexOf(item), 1); continue; }
      for (const [k, value] of Object.entries(values)) {
        if (!allowed[key].includes(k)) throw Error('Unknown activity property: ' + k);
        if (value === null) delete item[k];
        else item[k] = clone(value);
      }
    }
    // Keep the structured layout for property edits. A changed graph or
    // partition order instead needs new coordinates and routes.
    if (context?.activityEdits?.some(e => e.create || e.remove || ['from','to','lane','order','members','type','selection','parameter','actionKind','feature','association','rate','rateKind','streaming','units','objectType','state','keyword','pins'].some(k => Object.hasOwn(e.values, k)))) {
      for (const item of [...doc.nodes, ...doc.notes, ...doc.lanes]) {
        for (const k of ['x','y','width','height']) delete item[k];
      }
      for (const edge of doc.edges) for (const k of ['sourcePort','targetPort','waypoints','manual']) delete edge[k];
    }
    return doc;
  }

  function libraryExample(library, processId) {
    const process = library.processes.find(p => p.id === processId);
    if (!process) throw Error('Unknown process ' + processId);
    const context = clone(process.context || {});
    context.processId = processId;
    context.libraryId = library.libraryId;
    context.uses = [];
    const byId = new Map(library.structure.map(row => [row.id, row]));
    const sites = library.usages.flatMap(use => use.sites.filter(site => site.processId === processId).map(site => ({ use, site })));
    const counts = new Map();
    for (const { use, site } of sites.sort((a,b) => a.site.start - b.site.start)) {
      const interaction = site.token || use.name;
      const definition = library.interactions.find(d => d.id === use.interactionId);
      const condition = library.conditions.find(c => c.id === use.conditionId);
      if (!definition || (use.conditionId && !condition)) throw Error('Unresolved library usage ' + use.id);
      const occurrence = (counts.get(interaction) || 0) + 1;
      counts.set(interaction, occurrence);
      const operation = byId.get(definition.operationRefId);
      const entry = {
        ...definition, id: site.id, interaction, occurrence, interactionId: definition.id,
        usageRecordId: use.id, conditionId: use.conditionId, guard: condition?.guard,
        triggers: condition?.triggers, wrapper: use.wrapper, bindings: site.bindings,
        label: definition.label || definition.name || interaction,
        operation: definition.operation || operation?.name,
      };
      for (const field of ['inputs','outputs']) if (Array.isArray(entry[field])) {
        entry[field] = entry[field].map(p => typeof p === 'object' ? { ...p, type: p.type || byId.get(p.typeId)?.name } : p);
      }
      context.uses.push(entry);
    }
    context.references = Object.fromEntries((process.references || []).map(r => [r.token, r.targetProcessId]));
    return { name: process.name, pa: process.expression, context };
  }

  function bindStructures(doc, context) {
    const resolve = id => doc.nodes.find(n => n.usageId === id)?.id || id;
    for (const spec of context?.structuredNodes || []) {
      const members = spec.members.map(resolve);
      if (!members.length || members.some(id => ![...doc.nodes,...doc.regions].some(n => n.id === id))) throw Error('Unknown structured member');
      if (!spec.id || [...doc.regions,...doc.nodes].some(r => r.id === spec.id)) throw Error('Duplicate structure ID');
      const region = { id:spec.id, kind:'structured', members };
      for (const key of allowed.regions) if (!['kind','members'].includes(key) && spec[key] != null) region[key] = clone(spec[key]);
      doc.regions.push(region);
    }
    for (const id of context?.combinedBars || []) {
      const join = doc.nodes.find(n => n.id === id && n.type === 'join');
      const links = doc.edges.filter(e => e.from === id);
      const fork = doc.nodes.find(n => n.id === links[0]?.to && n.type === 'fork');
      if (!join || !fork || links.length !== 1 || doc.edges.filter(e => e.to === fork.id).length !== 1) throw Error('Expected adjacent join and fork');
      join.combinedFork = fork.id;
      doc.nodes = doc.nodes.filter(n => n !== fork);
      doc.edges = doc.edges.filter(e => e !== links[0]);
      for (const edge of doc.edges) if (edge.from === fork.id) {
        edge.from = id;
        delete edge.sourcePort; delete edge.waypoints;
      }
      for (const region of doc.regions) region.members = [...new Set(region.members.map(m => m === fork.id ? id : m))];
    }
    return doc;
  }

  function fromProcessAlgebra(source, context, layout) {
    const ast = AD.parseProcessAlgebra(source, context, true);
    const sem = AD.buildActivityDiagram(ast, context);
    const model = layout === 'structured' ? AD.layoutDiagram(sem) : sem;
    if (layout !== 'structured') for (const n of model.nodes) { delete n.x; delete n.y; }
    const input = fromPadModel(model, { source: { processAlgebra: source, context: clone(context || {}) } });
    return applyChanges(bindStructures(input, context), context);
  }

  function assignInterrupt(doc, regionId, triggerId, edgeId) {
    const edge = doc.edges.find(e => e.id === edgeId);
    if (!edge) throw Error('Unknown exit: ' + edgeId);
    const record = { regionId, triggerId, edgeId, from: edge.from, to: edge.to };
    const src = doc.meta?.source;
    const records = (src?.context?.interruptExits || []).filter(r => r.triggerId !== triggerId);
    records.push(record);
    // Validate the saved projection before touching the live graph.
    if (src?.processAlgebra) {
      const context = { ...src.context, interruptExits: records };
      AD.buildActivityDiagram(AD.parseProcessAlgebra(src.processAlgebra, context, true), context);
    }
    AD.interrupts.bindExit(doc, record);
    if (src?.processAlgebra) src.context = { ...src.context, interruptExits: records };
  }

  /** Size of a note box. */
  function noteSize(text) {
    const m = S.measureNote({ text: text || '' });
    return { width: Math.ceil(m.w), height: Math.ceil(m.h) };
  }

  return {
    padNode, symbolSize, extentBox, layoutMargin, regionBox, shapeById, pinPort, toPadModel, drawingMarkup, exportSVG,
    libraryExample, recordChanges, assignInterrupt, isPadModel, fromPadModel, fromProcessAlgebra, noteSize, portFromPoint, cleanPin,
    kinds: () => S.kinds(), examples: () => AD.examples || [], PrettyAD: AD, clone,
  };
}));
