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
  function lightningPath(points, at) {
    for (let i = 0; i < points.length - 1; i++) {
      const [p, q] = [points[i], points[i + 1]];
      const dx = q[0] - p[0], dy = q[1] - p[1];
      const len = Math.hypot(dx, dy);
      if (!len) continue;
      const ux = dx / len, uy = dy / len;
      const x = at[0] - p[0], y = at[1] - p[1];
      const pos = x * ux + y * uy;
      if (Math.abs(x * uy - y * ux) > 0.001 || pos < -0.001 || pos > len + 0.001) continue;
      const scale = Math.min(1, len / 20);
      const center = Math.max(10 * scale, Math.min(pos, len - 10 * scale));
      const zig = [[-10, 0], [1, -8], [-1, 8], [10, 0]].map(([u, v]) => [
        p[0] + ux * (center + u * scale) - uy * v * scale,
        p[1] + uy * (center + u * scale) + ux * v * scale,
      ]);
      return pathData([...points.slice(0, i + 1), ...zig, ...points.slice(i + 1)]);
    }
    return pathData(points);
  }

  /** Guard / constraint / label placements relative to an edge route. */
  function edgeLabels(e) {
    const out = [];
    const pts = e.points;
    const [p0, p1] = pts;
    const horizontal = Math.abs(p0[1] - p1[1]) < 0.5;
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
      else out.push({ x: p0[0] + 7, y: p0[1] + (Math.sign(p1[1] - p0[1]) || 1) * (e.guard ? 28 : 13), text: e.constraint, anchor: 'start' });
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
        out.push(vert ? { x: at[0] + 7, y: at[1], text: e.label, anchor: 'start' } : { x: at[0], y: at[1] - 10, text: e.label, anchor: 'middle' });
      }
    }
    return out;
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

    if (m.activityFrame) parts.push('<rect ' + attrs({ ...m.activityFrame, ...line, 'data-activity-frame':'true' }) + '/>');
    // partitions (swimlanes)
    parts.push('<g data-layer="partitions">');
    const levels = Math.max(0, ...m.partitions.map(p => p.ancestors?.length || 0));
    for (let depth = 0; depth < levels; depth++) {
      for (let i = 0; i < m.partitions.length;) {
        const p = m.partitions[i++], parent = p.ancestors?.[depth];
        if (!parent) continue;
        let width = p.w;
        while (i < m.partitions.length && m.partitions[i].ancestors?.[depth]?.id === parent.id) width += m.partitions[i++].w;
        const y = p.y - 24 * (levels - depth);
        parts.push('<rect ' + attrs({ x:p.x, y, width, height:24, ...line, 'data-parent':parent.id }) + '/>' +
          text(p.x + width/2, y+12, parent.name, { bold:true }));
      }
    }
    for (const p of m.partitions) {
      const allocation = p.allocation ? text(p.x + p.w/2, p.y + 8, '«allocate» ' + p.target, { size:11 }) : '';
      parts.push(`<g ${attrs({ 'data-partition': p.id, 'data-allocation':p.allocation })}><rect ${attrs({ x: p.x, y: p.y, width: p.w, height: p.h, fill: 'none', stroke: STYLE.stroke, 'stroke-width': STYLE.strokeWidth })}/>` +
        `<path ${attrs({ d: `M${fmt(p.x)} ${fmt(p.y + p.headerH)}H${fmt(p.x + p.w)}`, ...line })}/>` +
        allocation + text(p.x + p.w / 2, p.y + (p.allocation ? 22 : Math.min(p.headerH, 30) / 2), p.label, { bold:true, size:p.allocation ? 12 : STYLE.fontSize }) + '</g>');
    }
    parts.push('</g>');

    // regions
    parts.push('<g data-layer="regions">');
    for (const r of m.regions) {
      const dash = r.kind === 'interruptible' ? '8 5' : '5 4';
      let out = `<rect ${attrs({ x: r.x, y: r.y, width: r.w, height: r.h, rx: 14, ry: 14, fill: 'none', stroke: STYLE.stroke, 'stroke-width': STYLE.strokeWidth, 'stroke-dasharray': dash })}/>`;
      if (r.regionInterrupt) {
        const x = r.x + r.w, y = r.y + r.h / 2;
        out += '<path ' + attrs({ ...line, 'data-region-interrupt': r.id, d: 'M' + (x + 4) + ' ' + (y - 13) + 'l-9 14 10 -2 -9 14' }) + '/>';
      }
      const heading = [r.structuredKind && '«' + r.structuredKind + '»', r.mode && '«' + r.mode + '»', r.label].filter(Boolean).join(' ');
      if (heading) out += text(r.x + 12, r.y + 13, heading, { size: STYLE.keywordSize, anchor: 'start' });
      const owner = { x: r.x + r.w / 2, y: r.y + r.h / 2, w: r.w, h: r.h };
      for (const pin of r.pins || []) {
        const g = pinGeometry(owner, pin);
        if (r.mode) {
          for (let i = -2; i < 2; i++) out += '<rect ' + attrs({ x: g.cx + 10*i, y: g.cy - 5, width: 10, height: 10, ...outline, 'data-expansion': pin.id }) + '/>';
          out += text(g.cx, g.cy - 13, pin.name || pin.collection || '', { size: STYLE.keywordSize });
          continue;
        }
        out += `<rect ${attrs({ x: g.cx - 5, y: g.cy - 5, width: 10, height: 10, ...outline, 'data-pin': pin.id, 'data-pin-role': pin.role || pin.dir })}/>`;
      }
      parts.push(`<g ${attrs({ 'data-region': r.id, 'data-region-kind': r.kind })}>${out}</g>`);
    }
    parts.push('</g>');

    // edges
    const labelParts = [];
    parts.push('<g data-layer="edges">');
    for (const e of m.edges) {
      const d = e.lightning && (e.kind === 'interrupt' || e.kind === 'exception') ? lightningPath(e.points, e.lightning) : pathData(e.points);
      parts.push(`<path ${attrs({ d, ...line, 'marker-end': `url(#${id}-arrow)`, 'data-edge': e.id, 'data-kind': e.kind, 'data-source': e.source, 'data-target': e.target })}/>`);
      for (const l of edgeLabels(e)) labelParts.push(text(l.x, l.y, l.text, { size: STYLE.labelSize, anchor: l.anchor, halo: true }));
    }
    parts.push('</g>');

    // nodes and pins
    parts.push('<g data-layer="nodes">');
    for (const n of m.nodes) {
      parts.push(drawNode(n));
      if (n.decisionInput) parts.push(text(n.x + n.w / 2 + 6, n.y, '«decisionInput» ' + n.decisionInput, { anchor: 'start', halo: true }));
    }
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
