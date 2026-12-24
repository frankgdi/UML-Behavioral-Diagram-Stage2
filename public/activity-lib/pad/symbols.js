/*
 * symbols.js — one definition per UML activity-diagram element.
 *
 * Each symbol knows three things about its own element:
 *   measure(node)        size (w, h) and wrapped label lines
 *   shape                outline used for edge attachment ('roundrect', 'rect', 'circle',
 *                        'diamond', 'bar', 'accept', 'send')
 *   draw(node, svg)      SVG markup for the element (string)
 *
 * Adding a new node kind = calling AD.symbols.register(kind, definition).
 * Nothing in the layout or the renderer has to change.
 */
(function (root) {
  'use strict';
  const AD = (root.PrettyAD = root.PrettyAD || {});
  const { textWidth, wrapText, escapeXml } = AD.text;

  const STYLE = Object.freeze({
    stroke: '#000',
    strokeWidth: 1.4,
    fontFamily: "Arial, Helvetica, 'Noto Sans TC', 'Microsoft JhengHei', sans-serif",
    fontSize: 13,
    lineHeight: 16,
    keywordSize: 11,
    labelSize: 12,
    pinSize: 10,
    pinLabelSize: 11,
    actionRadius: 10,
    barThickness: 6,
    wrapWidth: 150
  });

  const fmt = (n) => (Math.round(n * 100) / 100).toString();

  // ---------- small SVG helpers (strings) ----------
  function attrs(map) {
    return Object.entries(map)
      .filter(([, v]) => v != null && v !== false)
      .map(([k, v]) => `${k}="${typeof v === 'number' ? fmt(v) : escapeXml(v)}"`)
      .join(' ');
  }
  const outline = { fill: '#fff', stroke: STYLE.stroke, 'stroke-width': STYLE.strokeWidth, 'stroke-linejoin': 'round' };
  const line = { fill: 'none', stroke: STYLE.stroke, 'stroke-width': STYLE.strokeWidth, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' };

  function text(x, y, value, opts = {}) {
    const size = opts.size || STYLE.fontSize;
    const a = {
      x, y: y + size * 0.35, 'font-size': size, 'text-anchor': opts.anchor || 'middle',
      fill: '#000', 'font-style': opts.italic ? 'italic' : null, 'font-weight': opts.bold ? 'bold' : null
    };
    if (opts.halo) Object.assign(a, { stroke: '#fff', 'stroke-width': 4, 'stroke-linejoin': 'round', 'paint-order': 'stroke' });
    return `<text ${attrs(a)}>${escapeXml(value)}</text>`;
  }

  /** Centered multi-line block: first lines may be keywords (smaller font). */
  function textBlock(x, y, lines, keywords = []) {
    const rows = [
      ...keywords.map((k) => ({ v: k, size: STYLE.keywordSize, h: 14 })),
      ...lines.map((l) => ({ v: l, size: STYLE.fontSize, h: STYLE.lineHeight }))
    ];
    const total = rows.reduce((s, r) => s + r.h, 0);
    let cy = y - total / 2;
    return rows.map((r) => { const out = text(x, cy + r.h / 2, r.v, { size: r.size }); cy += r.h; return out; }).join('');
  }

  function maxLineWidth(lines, size = STYLE.fontSize) {
    return Math.max(0, ...lines.map((l) => textWidth(l, size)));
  }

  // ---------- pins ----------
  function pinLabel(pin) {
    return [pin.streaming && '«stream»', pin.rateKind && '«' + pin.rateKind + '»', pin.rate, pin.units, pin.type ? pin.name + ' : ' + pin.type : pin.name].filter(Boolean).join(' ');
  }

  /** Geometry of a pin attached to a node: center, outer connection point, side. */
  function pinGeometry(node, pin) {
    const s = STYLE.pinSize, half = s / 2;
    const off = pin.offset || 0;
    const side = pin.side || (pin.dir === 'in' ? 'left' : 'right');
    const L = node.x - node.w / 2, R = node.x + node.w / 2, T = node.y - node.h / 2, B = node.y + node.h / 2;
    switch (side) {
      case 'left': return { side, cx: L - half, cy: node.y + off, outer: [L - s, node.y + off] };
      case 'right': return { side, cx: R + half, cy: node.y + off, outer: [R + s, node.y + off] };
      case 'top': return { side, cx: node.x + off, cy: T - half, outer: [node.x + off, T - s] };
      default: return { side: 'bottom', cx: node.x + off, cy: B + half, outer: [node.x + off, B + s] };
    }
  }

  function pinLabelPlacement(node, pin) {
    const g = pinGeometry(node, pin);
    const s = STYLE.pinSize;
    switch (g.side) {
      case 'left': return { x: g.cx - s / 2 - 3, y: g.cy - 11, anchor: 'end' };
      case 'right': return { x: g.cx + s / 2 + 3, y: g.cy - 11, anchor: 'start' };
      case 'top': return { x: g.cx + s / 2 + 4, y: g.cy - 4, anchor: 'start' };
      default: return { x: g.cx + s / 2 + 4, y: g.cy + 6, anchor: 'start' };
    }
  }

  function drawPins(node) {
    let out = '';
    for (const pin of node.pins || []) {
      const g = pinGeometry(node, pin);
      const s = STYLE.pinSize;
      out += `<rect ${attrs({ x: g.cx - s / 2, y: g.cy - s / 2, width: s, height: s, ...outline, 'data-pin': pin.id, 'data-pin-role': pin.role || pin.dir })}/>`;
      const lp = pinLabelPlacement(node, pin);
      const label = pinLabel(pin);
      if (label) out += text(lp.x, lp.y, label, { size: STYLE.pinLabelSize, anchor: lp.anchor, halo: true });
    }
    return out;
  }

  /** Space taken by pins (and their labels) outside each side of the node. */
  function pinExtent(node) {
    const e = { l: 0, r: 0, t: 0, b: 0 };
    for (const pin of node.pins || []) {
      const side = pin.side || (pin.dir === 'in' ? 'left' : 'right');
      const lw = textWidth(pinLabel(pin), STYLE.pinLabelSize) + 6;
      if (side === 'left') { e.l = Math.max(e.l, STYLE.pinSize + lw); e.t = Math.max(e.t, 18 - node.h / 2 - (pin.offset || 0)); }
      else if (side === 'right') { e.r = Math.max(e.r, STYLE.pinSize + lw); e.t = Math.max(e.t, 18 - node.h / 2 - (pin.offset || 0)); }
      else if (side === 'top') { e.t = Math.max(e.t, STYLE.pinSize + 2); e.r = Math.max(e.r, (pin.offset || 0) + lw + 8 - node.w / 2); }
      else { e.b = Math.max(e.b, STYLE.pinSize + 2); e.r = Math.max(e.r, (pin.offset || 0) + lw + 8 - node.w / 2); }
    }
    return e;
  }

  // ---------- symbol definitions ----------
  const registry = new Map();

  function register(kind, def) {
    registry.set(kind, { shape: 'rect', keywords: () => [], extent: () => ({ l: 0, r: 0, t: 0, b: 0 }), ...def });
  }
  function get(kind) {
    const def = registry.get(kind);
    if (!def) throw new Error(`Unknown node kind "${kind}"`);
    return def;
  }

  function labelBox(minW, minH, padX, padY, keywords = []) {
    return (node) => {
      const lines = node.lines || wrapText(node.label || '', STYLE.wrapWidth, STYLE.fontSize);
      const kw = keywords.length ? keywords : (node.keyword ? [node.keyword] : []);
      const w = Math.max(minW, maxLineWidth(lines) + padX, maxLineWidth(kw, STYLE.keywordSize) + padX);
      const h = Math.max(minH, lines.length * STYLE.lineHeight + kw.length * 14 + padY);
      return { w, h, lines };
    };
  }

  const roundRect = (n, rx) => `<rect ${attrs({ x: n.x - n.w / 2, y: n.y - n.h / 2, width: n.w, height: n.h, rx, ry: rx, ...outline })}/>`;
  const keywordsOf = (n, fixed) => fixed.concat(n.keyword ? [n.keyword] : []);

  register('action', {
    shape: 'roundrect',
    measure: labelBox(96, 40, 28, 20),
    draw: (n) => roundRect(n, STYLE.actionRadius) + textBlock(n.x, n.y, n.lines, keywordsOf(n, []))
  });

  register('raise', {
    shape: 'roundrect',
    measure: labelBox(96, 40, 28, 20),
    draw: (n) => roundRect(n, STYLE.actionRadius) + textBlock(n.x, n.y, n.lines, keywordsOf(n, []))
  });

  register('call', {
    shape: 'roundrect',
    measure: (n) => { const m = labelBox(110, 44, 46, 24)(n); return m; },
    draw: (n) => {
      // CallBehaviorAction: rake (trident) symbol in the lower-right corner.
      const x = n.x + n.w / 2 - 16, y = n.y + n.h / 2 - 15;
      const rake = `<path ${attrs({ d: `M${fmt(x)} ${fmt(y)}V${fmt(y + 10)}M${fmt(x - 6)} ${fmt(y + 10)}V${fmt(y + 5)}H${fmt(x + 6)}V${fmt(y + 10)}`, ...line, 'stroke-width': 1.2, 'data-rake': 'true' })}/>`;
      return roundRect(n, STYLE.actionRadius) + textBlock(n.x - 6, n.y - 2, n.lines, keywordsOf(n, [])) + rake;
    }
  });

  register('accept', {
    shape: 'accept',
    notch: 14,
    measure: labelBox(110, 40, 44, 20),
    draw: (n) => {
      const L = n.x - n.w / 2, R = n.x + n.w / 2, T = n.y - n.h / 2, B = n.y + n.h / 2;
      return `<path ${attrs({ d: `M${fmt(L)} ${fmt(T)}H${fmt(R)}V${fmt(B)}H${fmt(L)}L${fmt(L + 14)} ${fmt(n.y)}Z`, ...outline })}/>` +
        textBlock(n.x + 7, n.y, n.lines, keywordsOf(n, []));
    }
  });

  register('send', {
    shape: 'send',
    notch: 14,
    measure: labelBox(110, 40, 44, 20),
    draw: (n) => {
      const L = n.x - n.w / 2, R = n.x + n.w / 2, T = n.y - n.h / 2, B = n.y + n.h / 2;
      return `<path ${attrs({ d: `M${fmt(L)} ${fmt(T)}H${fmt(R - 14)}L${fmt(R)} ${fmt(n.y)}L${fmt(R - 14)} ${fmt(B)}H${fmt(L)}Z`, ...outline })}/>` +
        textBlock(n.x - 7, n.y, n.lines, keywordsOf(n, []));
    }
  });

  register('acceptTime', {
    shape: 'rect',
    measure: (n) => ({ w: 18, h: 26, lines: n.lines || wrapText(n.label || '', 120, STYLE.labelSize) }),
    extent: (n) => ({ l: 0, r: 8 + maxLineWidth(n.lines, STYLE.labelSize), t: 0, b: 0 }),
    draw: (n) => {
      const L = n.x - n.w / 2, R = n.x + n.w / 2, T = n.y - n.h / 2, B = n.y + n.h / 2;
      const glass = `<path ${attrs({ d: `M${fmt(L)} ${fmt(T)}H${fmt(R)}L${fmt(L)} ${fmt(B)}H${fmt(R)}Z`, ...outline })}/>`;
      const label = n.lines.map((l, i) => text(R + 6, n.y + (i - (n.lines.length - 1) / 2) * 15, l, { size: STYLE.labelSize, anchor: 'start' })).join('');
      return glass + label;
    }
  });

  function objectLines(n) {
    const name = n.type ? `${n.label} : ${n.type}` : n.label;
    const lines = wrapText(name || '', STYLE.wrapWidth, STYLE.fontSize);
    if (n.state) lines.push(`[${n.state}]`);
    return lines;
  }
  function objectSymbol(keyword) {
    return {
      shape: 'rect',
      measure: (n) => {
        const lines = n.lines || objectLines(n);
        const kw = keywordsOf(n, keyword ? [keyword] : []);
        return {
          lines,
          w: Math.max(90, maxLineWidth(lines) + 26, maxLineWidth(kw, STYLE.keywordSize) + 26),
          h: Math.max(36, lines.length * STYLE.lineHeight + kw.length * 14 + 18)
        };
      },
      draw: (n) => `<rect ${attrs({ x: n.x - n.w / 2, y: n.y - n.h / 2, width: n.w, height: n.h, ...outline })}/>` +
        textBlock(n.x, n.y, n.lines, keywordsOf(n, keyword ? [keyword] : []))
    };
  }
  register('object', objectSymbol(''));
  register('centralBuffer', objectSymbol('«centralBuffer»'));
  register('dataStore', objectSymbol('«datastore»'));

  register('initial', {
    shape: 'circle',
    measure: () => ({ w: 18, h: 18, lines: [] }),
    draw: (n) => `<circle ${attrs({ cx: n.x, cy: n.y, r: n.w / 2, fill: '#000' })}/>`
  });

  register('activityFinal', {
    shape: 'circle',
    measure: () => ({ w: 24, h: 24, lines: [] }),
    draw: (n) => `<circle ${attrs({ cx: n.x, cy: n.y, r: n.w / 2, ...outline })}/>` +
      `<circle ${attrs({ cx: n.x, cy: n.y, r: n.w / 2 - 5, fill: '#000' })}/>`
  });

  // UML activity-edge connector: a small labelled circle meaning "this flow continues elsewhere".
  // Used for a top-level C / ©, which continues into the enclosing process and is not a final node.
  register('connector', {
    shape: 'circle',
    measure: (n) => { const w = Math.max(24, textWidth(n.label || '', STYLE.labelSize) + 12); return { w, h: w, lines: [] }; },
    draw: (n) => `<circle ${attrs({ cx: n.x, cy: n.y, r: n.w / 2, ...outline })}/>` +
      (n.label ? text(n.x, n.y, n.label, { size: STYLE.labelSize }) : '')
  });

  register('flowFinal', {
    shape: 'circle',
    measure: () => ({ w: 24, h: 24, lines: [] }),
    draw: (n) => {
      const r = n.w / 2, d = r * Math.SQRT1_2;
      return `<circle ${attrs({ cx: n.x, cy: n.y, r, ...outline })}/>` +
        `<path ${attrs({ d: `M${fmt(n.x - d)} ${fmt(n.y - d)}L${fmt(n.x + d)} ${fmt(n.y + d)}M${fmt(n.x + d)} ${fmt(n.y - d)}L${fmt(n.x - d)} ${fmt(n.y + d)}`, ...line })}/>`;
    }
  });

  const diamond = {
    shape: 'diamond',
    measure: () => ({ w: 28, h: 28, lines: [] }),
    extent: (n) => n.label ? { l: 0, r: 8 + textWidth(n.label, STYLE.labelSize), t: 0, b: 0 } : { l: 0, r: 0, t: 0, b: 0 },
    draw: (n) => {
      const L = n.x - n.w / 2, R = n.x + n.w / 2, T = n.y - n.h / 2, B = n.y + n.h / 2;
      let out = `<path ${attrs({ d: `M${fmt(n.x)} ${fmt(T)}L${fmt(R)} ${fmt(n.y)}L${fmt(n.x)} ${fmt(B)}L${fmt(L)} ${fmt(n.y)}Z`, ...outline })}/>`;
      if (n.label) out += text(R + 6, n.y - 12, n.label, { size: STYLE.labelSize, anchor: 'start', halo: true });
      return out;
    }
  };
  register('decision', diamond);
  register('merge', diamond);

  function joinSpecText(n) { return n.joinSpec ? `{joinSpec = ${n.joinSpec}}` : ''; }
  const bar = {
    shape: 'bar',
    measure: (n) => n.orientation === 'vertical'
      ? { w: STYLE.barThickness, h: n.h > STYLE.barThickness ? n.h : 70, lines: [] }
      : { w: n.w > STYLE.barThickness ? n.w : 70, h: STYLE.barThickness, lines: [] },
    extent: (n) => n.joinSpec ? { l: 0, r: 8 + textWidth(joinSpecText(n), STYLE.labelSize), t: 0, b: 0 } : { l: 0, r: 0, t: 0, b: 0 },
    draw: (n) => {
      let out = `<rect ${attrs({ x: n.x - n.w / 2, y: n.y - n.h / 2, width: n.w, height: n.h, fill: '#000' })}/>`;
      if (n.joinSpec) out += text(n.x + n.w / 2 + 8, n.y, joinSpecText(n), { size: STYLE.labelSize, anchor: 'start', halo: true });
      return out;
    }
  };
  register('fork', bar);
  register('join', bar);

  // ---------- notes (comments) ----------
  function measureNote(note) {
    const lines = note.lines || wrapText(note.text || '', 170, STYLE.labelSize);
    return { lines, w: Math.max(80, maxLineWidth(lines, STYLE.labelSize) + 26), h: lines.length * 15 + 18 };
  }
  function drawNote(note) {
    const L = note.x - note.w / 2, R = note.x + note.w / 2, T = note.y - note.h / 2, B = note.y + note.h / 2, f = 10;
    const body = `<path ${attrs({ d: `M${fmt(L)} ${fmt(T)}H${fmt(R - f)}L${fmt(R)} ${fmt(T + f)}V${fmt(B)}H${fmt(L)}Z`, ...outline })}/>`;
    const fold = `<path ${attrs({ d: `M${fmt(R - f)} ${fmt(T)}V${fmt(T + f)}H${fmt(R)}`, ...line })}/>`;
    const lines = note.lines.map((l, i) => text(L + 10, T + 9 + 7.5 + i * 15, l, { size: STYLE.labelSize, anchor: 'start' })).join('');
    return body + fold + lines;
  }

  /** Measure a node in place (sets w, h, lines unless the model supplied them). */
  function measureNode(node) {
    const def = get(node.kind);
    const m = def.measure(node);
    if (!node.lines) node.lines = m.lines;
    if (!(node.w > 0)) node.w = m.w;
    if (!(node.h > 0)) node.h = m.h;
    return node;
  }

  /** Distance the drawing extends beyond the node center on each side. */
  function nodeExtent(node) {
    const def = get(node.kind);
    const own = def.extent(node);
    const pins = pinExtent(node);
    return {
      l: node.w / 2 + Math.max(own.l, pins.l),
      r: node.w / 2 + Math.max(own.r, pins.r),
      t: node.h / 2 + Math.max(own.t, pins.t),
      b: node.h / 2 + Math.max(own.b, pins.b)
    };
  }

  function drawNode(node) {
    const def = get(node.kind);
    return `<g ${attrs({ 'data-id': node.id, 'data-kind': node.kind })}>${def.draw(node)}${drawPins(node)}</g>`;
  }

  AD.STYLE = STYLE;
  AD.svg = { attrs, text, fmt, outline, line };
  AD.symbols = {
    register, get, kinds: () => [...registry.keys()],
    measureNode, nodeExtent, drawNode, pinGeometry, pinLabel, measureNote, drawNote
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
