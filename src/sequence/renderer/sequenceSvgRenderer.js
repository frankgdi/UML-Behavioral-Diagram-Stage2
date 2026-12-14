/**
 * Single unified UML 2.5.1 rendering pipeline for LayoutModel.
 *
 * Used identically by:
 *   1. Interactive SVG editor (interactive: true -> returns element handles for drag/resize/edit)
 *   2. Publication SVG export (interactive: false -> pure black-and-white UML 2.5.1 SVG)
 *   3. Headless Node.js verification tests (VirtualSvgNode)
 */

import {
  PAPER,
  SUPPORTED_FRAGMENT_OPERATORS,
  SUPPORTED_MESSAGE_TYPES,
  createSvgElement,
  createSvgRoot,
  drawActivation,
  drawCombinedFragment,
  drawDiagramFrame,
  drawLifeline,
  drawMessage,
  drawNote,
  drawReference,
  estimateTextWidth,
} from "./umlPrimitives.js";

import { displayBox, effectiveMode, fitContent, fragmentHierarchy, framePath,
  frameKey, rootPath, targetLayout, transformString, prepareNavigation, fragmentMessages } from "../editor/hierarchyState.js";

export const DEFAULT_HEADER_HEIGHT = 36;
export const DEFAULT_HEADER_MIN_WIDTH = 96;

/**
 * Resolves the effective UML message type for a message entry.
 */
export function resolveMessageType(msg) {
  if (msg?.type && SUPPORTED_MESSAGE_TYPES.has(msg.type)) {
    if (msg.type !== "found" && msg.type !== "lost" && msg.sender && msg.sender === msg.receiver) {
      return "self";
    }
    return msg.type;
  }
  if (!msg?.sender && msg?.receiver) return "found";
  if (msg?.sender && !msg?.receiver) return "lost";
  if (msg?.sender && msg.sender === msg.receiver) return "self";
  return "synchronous";
}

/**
 * Formats a message's displayed label, incorporating optional guard conditions.
 */
export function formatMessageLabel(msg) {
  const base = (msg?.label && String(msg.label).trim()) || msg?.interaction || "";
  const guard = msg?.guard && String(msg.guard).trim();
  if (!guard) return base;
  const bracketed = guard.startsWith("[") && guard.endsWith("]") ? guard : `[${guard}]`;
  return base ? `${bracketed} ${base}` : bracketed;
}

/**
 * Computes the header box width for a lifeline based on its label and stereotype role.
 */
export function computeLifelineHeaderWidth(ll) {
  if (Number.isFinite(ll?.headerWidth) && ll.headerWidth > 0) {
    return ll.headerWidth;
  }
  const displayName = ll?.label || ll?.name || ll?.id || "";
  const nameW = estimateTextWidth(displayName, 13, true) + 28;
  const stereoW =
    ll?.role && ll.role !== "participant" && ll.role !== "actor"
      ? estimateTextWidth(`«${ll.role}»`, 10.5, false) + 24
      : 0;
  return Math.max(DEFAULT_HEADER_MIN_WIDTH, nameW, stereoW);
}

/**
 * Resolves operand divider Y coordinates and guard label placements for a fragment.
 */
