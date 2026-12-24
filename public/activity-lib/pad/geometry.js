/*
 * geometry.js — attachment points, orthogonal edge routes and diagram bounds.
 *
 * Shared by layout.js (which stores routes in the model) and renderer.js
 * (which routes edges of externally supplied models that have no points).
 * Every route ends exactly on the outline of its target, so arrowheads touch
 * shapes instead of entering them.
 */
(function (root) {
  'use strict';
  const AD = (root.PrettyAD = root.PrettyAD || {});
  const { nodeExtent, pinGeometry, get: symbolOf } = AD.symbols;
  const { textWidth } = AD.text;

  const clamp = (v, lo, hi) => (lo > hi ? (lo + hi) / 2 : Math.max(lo, Math.min(hi, v)));

  /** Shape record for a node id or a region id. */
  function shapeOf(index, ref) {
    const n = index.nodes.get(ref);
    if (n) {
      const def = symbolOf(n.kind);
      return { ref, node: n, shape: def.shape, notch: def.notch || 0, x: n.x, y: n.y, w: n.w, h: n.h };
    }
    const r = index.regions.get(ref);
    if (r) return { ref, region: r, shape: 'roundrect', notch: 0, x: r.x + r.w / 2, y: r.y + r.h / 2, w: r.w, h: r.h };
    throw new Error(`Edge endpoint "${ref}" not found`);
  }

  /** Point on the top or bottom outline, as close to x as the shape allows. */
  function vport(s, x, side) {
    const y = side === 'top' ? s.y - s.h / 2 : s.y + s.h / 2;
    if (s.shape === 'circle' || s.shape === 'diamond') return [s.x, y];
    const inset = s.shape === 'roundrect' ? Math.min(12, s.w / 2) : s.shape === 'bar' ? 3 : 2;
    return [clamp(x, s.x - s.w / 2 + inset, s.x + s.w / 2 - inset), y];
  }

  /** Point on the left or right outline, as close to y as the shape allows. */
  function hport(s, y, side) {
    if (s.shape === 'circle' || s.shape === 'diamond') return [side === 'left' ? s.x - s.w / 2 : s.x + s.w / 2, s.y];
    const half = s.h / 2;
    const inset = s.shape === 'roundrect' ? Math.min(12, half) : s.shape === 'bar' ? 0 : 2;
    const cy = clamp(y, s.y - half + inset, s.y + half - inset);
    let x = side === 'left' ? s.x - s.w / 2 : s.x + s.w / 2;
    if (side === 'left' && s.shape === 'accept') x += s.notch * (1 - Math.abs(cy - s.y) / half);
    if (side === 'right' && s.shape === 'send') x -= s.notch * (Math.abs(cy - s.y) / half);
    return [x, cy];
  }

  function pinPoint(index, s, pinId) {
    if (!pinId) return null;
    const owner = s.node || { ...s.region, x: s.x, y: s.y };
    const pin = (owner.pins || []).find((p) => p.id === pinId);
    if (!pin) throw new Error(`Pin "${pinId}" not found on ${s.ref}`);
    return pinGeometry(owner, pin);
  }

  /** Extent box of a node or region, including pins and side labels. */
  function boxOf(item, isRegion) {
    if (isRegion) return { l: item.x, r: item.x + item.w, t: item.y, b: item.y + item.h };
    const e = nodeExtent(item);
    return { l: item.x - e.l, r: item.x + e.r, t: item.y - e.t, b: item.y + e.b };
  }

  /** Horizontal limits of everything that overlaps the band [y1, y2], skipping regions that enclose both ends. */
  function bandLimits(index, y1, y2, ends) {
    let l = Infinity, r = -Infinity;
    const inside = (box, p) => p.x > box.l && p.x < box.r && p.y > box.t && p.y < box.b;
    for (const n of index.nodes.values()) {
      const b = boxOf(n, false);
      if (b.b >= y1 && b.t <= y2) { l = Math.min(l, b.l); r = Math.max(r, b.r); }
    }
    for (const g of index.regions.values()) {
      const b = boxOf(g, true);
      if (ends.every((p) => inside(b, p))) continue;
      if (b.b >= y1 && b.t <= y2) { l = Math.min(l, b.l); r = Math.max(r, b.r); }
    }
    return { l, r };
  }

  function simplify(points) {
    const out = [];
    for (const p of points) {
      const q = [Math.round(p[0] * 100) / 100, Math.round(p[1] * 100) / 100];
      const last = out[out.length - 1];
      if (last && Math.abs(last[0] - q[0]) < 0.01 && Math.abs(last[1] - q[1]) < 0.01) continue;
      out.push(q);
    }
    // drop middle points of straight runs
    for (let i = out.length - 2; i > 0; i--) {
      const [a, b, c] = [out[i - 1], out[i], out[i + 1]];
      if ((Math.abs(a[0] - b[0]) < 0.01 && Math.abs(b[0] - c[0]) < 0.01) || (Math.abs(a[1] - b[1]) < 0.01 && Math.abs(b[1] - c[1]) < 0.01)) out.splice(i, 1);
    }
    return out;
  }

  /** Default orthogonal route between two shapes (and optional pins). */
  function autoRoute(a, b, pa, pb) {
    const aBottom = pa ? pa.outer[1] : a.y + a.h / 2;
    const bTop = pb ? pb.outer[1] : b.y - b.h / 2;
    const below = bTop >= aBottom - 2;
    if (below) {
      if (!pa && a.shape === 'diamond' && Math.abs(b.x - a.x) > 2) {
        const p = hport(a, a.y, b.x < a.x ? 'left' : 'right');
        const tx = pb ? pb.outer[0] : b.shape === 'bar' ? clamp(p[0], b.x - b.w / 2 + 3, b.x + b.w / 2 - 3) : b.x;
        const end = pb ? pb.outer : vport(b, tx, 'top');
        return [p, [end[0], a.y], end];
      }
      if (!pb && b.shape === 'diamond' && Math.abs(a.x - b.x) > 2) {
        const sx = pa ? pa.outer[0] : a.shape === 'bar' ? clamp(b.x, a.x - a.w / 2 + 3, a.x + a.w / 2 - 3) : a.x;
        if (Math.abs(sx - b.x) > 2) {
          const start = pa ? pa.outer : vport(a, sx, 'bottom');
          return [start, [start[0], b.y], hport(b, b.y, start[0] < b.x ? 'left' : 'right')];
        }
      }
      const sx = pa ? pa.outer[0] : a.shape === 'bar' ? clamp(b.x, a.x - a.w / 2 + 3, a.x + a.w / 2 - 3) : a.x;
      const start = pa ? pa.outer : vport(a, sx, 'bottom');
      const tx = pb ? pb.outer[0] : b.shape === 'bar' ? clamp(start[0], b.x - b.w / 2 + 3, b.x + b.w / 2 - 3) : b.x;
      const end = pb ? pb.outer : vport(b, tx, 'top');
      if (Math.abs(start[0] - end[0]) < 1) return [start, [start[0], end[1]]];
      const mid = (start[1] + end[1]) / 2;
      return [start, [start[0], mid], [end[0], mid], end];
    }
    const sameRow = Math.abs(a.y - b.y) < (a.h + b.h) / 2;
    if (sameRow && !pa && !pb) {
      const dir = b.x > a.x ? 'right' : 'left';
      const p = hport(a, a.y, dir);
      const q = hport(b, a.y, dir === 'right' ? 'left' : 'right');
      if (Math.abs(p[1] - q[1]) < 1) return [p, [q[0], p[1]]];
      const mx = (p[0] + q[0]) / 2;
      return [p, [mx, p[1]], [mx, q[1]], q];
    }
    // backwards (upwards) edge: leave to the right, climb, enter from the right
    const start = pa ? pa.outer : hport(a, a.y, 'right');
    const end = pb ? pb.outer : hport(b, b.y, 'right');
    const gx = Math.max(a.x + a.w / 2, b.x + b.w / 2, start[0], end[0]) + 26;
    return [start, [gx, start[1]], [gx, end[1]], end];
  }

  function indexOf(model) {
    return {
      nodes: new Map(model.nodes.map((n) => [n.id, n])),
      regions: new Map((model.regions || []).map((r) => [r.id, r]))
    };
  }

  /**
   * Compute `points` for one edge. Uses the edge's routing intent when the
   * builder recorded one (loopBack, loopExit, bypass, side object flow,
   * exception) and the default orthogonal route otherwise.
   */
  function routeEdge(index, e, ctx = {}) {
    const a = shapeOf(index, e.source);
    const b = shapeOf(index, e.target);
    const pa = pinPoint(index, a, e.sourcePin);
    const pb = pinPoint(index, b, e.targetPin);

    if (e.waypoints && e.waypoints.length) {
      const first = e.waypoints[0], last = e.waypoints[e.waypoints.length - 1];
      const startPort = pa ? pa.outer : portToward(a, first);
      const endPort = pb ? pb.outer : portToward(b, last);
      return simplify([startPort, ...e.waypoints, endPort]);
    }

    if (e.kind === 'exception') {
      const end = pb ? pb.outer : hport(b, b.y, 'left');
      const y0 = clamp(end[1], a.y - a.h / 2 + 10, a.y + a.h / 2 - 10);
      const start = hport(a, y0, 'right');
      if (Math.abs(y0 - end[1]) < 1) return simplify([start, end]);
      const mx = start[0] + 18;
      return simplify([start, [mx, y0], [mx, end[1]], end]);
    }

    if (e.route === 'loopBack') {
      const band = bandLimits(index, b.y - b.h / 2, a.y + a.h / 2, [{ x: a.x, y: a.y }, { x: b.x, y: b.y }]);
      const k = ctx.backIndex || 0;
      const gx = band.l - 22 - 10 * k;
      const end = hport(b, b.y, 'left');
      if (a.shape === 'bar' || a.shape === 'diamond' || a.shape === 'circle' || pa) {
        const start = pa ? pa.outer : vport(a, a.x, 'bottom');
        const turn = start[1] + 14;
        return simplify([start, [start[0], turn], [gx, turn], [gx, end[1]], end]);
      }
      const start = hport(a, a.y, 'left');
      return simplify([start, [gx, start[1]], [gx, end[1]], end]);
    }

    if (e.route === 'loopExit') {
      const top = pb ? pb.outer[1] : b.y - b.h / 2;
      const band = bandLimits(index, a.y - a.h / 2, top, [{ x: a.x, y: a.y }, { x: b.x, y: b.y }]);
      const gx = band.r + 22;
      const start = hport(a, a.y, 'right');
      if (b.shape === 'diamond' && Math.abs(b.y - a.y) > 1 && b.x > gx) {
        return simplify([start, [gx, a.y], [gx, b.y], hport(b, b.y, 'left')]);
      }
      const tx = pb ? pb.outer[0] : b.x;
      const end = pb ? pb.outer : vport(b, tx, 'top');
      const turn = end[1] - 18;
      return simplify([start, [gx, start[1]], [gx, turn], [end[0], turn], end]);
    }

    if (e.route === 'bypass' && ctx.bypassX != null) {
      const wx = ctx.bypassX;
      const start = a.shape === 'bar' ? vport(a, wx, 'bottom') : hport(a, a.y, wx < a.x ? 'left' : 'right');
      const tail = b.shape === 'bar' || b.shape === 'diamond';
      if (b.shape === 'bar') { const end = vport(b, wx, 'top'); return simplify([start, [wx, start[1]], end]); }
      if (tail) return simplify([start, [wx, start[1]], [wx, b.y], hport(b, b.y, wx < b.x ? 'left' : 'right')]);
      const end = vport(b, b.x, 'top');
      return simplify([start, [wx, start[1]], [wx, end[1] - 18], [b.x, end[1] - 18], end]);
    }

    if (e.flowStyle === 'side') {
      if (pa && pb) {
        const gx = Math.max(pa.outer[0], pb.outer[0]) + 24;
        return simplify([pa.outer, [gx, pa.outer[1]], [gx, pb.outer[1]], pb.outer]);
      }
      if (pa) { // action pin -> object node on the right
        const [px, py] = pa.outer;
        if (Math.abs(py - b.y) <= b.h / 2 - 4) return simplify([pa.outer, hport(b, py, 'left')]);
        return simplify([pa.outer, [b.x, py], vport(b, b.x, py < b.y ? 'top' : 'bottom')]);
      }
      if (pb) { // object node on the right -> action pin
        const [qx, qy] = pb.outer;
        if (Math.abs(qy - a.y) <= a.h / 2 - 4) return simplify([hport(a, qy, 'left'), pb.outer]);
        return simplify([vport(a, a.x, qy > a.y ? 'bottom' : 'top'), [a.x, qy], pb.outer]);
      }
    }

    return simplify(autoRoute(a, b, pa, pb));
  }

  /** Port on the outline of s facing point p (used for supplied waypoints). */
  function portToward(s, p) {
    const [px, py] = p;
    const halfW = s.w / 2, halfH = s.h / 2;
    if (Math.abs(px - s.x) <= halfW && Math.abs(py - s.y) > halfH) return vport(s, px, py < s.y ? 'top' : 'bottom');
    if (Math.abs(py - s.y) <= halfH && Math.abs(px - s.x) > halfW) return hport(s, py, px < s.x ? 'left' : 'right');
    const dx = px - s.x, dy = py - s.y;
    if (!dx && !dy) return [s.x, s.y];
    let t;
    if (s.shape === 'circle') t = halfW / Math.hypot(dx, dy);
    else if (s.shape === 'diamond') t = 1 / (Math.abs(dx) / halfW + Math.abs(dy) / halfH);
    else t = Math.min(halfW / Math.abs(dx || 1e-9), halfH / Math.abs(dy || 1e-9));
    return [s.x + dx * t, s.y + dy * t];
  }

  /** Where an interrupting edge leaves its interruptible region (for the lightning symbol). */
  function lightningPoint(index, e, points) {
    if (e.kind === 'exception') {
      // the longest horizontal segment carries the symbol
      let best = null;
      for (let i = 0; i < points.length - 1; i++) {
        const [p, q] = [points[i], points[i + 1]];
        if (Math.abs(p[1] - q[1]) < 0.5 && (!best || Math.abs(q[0] - p[0]) > best.len)) best = { len: Math.abs(q[0] - p[0]), at: [(p[0] + q[0]) / 2, p[1]] };
      }
      return best ? best.at : null;
    }
    if (e.kind !== 'interrupt') return null;
    const region = e.interruptRegionId ? index.regions.get(e.interruptRegionId) :
      [...index.regions.values()].find(r => r.kind === 'interruptible' && r.members?.includes(e.source));
    if (region) {
      if (region.kind !== 'interruptible') return null;
      // Match the rounded SVG rectangle. A convex region has one outward
      // crossing on an inside-to-outside segment, including diagonal routes.
      const radius = Math.min(14, region.w / 2, region.h / 2);
      const inside = ([x, y]) => {
        const dx = Math.max(region.x + radius - x, x - region.x - region.w + radius, 0);
        const dy = Math.max(region.y + radius - y, y - region.y - region.h + radius, 0);
        return dx * dx + dy * dy < radius * radius;
      };
      for (let i = 1; i < points.length; i++) {
        let a = points[i - 1], b = points[i];
        if (!inside(a) || inside(b)) continue;
        for (let j = 0; j < 40; j++) {
          const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
          if (inside(mid)) a = mid; else b = mid;
        }
        return b.map(v => Math.round(v * 1e6) / 1e6);
      }
      return null;
    }
    if (e.interruptRegionId) return null;
    // no region known: middle of the longest segment
    let best = null;
    for (let i = 0; i < points.length - 1; i++) {
      const len = Math.hypot(points[i + 1][0] - points[i][0], points[i + 1][1] - points[i][1]);
      if (!best || len > best.len) best = { len, at: [(points[i][0] + points[i + 1][0]) / 2, (points[i][1] + points[i + 1][1]) / 2] };
    }
    return best && best.at;
  }

  /** Route every edge without points; record lightning positions. */
  function routeAll(model, bypassPoints) {
    const index = indexOf(model);
    const backCount = new Map();
    for (const e of model.edges) {
      delete e.lightning;
      if (e.points && e.points.length >= 2) {
        e.lightning = lightningPoint(index, e, e.points) || undefined;
        continue;
      }
      const ctx = {};
      if (e.route === 'loopBack') { ctx.backIndex = backCount.get(e.target) || 0; backCount.set(e.target, ctx.backIndex + 1); }
      if (e.route === 'bypass' && bypassPoints && bypassPoints.has(e.bypass)) ctx.bypassX = bypassPoints.get(e.bypass).x;
      e.points = routeEdge(index, e, ctx);
      const l = lightningPoint(index, e, e.points);
      if (l) e.lightning = l;
    }
    return model;
  }

  /** Bounding box of everything drawn (labels approximated from text widths). */
  function bounds(model) {
    let l = Infinity, r = -Infinity, t = Infinity, b = -Infinity;
    const add = (x1, y1, x2, y2) => { l = Math.min(l, x1); r = Math.max(r, x2); t = Math.min(t, y1); b = Math.max(b, y2); };
    for (const n of model.nodes) { const x = boxOf(n, false); add(x.l, x.t, x.r, x.b); }
    for (const g of model.regions || []) add(g.x - 12, g.y, g.x + g.w, g.y + g.h);
    const headerDepth = Math.max(0,...(model.partitions || []).map(p => p.ancestors?.length || 0));
    for (const p of model.partitions || []) add(p.x, p.y - 24 * headerDepth, p.x + p.w, p.y + p.h);
    if (model.activityFrame) { const f = model.activityFrame; add(f.x,f.y,f.x+f.width,f.y+f.height); }
    for (const q of model.notes || []) add(q.x - q.w / 2, q.y - q.h / 2, q.x + q.w / 2, q.y + q.h / 2);
    for (const e of model.edges) {
      for (const p of e.points || []) add(p[0] - 1, p[1] - 1, p[0] + 1, p[1] + 1);
      const labels = [e.guard, e.constraint, e.label].filter(Boolean);
      if (labels.length && e.points && e.points.length) {
        const w = Math.max(...labels.map((s) => textWidth(s, AD.STYLE.labelSize))) + 12;
        const [x, y] = e.lightning || e.points[0];
        add(x - w, y - 22, x + w, y + 22);
      }
    }
    if (!Number.isFinite(l)) return { l: 0, r: 100, t: 0, b: 100 };
    return { l, r, t, b };
  }

  AD.geometry = { shapeOf, vport, hport, portToward, routeEdge, routeAll, autoRoute, bounds, boxOf, indexOf, bandLimits, clamp };
})(typeof globalThis !== 'undefined' ? globalThis : this);
