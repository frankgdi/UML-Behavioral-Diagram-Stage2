/*
 * renderer.js — Diagram Model -> static SVG (white background, black drawing).
 *
 *   renderActivityDiagram(model, container?, options?) -> SVG markup string
 *
 * The renderer does not parse process algebra and does not decide where
 * nodes go. It draws what the model says. Missing node sizes, edge routes and
 * canvas size are completed from the symbol definitions and geometry module,
 * so a model supplied by another group only needs ids, kinds and positions.
 */
(function (root) {
  'use strict';
  const AD = (root.PrettyAD = root.PrettyAD || {});
  const { attrs, text, fmt, outline, line } = AD.svg;
  const { measureNode, drawNode, measureNote, drawNote, pinGeometry } = AD.symbols;
  const { textWidth } = AD.text;
  const G = AD.geometry;
  const STYLE = AD.STYLE;

  let serial = 0;

  function pathData(points) {
    return points.map((p, i) => `${i ? 'L' : 'M'}${fmt(p[0])} ${fmt(p[1])}`).join('');
  }

  /** Polyline with a lightning (zig-zag) symbol inserted at point `at`. */
  function lightningPath(points, at, segment) {
    // Keep the centre on the crossing, even at a bend or on a diagonal.
    // Only shorten the lead-in and lead-out when the segment is short.
    if (segment !== undefined) {
      const p = points[segment], q = points[segment + 1];
      const dx = q[0] - p[0], dy = q[1] - p[1];
      const length = Math.hypot(dx, dy);
      const ux = dx / length, uy = dy / length;
      const offset = (along, across) => [
        at[0] + ux * along - uy * across, at[1] + uy * along + ux * across,
      ];
      const reach = end => Math.min(10, Math.hypot(end[0] - at[0], end[1] - at[1]));
      const zig = [offset(-reach(p), 0), offset(1, -8), offset(-1, 8), offset(reach(q), 0)];
      return pathData([...points.slice(0, segment + 1), ...zig, ...points.slice(segment + 1)]);
    }
    for (let i = 0; i < points.length - 1; i++) {
      const [p, q] = [points[i], points[i + 1]];
      const vertical = Math.abs(p[0] - q[0]) < 0.5;
      const horizontal = Math.abs(p[1] - q[1]) < 0.5;
      const within = (v, a, b) => v >= Math.min(a, b) - 0.5 && v <= Math.max(a, b) + 0.5;
      if (vertical && Math.abs(at[0] - p[0]) < 0.5 && within(at[1], p[1], q[1])) {
        const s = Math.sign(q[1] - p[1]) || 1;
        const y = Math.min(Math.max(at[1], Math.min(p[1], q[1]) + 14), Math.max(p[1], q[1]) - 14);
        const zig = [[p[0], y - 10 * s], [p[0] + 8, y + 1 * s], [p[0] - 8, y - 1 * s], [p[0], y + 10 * s]];
        return pathData([...points.slice(0, i + 1), ...zig, ...points.slice(i + 1)]);
      }
      if (horizontal && Math.abs(at[1] - p[1]) < 0.5 && within(at[0], p[0], q[0])) {
        const s = Math.sign(q[0] - p[0]) || 1;
        const x = Math.min(Math.max(at[0], Math.min(p[0], q[0]) + 14), Math.max(p[0], q[0]) - 14);
        const zig = [[x - 10 * s, p[1]], [x + 1 * s, p[1] - 8], [x - 1 * s, p[1] + 8], [x + 10 * s, p[1]]];
        return pathData([...points.slice(0, i + 1), ...zig, ...points.slice(i + 1)]);
      }
    }
    return pathData(points);
  }

  /** Guard / constraint / label placements relative to an edge route. */
  function edgeLabels(e) {
    const out = [];
    const pts = e.points;
    const [p0, p1] = pts;
    const horizontal = Math.abs(p0[1] - p1[1]) < 0.5;
    const transformation = e.kind === 'object' && e.transformationBehavior;
    const selection = e.kind === 'object' && e.selectionBehavior;
    const segment = e.kind === 'object' && (e.rateKind || transformation || selection) ? longestSegment(pts) : null;
    if (e.guard) {
      if (horizontal) {
        const dir = Math.sign(p1[0] - p0[0]) || 1;
        out.push({ x: p0[0] + dir * 6, y: p0[1] - 10, text: e.guard, anchor: dir > 0 ? 'start' : 'end' });
      } else {
        const dir = Math.sign(p1[1] - p0[1]) || 1;
        out.push({ x: p0[0] + 7, y: p0[1] + dir * 13, text: e.guard, anchor: 'start' });
      }
    }
    if (e.constraint) {
      if (horizontal) out.push({ x: p0[0] + (Math.sign(p1[0] - p0[0]) || 1) * 6, y: p0[1] + 12, text: e.constraint, anchor: p1[0] >= p0[0] ? 'start' : 'end' });
      else out.push({ x: p0[0] + 7, y: p0[1] + (Math.sign(p1[1] - p0[1]) || 1) * (e.guard ? (e.loopBounds ? 33 : 28) : 13), text: e.constraint, anchor: 'start' });
    }
    if (e.kind === 'object' && e.rateKind) {
      const label = AD.symbols.rateLabel(e);
      const { x, y, vertical } = segment;
      out.push(vertical
        ? { x: x + 8, y: y + (e.label ? 17 : 0), text: label, anchor: 'start', rate: true }
        : { x, y: y - (e.label || e.guard || Math.abs(y-p0[1]) < 1 ? 28 : 10), text: label, anchor: 'middle', rate: true });
    }
    if (e.weight) {
      // Keep the expression separate from the guard, name and constraint.
      const text = '{weight = ' + e.weight + '}';
      if (horizontal) {
        const dir = Math.sign(p1[0] - p0[0]) || 1;
        out.push({ x: p0[0] + dir * 6, y: p0[1] + (e.constraint ? 28 : 12), text,
          anchor: dir > 0 ? 'start' : 'end' });
      } else {
        out.push({ x: p0[0] - 7, y: p0[1] + (Math.sign(p1[1] - p0[1]) || 1) * 13, text, anchor: 'end' });
      }
    }
    if (e.label) {
      if (e.lightning) {
        const seg = segmentAt(pts, e.lightning);
        if (seg === 'vertical') out.push({ x: e.lightning[0] + 12, y: e.lightning[1], text: e.label, anchor: 'start' });
        else out.push({ x: e.lightning[0], y: e.lightning[1] - 16, text: e.label, anchor: 'middle' });
      } else {
        // middle of the longest segment
        let best = 0, at = null, vert = false;
        for (let i = 0; i < pts.length - 1; i++) {
          const len = Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
          if (len > best) { best = len; at = [(pts[i][0] + pts[i + 1][0]) / 2, (pts[i][1] + pts[i + 1][1]) / 2]; vert = Math.abs(pts[i][0] - pts[i + 1][0]) < 0.5; }
        }
        const name = vert ? { x: at[0] + 7, y: at[1], text: e.label, anchor: 'start' }
          : { x: at[0], y: at[1] - 10, text: e.label, anchor: 'middle' };
        if (e.constraint && e.loopBounds) {
          // Keep the name clear of the guard and bounds on short loop entries.
          const width = textWidth(e.label, STYLE.labelSize);
          const left = name.x - (vert ? 0 : width / 2);
          for (const other of out) {
            const w = textWidth(other.text, STYLE.labelSize);
            const x = other.x - (other.anchor === 'end' ? w : 0);
            if (Math.abs(name.y - other.y) >= 16 || left + width + 4 < x || x + w + 4 < left) continue;
            if (vert) { name.x = at[0] - 7; name.anchor = 'end'; }
            else name.y = Math.min(...out.map(item => item.y)) - 17;
            break;
          }
        }
        out.push(name);
      }
    }
    if (selection) {
      const {x,y,vertical}=segment;
      const offset=STYLE.labelSize+5;
      // Reserve the left side for incoming routes when the flow runs vertically.
      const label={x:vertical?x+8:x,y:vertical?y:y+offset,anchor:vertical?'start':'middle',
        text:'«selection» '+selection.reference, selection:true};
      while (out.some(other=>Math.abs(other.y-label.y)<offset)) label.y+=offset;
      out.push(label);
    }
    if (transformation) {
      const { x, y, vertical } = segment;
      const text = `«transformation» ${transformation.reference} (${transformation.sourceType} → ${transformation.resultType})`;
      const label = { x: vertical ? x + 8 : x, y: vertical ? y - 16 : y + 14,
        text, anchor: vertical ? 'start' : 'middle', transformation: true };
      const span = item => {
        const width = textWidth(item.text, STYLE.labelSize);
        const left = item.x - (item.anchor === 'end' ? width : item.anchor === 'middle' ? width / 2 : 0);
        return [left, left + width];
      };
      const [left, right] = span(label);
      const existing = out.map(item => ({ y: item.y, span: span(item) }));
      const step = STYLE.labelSize + 4;
      while (existing.some(item => Math.abs(item.y - label.y) < step && item.span[0] < right && item.span[1] > left)) {
        label.y += vertical ? -step : step;
      }
      out.push(label);
    }
    if (e.probability !== undefined) {
      // Place the probability near the outcome, away from source-side annotations.
      const [x, y] = pts.at(-1), [px, py] = pts.at(-2);
      const text = '{probability = ' + e.probability + '}';
      const left = x < p0[0];
      if (Math.abs(x - px) < 0.5) {
        const labelY = y - (Math.sign(y - py) || 1) * 13;
        const width = textWidth(text, STYLE.labelSize);
        const occupied = side => {
          const l = side ? x - 7 - width : x + 7;
          return out.some(label => {
            if (Math.abs(label.y - labelY) >= STYLE.labelSize + 3) return false;
            const w = textWidth(label.text, STYLE.labelSize);
            const start = label.x - (label.anchor === 'end' ? w : label.anchor === 'middle' ? w / 2 : 0);
            return start < l + width && start + w > l;
          });
        };
        const useLeft = occupied(left) && !occupied(!left) ? !left : left;
        out.push({ x: x + (useLeft ? -7 : 7), y: labelY, text, anchor: useLeft ? 'end' : 'start' });
      } else {
        const dir = Math.sign(x - px) || 1;
        out.push({ x: x - dir * 6, y: y - (e.guard || e.label ? 26 : 10),
          text, anchor: dir > 0 ? 'end' : 'start' });
      }
    }
    if (e.annotationColumn && out.length>=4) {
      const {x,y}=e.annotationColumn;
      out.forEach((label,index)=>Object.assign(label,{x,y:y+index*(STYLE.labelSize+6),anchor:'start'}));
      return out;
    }
    // Dense, manually routed flows may share one short segment. Keep text rows distinct.
    if (out.length >= 4) {
      const placed=[];
      for (const label of out) {
        const width=textWidth(label.text,STYLE.labelSize);
        const left=label.x-(label.anchor==='middle'?width/2:label.anchor==='end'?width:0);
        const step=STYLE.labelSize+5;
        while (placed.some(p=>p.right>left && p.left<left+width && Math.abs(p.y-label.y)<step))
          label.y+=step;
        placed.push({left,right:left+width,y:label.y});
      }
    }
    return out;
  }

  function longestSegment(points) {
    let best = -1, segment;
    for (let i = 1; i < points.length; i++) {
      const [a, b] = points[i - 1], [c, d] = points[i];
      const length = Math.hypot(c - a, d - b);
      if (length <= best) continue;
      best = length;
      segment = { x: (a + c) / 2, y: (b + d) / 2, vertical: Math.abs(c - a) < 0.5 };
    }
    return segment;
  }

  function segmentAt(points, at) {
    for (let i = 0; i < points.length - 1; i++) {
      const [p, q] = [points[i], points[i + 1]];
      if (Math.abs(p[0] - q[0]) < 0.5 && Math.abs(at[0] - p[0]) < 0.5) return 'vertical';
      if (Math.abs(p[1] - q[1]) < 0.5 && Math.abs(at[1] - p[1]) < 0.5) return 'horizontal';
    }
    return 'horizontal';
  }

  /** Make a model drawable: sizes, routes and canvas size where missing. */
  function complete(input) {
    const model = JSON.parse(JSON.stringify(input));
    model.regions = model.regions || [];
    model.partitions = model.partitions || [];
    model.notes = model.notes || [];
    for (const n of model.nodes) measureNode(n);
    for (const n of model.nodes) for (const p of n.pins || []) if (!p.side) p.side = p.dir === 'in' ? 'left' : 'right';
    for (const q of model.notes) { const m = measureNote(q); q.lines = q.lines || m.lines; q.w = q.w || m.w; q.h = q.h || m.h; }
    for (const p of model.partitions) if (p.headerH == null) p.headerH = 30;
    G.routeAll(model, null);
    let bottom=-Infinity;
    for (const edge of model.edges) {
      if (edge.kind!=='object' || !edge.points?.length) continue;
      const labels=edgeLabels(edge);
      if (labels.length<4) continue;
      const y=Math.max(bottom,Math.min(...edge.points.map(p=>p[1]))-18);
      const x=Math.max(...edge.points.map(p=>p[0]),...model.nodes.map(n=>G.boxOf(n,false).r))+24;
      edge.annotationColumn={x,y};
      bottom=y+labels.length*(STYLE.labelSize+6)+14;
    }
    if (!(model.width > 0) || !(model.height > 0)) {
      const b = G.bounds(model);
      model.width = Math.ceil(Math.max(b.r, 0) + 24);
      model.height = Math.ceil(Math.max(b.b, 0) + 24);
    }
    return model;
  }

  function renderSVG(input, options = {}) {
    const errors = AD.model.validateModel(input, { positioned: true });
    if (errors.length) throw new Error('Invalid diagram model:\n' + errors.join('\n'));
    const m = complete(input);
    const id = `pad-${++serial}`;
    const W = m.width, H = m.height;
    const parts = [];
    parts.push(`<svg xmlns="http://www.w3.org/2000/svg" ${attrs({ width: W, height: H, viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': options.title || 'UML activity diagram', 'font-family': STYLE.fontFamily, 'data-renderer': 'pretty-activity-diagrams' })}>`);
    if (options.title) parts.push(`<title>${AD.text.escapeXml(options.title)}</title>`);
    parts.push(`<defs><marker ${attrs({ id: `${id}-arrow`, viewBox: '0 0 12 10', markerWidth: 12, markerHeight: 10, refX: 11, refY: 5, orient: 'auto', markerUnits: 'userSpaceOnUse' })}><path ${attrs({ d: 'M1 1L11 5L1 9', fill: 'none', stroke: STYLE.stroke, 'stroke-width': STYLE.strokeWidth, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })}/></marker></defs>`);
    parts.push(`<rect ${attrs({ x: 0, y: 0, width: W, height: H, fill: '#fff' })}/>`);

    // partitions (swimlanes)
    parts.push('<g data-layer="partitions">');
    for (const p of m.partitions) {
      const heading = ['row','group','dimension'].includes(p.kind);
      const title = p.fullLabel ? '<title>' + AD.text.escapeXml(p.fullLabel) + '</title>' : '';
      const fill = p.kind === 'row' ? '#e6f4f1' : '#e9eff8';
      const strip = heading ? `<rect ${attrs({x:p.x,y:p.y,width:p.w,height:p.headerH,fill})}/>` : '';
      parts.push(`<g ${attrs({ 'data-partition': p.id, 'data-allocation':p.target })}>${title}${strip}<rect ${attrs({ x: p.x, y: p.y, width: p.w, height: p.h, fill: 'none', stroke: STYLE.stroke, 'stroke-width': STYLE.strokeWidth })}/>` +
        `<path ${attrs({ d: `M${fmt(p.x)} ${fmt(p.y + p.headerH)}H${fmt(p.x + p.w)}`, ...line })}/>` +
        text(p.kind === 'row' ? p.labelX : p.x + p.w / 2, p.y + Math.min(p.headerH, 30) / 2, p.label, { bold: true, anchor:p.kind === 'row' ? 'start' : 'middle', halo:p.kind === 'row' }) + '</g>');
    }
    parts.push('</g>');

    // regions
    parts.push('<g data-layer="regions">');
    for (const r of m.regions) {
      const dash = r.kind === 'interruptible' ? '8 5' : '5 4';
      let out = `<rect ${attrs({ x: r.x, y: r.y, width: r.w, height: r.h, rx: 14, ry: 14, fill: 'none', stroke: STYLE.stroke, 'stroke-width': STYLE.strokeWidth, 'stroke-dasharray': dash })}/>`;
      if (r.clauseLines) {
        r.clauseLines.forEach((lines,i)=>{
          out += '<g '+attrs({'data-clause':r.conditional.clauses[i].id})+'>';
          lines.forEach((line,j)=>{
            out += text(r.x+12+12*j,r.y+32+36*i+18*j,line,{size:STYLE.keywordSize,anchor:'start'});
          });
          out += '</g>';
        });
      }
      if (r.loop) {
        const loop = r.loop;
        const style = {size: STYLE.keywordSize, anchor:'start'};
        out += text(r.x+12,r.y+29,(loop.testedFirst?'Test First':'Test Last')+' ['+loop.condition+']',style);
        out += text(r.x+12,r.y+45,'Setup: '+loop.setup.join(',')+'  '+(loop.testedFirst ?
          'Test: '+loop.test.join(',')+'  Body: '+loop.body.join(',') :
          'Body: '+loop.body.join(',')+'  Test: '+loop.test.join(',')),style);
      }
      if (r.label) out += text(r.x + 12, r.y + 13, (r.loop?'«loop» ':r.conditional?'«conditional» ':'')+r.label, { size: STYLE.keywordSize, anchor: 'start' });
      const owner = { x: r.x + r.w / 2, y: r.y + r.h / 2, w: r.w, h: r.h };
      for (const pin of r.pins || []) {
        const g = pinGeometry(owner, pin);
        out += `<rect ${attrs({ x: g.cx - 5, y: g.cy - 5, width: 10, height: 10, ...outline, 'data-pin': pin.id, 'data-pin-role': pin.role || pin.dir })}/>`;
      }
      parts.push(`<g ${attrs({ 'data-region': r.id, 'data-region-kind': r.kind })}>${out}</g>`);
    }
    parts.push('</g>');

    // edges
    const labelParts = [];
    parts.push('<g data-layer="edges">');
    for (const e of m.edges) {
      const d = e.lightning && (e.kind === 'interrupt' || e.kind === 'exception') ? lightningPath(e.points, e.lightning, e.lightningSegment) : pathData(e.points);
      parts.push(`<path ${attrs({ d, ...line, 'marker-end': `url(#${id}-arrow)`, 'data-edge': e.id, 'data-kind': e.kind, 'data-source': e.source, 'data-target': e.target })}/>`);
      if (e.annotationColumn) {
        const start=longestSegment(e.points);
        const end=e.annotationColumn;
        parts.push('<path '+attrs({d:'M'+start.x+' '+start.y+' L'+(end.x-6)+' '+(end.y+12),fill:'none',
          stroke:'#64748b','stroke-dasharray':'3 3','data-annotation-for':e.id})+'/>');
      }
      for (const l of edgeLabels(e)) {
        const label = '<g '+attrs({'data-label-edge':e.id})+'>'+text(l.x, l.y, l.text, { size: STYLE.labelSize, anchor: l.anchor, halo: true })+'</g>';
        if (l.selection) labelParts.push('<g '+attrs({'data-selection-edge':e.id})+'>'+label+'</g>');
        else labelParts.push(l.transformation ? `<g ${attrs({ 'data-transformation-edge': e.id })}>${label}</g>` : label);
      }
    }
    parts.push('</g>');

    // nodes and pins
    parts.push('<g data-layer="nodes">');
    for (const n of m.nodes) parts.push(drawNode(n));
    parts.push('</g>');

    // notes with dashed anchors
    parts.push('<g data-layer="notes">');
    const index = G.indexOf(m);
    for (const q of m.notes) {
      let anchor = '';
      if (q.attachTo && (index.nodes.has(q.attachTo) || index.regions.has(q.attachTo))) {
        const s = G.shapeOf(index, q.attachTo);
        const from = [q.x - q.w / 2, q.y];
        const to = G.portToward(s, from);
        anchor = `<path ${attrs({ d: pathData([from, to]), ...line, 'stroke-dasharray': '4 3' })}/>`;
      }
      parts.push(`<g ${attrs({ 'data-note': q.id })}>${anchor}${drawNote(q)}</g>`);
    }
    parts.push('</g>');

    parts.push(`<g data-layer="labels">${labelParts.join('')}</g>`);
    parts.push('</svg>');
    return parts.join('');
  }

  /**
   * Render a positioned model. With a DOM container the SVG is inserted into it
   * and the SVG element is returned; otherwise the markup string is returned.
   */
  function renderActivityDiagram(model, container, options) {
    const markup = renderSVG(model, options);
    if (container && typeof container === 'object' && 'innerHTML' in container) {
      container.innerHTML = markup;
      return container.querySelector('svg');
    }
    return markup;
  }

  AD.renderActivityDiagram = renderActivityDiagram;
  AD.renderer = { renderSVG, complete, edgeLabels, textWidth };
})(typeof globalThis !== 'undefined' ? globalThis : this);