export function resolveFragmentOperandsGeometry(frag, messageById) {
  const x = frag.x;
  const y = frag.y;
  const width = frag.width;
  const height = frag.height;
  const minDivY = y + 28;
  const maxDivY = y + height - 14;
  const operands = Array.isArray(frag.operands) ? frag.operands : [];

  let dividers = [];
  if (Array.isArray(frag.dividers) && frag.dividers.length > 0) {
    dividers = frag.dividers
      .filter((v) => Number.isFinite(v))
      .map((v) => Math.max(minDivY, Math.min(maxDivY, v)));
  } else if (operands.length > 1) {
    for (let i = 1; i < operands.length; i += 1) {
      const op = operands[i];
      if (Number.isFinite(op?.dividerY)) {
        dividers.push(Math.max(minDivY, Math.min(maxDivY, op.dividerY)));
        continue;
      }
      // Try midpoint between previous operand's last message and current operand's first message
      const prevIds = Array.isArray(operands[i - 1]?.messageIds) ? operands[i - 1].messageIds : [];
      const currIds = Array.isArray(op?.messageIds) ? op.messageIds : [];
      const prevYs = prevIds.map((id) => messageById.get(id)?.y).filter(Number.isFinite);
      const currYs = currIds.map((id) => messageById.get(id)?.y).filter(Number.isFinite);
      if (prevYs.length > 0 && currYs.length > 0) {
        const mid = Math.round((Math.max(...prevYs) + Math.min(...currYs)) / 2);
        dividers.push(Math.max(minDivY, Math.min(maxDivY, mid)));
      } else {
        const usableH = Math.max(24, height - 28);
        const fracY = Math.round(y + 26 + (usableH * i) / operands.length);
        dividers.push(Math.max(minDivY, Math.min(maxDivY, fracY)));
      }
    }
  }

  const guards = [];
  if (operands.length > 0) {
    operands.forEach((op, idx) => {
      const text = op?.guard && String(op.guard).trim();
      if (!text) return;
      if (idx === 0) {
        guards.push({ text, x: x + 10, y: y + 39 });
      } else {
        const divY = dividers[idx - 1];
        if (Number.isFinite(divY)) {
          guards.push({ text, x: x + 10, y: divY + 16 });
        }
      }
    });
  } else if (frag.guard && String(frag.guard).trim()) {
    guards.push({ text: String(frag.guard).trim(), x: x + 10, y: y + 39 });
  }

  return { dividers, guards };
}

/**
 * Renders a LayoutModel into an existing SVG root (DOM or VirtualSvgNode)
 * and returns a map of rendered element handles for interactive wiring.
 *
 * @param {SVGSVGElement | import("./umlPrimitives.js").VirtualSvgNode} svg
 * @param {object} model - LayoutModel
 * @param {object} [options]
 * @param {boolean} [options.interactive=false]
 */
export function renderSequenceModel(svg, model, options = {}) {
  const interactive = Boolean(options.interactive);
  const doc = svg?.ownerDocument || null;

  const lifelines = Array.isArray(model?.lifelines) ? model.lifelines : [];
  const messages = Array.isArray(model?.messages) ? model.messages : [];
  const fragments = Array.isArray(model?.fragments) ? model.fragments : [];
  const references = Array.isArray(model?.references) ? model.references : [];
  const activations = Array.isArray(model?.activations) ? model.activations : [];
  const notes = Array.isArray(model?.notes) ? model.notes : [];
  const showFrame = model?.showFrame !== false;
  const title = model?.title || model?.diagramId || "SequenceDiagram";
  const nav = options.navigation || model.navigation || (model.interactionDefinitions ? prepareNavigation(model).navigation : undefined);
  const rootModel = options.rootModel || model;
  const path = options.path || rootPath(model);
  const level = options.level || 1;
  const trail = options.trail || [model.diagramId];
  const frameHandles = options.frameHandles || [];
  const hierarchy = fragmentHierarchy(model);
  const fragmentPath = chain => chain.reduce((p, f) => framePath(p, 'fragment', f.id), path);
  const fragmentMode = (chain, i) => effectiveMode(nav, fragmentPath(chain.slice(0, i + 1)), level + i);
  const compactTransform = frag => {
    const box = displayBox(frag, 'compact');
    return fitContent(frag, { x: box.x + 8, y: box.y + 24,
      width: Math.max(1, box.width - 16), height: Math.max(1, box.height - 28) }, 0.5);
  };
  function presentation(chain) {
    let opacity = 1, transforms = [];
    for (let i = 0; i < chain.length; i++) {
      const mode = fragmentMode(chain, i);
      if (mode === 'hidden' || mode === 'collapsed') return null;
      if (mode === 'faded') opacity *= 0.25;
      if (mode === 'compact') transforms.push(transformString(compactTransform(chain[i])));
    }
    return { opacity, transform: transforms.join(' ') };
  }
  function applyPresentation(node, view) {
    if (view.opacity !== 1) node.setAttribute('opacity', view.opacity);
    if (view.transform) node.setAttribute('transform', view.transform);
  }
  function registerFrame(node, frame, kind, keyPath, mode, target = null) {
    const border = node.children[0];
    if (!border) return;
    border.setAttribute('data-frame-key', frameKey(keyPath));
    node.setAttribute('data-display-mode', mode);
    frameHandles.push({ border, frame, kind, path: keyPath, mode, target, model });
  }

  const headerWidths = new Map();
  const lifelineXById = new Map();
  for (const ll of lifelines) {
    lifelineXById.set(ll.id, ll.x);
    headerWidths.set(ll.id, computeLifelineHeaderWidth(ll));
  }

  const messageById = new Map();
  const createdAtY = new Map();
  const destroyedAtY = new Map();
  let extraRightX = 0;

  for (const msg of messages) {
    messageById.set(msg.id, msg);
    const type = resolveMessageType(msg);
    if (type === "create" && msg.receiver) {
      const prev = createdAtY.get(msg.receiver);
      createdAtY.set(msg.receiver, prev === undefined ? msg.y : Math.min(prev, msg.y));
    }
    if (type === "destroy" && msg.receiver) {
      const prev = destroyedAtY.get(msg.receiver);
      destroyedAtY.set(msg.receiver, prev === undefined ? msg.y : Math.max(prev, msg.y));
    }
    if (type === "lost" && msg.sender && lifelineXById.has(msg.sender)) {
      extraRightX = Math.max(extraRightX, lifelineXById.get(msg.sender) + 140);
    }
    if (type === "self" && msg.sender && lifelineXById.has(msg.sender)) {
      extraRightX = Math.max(extraRightX, lifelineXById.get(msg.sender) + 120);
    }
  }

  // Compute canvas dimensions
  const maxX = Math.max(
    960,
    extraRightX,
    ...lifelines.map((l) => l.x + headerWidths.get(l.id) / 2 + 80),
    ...fragments.map((f) => f.x + f.width + 60),
    ...references.map((r) => r.x + r.width + 60),
    ...notes.map((n) => n.x + n.width + 60)
  );
  const maxY = Math.max(
    540,
    ...messages.map((m) => m.y + 110),
    ...fragments.map((f) => f.y + f.height + 60),
    ...references.map((r) => r.y + r.height + 60),
    ...notes.map((n) => n.y + n.height + 60)
  );

  svg.setAttribute("viewBox", `0 0 ${maxX} ${maxY}`);
  svg.setAttribute("width", String(maxX));
  svg.setAttribute("height", String(maxY));

  if ("innerHTML" in svg) {
    svg.innerHTML = "";
  } else if (Array.isArray(svg.children)) {
    svg.children.length = 0;
  }

  // Pure white paper background
  svg.appendChild(
    createSvgElement(doc, "rect", {
      x: 0,
      y: 0,
      width: maxX,
      height: maxY,
      fill: PAPER,
      stroke: "none",
      class: "dsd-canvas-bg",
    })
  );

  // 0. Outer UML sequence diagram frame (`sd <title>`)
  if (showFrame) {
    const frameLayer = createSvgElement(doc, "g", { class: "dsd-layer-frame" });
    drawDiagramFrame(frameLayer, title, {
      x: 10,
      y: 8,
      width: maxX - 20,
      height: maxY - 18,
    });
    svg.appendChild(frameLayer);
  }

  const baseHeaderY = showFrame ? 34 : 18;
  const defaultLifelineEndY = maxY - 24;

  const elements = {
    lifelines: new Map(),
    fragments: new Map(),
    references: new Map(),
    messages: new Map(),
    notes: new Map(),
    canvas: { width: maxX, height: maxY },
    frameHandles,
  };

  // 1. Lifelines (behind activations, fragments, references, and messages)
  const lifelineLayer = createSvgElement(doc, "g", { class: "dsd-layer-lifelines" });
  for (const ll of lifelines) {
    const headerW = headerWidths.get(ll.id);
    const createY = createdAtY.get(ll.id);
    const destroyY = destroyedAtY.get(ll.id);
    const headerY =
      createY !== undefined
        ? Math.max(baseHeaderY, Math.round(createY - DEFAULT_HEADER_HEIGHT / 2))
        : baseHeaderY;
    const endY = destroyY !== undefined ? destroyY : defaultLifelineEndY;

    const rendered = drawLifeline(
      lifelineLayer,
      ll,
      {
        x: ll.x,
        headerY,
        headerWidth: headerW,
        headerHeight: DEFAULT_HEADER_HEIGHT,
        endY,
      },
      { interactive }
    );
    elements.lifelines.set(ll.id, rendered);
  }
  svg.appendChild(lifelineLayer);

  // 2. Execution Specifications (Activation Bars)
  const activationLayer = createSvgElement(doc, "g", { class: "dsd-layer-activations" });
  const compactActivationLayer = createSvgElement(doc, 'g', { class: 'dsd-layer-compact-activations' });
  const resolvedActivations = [];
  for (const act of activations) {
    const x = lifelineXById.get(act.lifeline);
    if (x === undefined) continue;
    const startMsg = act.startMessageId ? messageById.get(act.startMessageId) : null;
    const endMsg = act.endMessageId ? messageById.get(act.endMessageId) : null;
    const startY = startMsg ? startMsg.y : act.startY;
    let endY = endMsg ? endMsg.y : act.endY;
    if (!Number.isFinite(startY) || !Number.isFinite(endY)) continue;
    if (startMsg && endMsg && startMsg.id === endMsg.id && resolveMessageType(startMsg) === "self") {
      endY += 28;
    }
    if (endY < startY + 16) endY = startY + 16;
    resolvedActivations.push({
      act,
      x,
      startY,
      endY,
      level: Number.isFinite(act.level) ? act.level : 0,
      width: Number.isFinite(act.width) ? act.width : 12,
    });
  }
  resolvedActivations.sort((a, b) => a.level - b.level);
  for (const item of resolvedActivations) {
    const a = item.act;
    const chain = a.parentFragmentId ? hierarchy.chain(a.parentFragmentId) :
      a.startMessageId && a.endMessageId ? hierarchy.messageChain(a.startMessageId)
        .filter(f => hierarchy.messageChain(a.endMessageId).some(g => g.id === f.id)) : [];
    const view = presentation(chain);
    if (view) applyPresentation(drawActivation(view.transform ? compactActivationLayer : activationLayer, a, item), view);
  }
  svg.appendChild(activationLayer);

  // 3. Combined Fragments (render larger outer fragments first, nested inner fragments on top)
  const fragLayer = createSvgElement(doc, "g", { class: "dsd-layer-fragments" });
  const sortedFragments = [...fragments].sort(
    (a, b) => b.width * b.height - a.width * a.height
  );
  for (const frag of sortedFragments) {
    const chain = hierarchy.chain(frag.id);
    const view = presentation(chain.slice(0, -1));
    if (!view) continue;
    const mode = fragmentMode(chain, chain.length - 1);
    const box = displayBox(frag, mode);
    const operator = SUPPORTED_FRAGMENT_OPERATORS.has(frag.type) ? frag.type : "opt";
    const isFilterFrag = operator === "ignore" || operator === "consider";
    const interactions = Array.isArray(frag.interactions) ? frag.interactions : [];
    const headerNote = isFilterFrag
      ? interactions.length > 0
        ? `{${interactions.join(", ")}}`
        : interactive
          ? "{edit...}"
          : ""
      : frag.headerNote || "";

    const { dividers, guards } = resolveFragmentOperandsGeometry(frag, messageById);
    const rendered = drawCombinedFragment(
      fragLayer,
      {
        ...frag,
        type: operator,
        ...(mode === "collapsed" ? { label: operator, operatorLabel: operator } : {}),
        headerNote,
      },
      {
        ...box,
        dividers: ['collapsed', 'hidden'].includes(mode) ? [] : dividers,
        guards: ['collapsed', 'hidden'].includes(mode) ? [] : guards,
      },
      { interactive: interactive && mode === 'expanded' && !view.transform }
    );
    applyPresentation(rendered.group, view);
    if (['collapsed', 'hidden', 'compact'].includes(mode)) rendered.group.children[0].setAttribute('fill', PAPER);
    if (mode === 'compact' || mode === 'faded') {
      for (const child of Array.from(rendered.group.children).slice(2)) {
        if (mode === 'compact') child.setAttribute('transform', transformString(compactTransform(frag)));
        else child.setAttribute('opacity', 0.25);
      }
    }
    if (mode === 'compact') {
      const localLines = createSvgElement(doc, 'g', { transform: transformString(compactTransform(frag)), 'pointer-events': 'none' });
      const participants = new Set(frag.lifelineIds || []);
      for (const id of fragmentMessages(frag)) {
        const msg = messageById.get(id);
        if (msg) { participants.add(msg.sender); participants.add(msg.receiver); }
      }
      for (const ref of references) {
        if (hierarchy.chain(ref.parentFragmentId).some(f => f.id === frag.id)) {
          for (const id of ref.lifelineIds || []) participants.add(id);
        }
      }
      for (const ll of lifelines) {
        if (!participants.has(ll.id)) continue;
        localLines.appendChild(createSvgElement(doc, 'line', { x1: ll.x, x2: ll.x, y1: frag.y + 24,
          y2: frag.y + frag.height, stroke: '#777', 'stroke-dasharray': '5 4' }));
      }
      rendered.group.insertBefore(localLines, rendered.tagGroup);
    }
    registerFrame(rendered.group, frag, 'fragment', fragmentPath(chain), mode);
    if (!view.transform && mode === 'expanded') elements.fragments.set(frag.id, rendered);
  }
  svg.appendChild(fragLayer);
  svg.appendChild(compactActivationLayer);

  // 4. Interaction References (`ref` boxes mask lifelines behind)
  const refLayer = createSvgElement(doc, "g", { class: "dsd-layer-references" });
  for (const ref of references) {
    const chain = hierarchy.chain(ref.parentFragmentId);
    const view = presentation(chain);
    if (!view) continue;
    const keyPath = framePath(fragmentPath(chain), 'ref', ref.id);
    const target = targetLayout(rootModel, nav, ref);
    const mode = effectiveMode(nav, keyPath, level + chain.length, ref.targetDiagramId && !target ? 'collapsed' : 'expanded');
    const box = displayBox(ref, mode);
    const rendered = drawReference(refLayer, ref, box, { interactive: interactive && mode === 'expanded' && !view.transform });
    applyPresentation(rendered.group, view);
    // The reference body contains a border, tab, keyword and label, in that order.
    registerFrame(rendered.bodyGroup, ref, 'ref', keyPath, mode, target);
    rendered.group.setAttribute('data-display-mode', mode);
    const label = rendered.bodyGroup.children[3];
    if (target && mode !== 'collapsed') {
      label.setAttribute('y', box.y + 16);
      if (mode !== 'hidden') {
        const local = createSvgElement(doc, 'svg', { class: 'dsd-nested-interaction',
          x: box.x + 8, y: box.y + 25, width: Math.max(1, box.width - 16), height: Math.max(1, box.height - 30),
          overflow: 'hidden' });
        if (mode === 'faded') local.setAttribute('opacity', 0.25);
        if (!trail.includes(target.diagramId) && trail.length < 40) {
          // Reuse the same renderer, including its existing lifelines and message arrows.
          const nested = renderSequenceModel(local, target, { interactive: false, navigation: nav,
            path: keyPath, level: level + chain.length + 1, trail: [...trail, target.diagramId], frameHandles, rootModel });
          const expandedScale = Math.min(1, Math.max(1, ref.width - 16) / nested.canvas.width, Math.max(1, ref.height - 30) / nested.canvas.height);
          const maxScale = mode === 'compact' ? expandedScale * 0.5 : 1;
          const w = Math.max(1, box.width - 16), h = Math.max(1, box.height - 30);
          const fit = fitContent({ x: 0, y: 0, ...nested.canvas }, { x: 0, y: 0, width: w, height: h }, maxScale);
          local.setAttribute('x', box.x + 8 + fit.x);
          local.setAttribute('y', box.y + 25 + fit.y);
          local.setAttribute('width', nested.canvas.width * fit.scale);
          local.setAttribute('height', nested.canvas.height * fit.scale);
          // Show supplied participant bindings on the actual local lifeline headers.
          for (const [childId, parentId] of Object.entries(ref.participantBindings || {})) {
            const ll = nested.lifelines.get(childId);
            const parent = lifelines.find(l => l.id === parentId);
            if (!ll || !parent) continue;
            ll.group.setAttribute('data-parent-lifeline', parentId);
            const tip = createSvgElement(doc, 'title');
            tip.textContent = `${childId} → ${parent.label || parent.id}`;
            ll.group.appendChild(tip);
            // A small annotation keeps the supplied mapping visible even in exported SVG.
            const annotation = createSvgElement(doc, 'text', { x: target.lifelines.find(l => l.id === childId).x,
              y: target.showFrame === false ? 66 : 82, 'font-size': 9, 'text-anchor': 'middle', fill: '#475569' });
            annotation.textContent = `Parent: ${parent.label || parent.id}`;
            ll.group.appendChild(annotation);
          }
          rendered.group.appendChild(local);
        } else {
          const text = createSvgElement(doc, 'text', { x: box.x + 12, y: box.y + 36, 'font-size': 11 });
          text.textContent = 'Recursive reference — open separately';
          rendered.group.appendChild(text);
        }
      }
    }
    if (!view.transform && mode === 'expanded') elements.references.set(ref.id, rendered);
  }
  svg.appendChild(refLayer);

  // 5. Messages (all 8 UML 2.5.1 arrow types)
  const msgLayer = createSvgElement(doc, "g", { class: "dsd-layer-messages" });
  for (const msg of messages) {
    const view = presentation(hierarchy.messageChain(msg.id));
    if (!view) continue;
    const type = resolveMessageType(msg);
    let fromX;
    let toX;

    if (type === "found") {
      toX = lifelineXById.get(msg.receiver);
      if (toX === undefined) continue;
      fromX = Math.max(26, toX - 88);
    } else if (type === "lost") {
      fromX = lifelineXById.get(msg.sender);
      if (fromX === undefined) continue;
      toX = fromX + 88;
    } else {
      fromX = lifelineXById.get(msg.sender);
      toX = lifelineXById.get(msg.receiver);
      if (fromX === undefined || toX === undefined) continue;
    }

    const effectiveType = fromX === toX && type !== "found" && type !== "lost" ? "self" : type;
    const targetHeaderWidth = headerWidths.get(msg.receiver) ?? DEFAULT_HEADER_MIN_WIDTH;

    const group = drawMessage(msgLayer, {
      id: msg.id,
      type: effectiveType,
      fromX,
      toX,
      y: msg.y,
      label: formatMessageLabel(msg),
      side: msg.side === "left" ? "left" : "right",
      targetHeaderWidth,
      interactive,
    });
    applyPresentation(group, view);
    if (!view.transform) elements.messages.set(msg.id, group);
  }
  svg.appendChild(msgLayer);

  // 6. UML Notes on top
  const noteLayer = createSvgElement(doc, "g", { class: "dsd-layer-notes" });
  for (const note of notes) {
    const view = presentation(hierarchy.chain(note.parentFragmentId));
    if (!view) continue;
    const group = drawNote(noteLayer, note, {
      x: note.x,
      y: note.y,
      width: note.width,
      height: note.height,
    });
    applyPresentation(group, view);
    if (!view.transform) elements.notes.set(note.id, group);
  }
  svg.appendChild(noteLayer);

  return elements;
}

/**
 * Serializes a LayoutModel to a standalone publication-grade UML 2.5.1 SVG string.
 * Works identically in browsers and headless Node.js.
 */
export function renderModelToSvgString(model) {
  const title = model?.title || model?.diagramId || "SequenceDiagram";
  const svg = createSvgRoot(960, 540, title, null);
  renderSequenceModel(svg, model, { interactive: false });
  return svg.toSvgString();
}
