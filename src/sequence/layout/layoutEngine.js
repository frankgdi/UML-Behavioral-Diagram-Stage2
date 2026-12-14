import {
  encloseChildren,
  getNestedTopPadding,
  hasFragmentTopGuard,
  isDirectOrContainedChild,
} from "./nesting.js";
import { DEFAULT_WEIGHTS, evaluateOrderingCost, extractFragmentLifelines } from "./cost.js";
import { optimizeLifelineOrder } from "./ordering.js";
import { estimateTextWidth, wrapTextLines } from "../renderer/umlPrimitives.js";

export { DEFAULT_WEIGHTS, evaluateOrderingCost, optimizeLifelineOrder };

export const DEFAULT_LAYOUT_CONFIG = {
  startX: 100,
  lifelineSpacing: 160,
  startY: 120,
  messageSpacing: 60,
  fragmentPaddingX: 40,
  fragmentPaddingTop: 50,
  fragmentGuardPaddingTop: 64,
  fragmentPaddingBottom: 24,
  nestedStep: 12,
  exhaustiveLimit: 7,
  weights: DEFAULT_WEIGHTS,
};

function normalizeLifelines(rawLifelines = []) {
  return rawLifelines.map((entry) =>
    typeof entry === "string"
      ? { id: entry }
      : {
          id: entry.id,
          ...(entry.label !== undefined ? { label: entry.label } : {}),
          ...(entry.role !== undefined ? { role: entry.role } : {}),
          ...(entry.headerWidth !== undefined ? { headerWidth: entry.headerWidth } : {}),
        }
  );
}


function estimateLifelineHeaderWidth(ll) {
  if (Number.isFinite(ll?.headerWidth) && ll.headerWidth > 0) {
    return ll.headerWidth;
  }
  const displayName = ll?.label || ll?.name || ll?.id || "";
  const nameW = estimateTextWidth(displayName, 13, true) + 28;
  const stereoW =
    ll?.role && ll.role !== "participant" && ll.role !== "actor"
      ? estimateTextWidth(`«${ll.role}»`, 10.5, false) + 24
      : 0;
  return Math.max(96, nameW, stereoW);
}

function formatRawMessageLabel(msg) {
  const base = (msg?.label && String(msg.label).trim()) || msg?.interaction || "";
  const guard = msg?.guard && String(msg.guard).trim();
  if (!guard) return base;
  const bracketed = guard.startsWith("[") && guard.endsWith("]") ? guard : `[${guard}]`;
  return base ? `${bracketed} ${base}` : bracketed;
}

function isSelfRawMessage(msg) {
  return msg?.type === "self" || Boolean(msg?.sender && msg.sender === msg.receiver);
}

function estimateMessageTopExtra(msg, xByLifelineId) {
  const label = formatRawMessageLabel(msg);
  if (!label) return 0;
  if (isSelfRawMessage(msg)) {
    const lines = wrapTextLines(label, 34);
    return Math.max(0, lines.length - 1) * 16;
  }
  const fromX = msg?.sender ? xByLifelineId.get(msg.sender) : undefined;
  const toX = msg?.receiver ? xByLifelineId.get(msg.receiver) : undefined;
  const spanWidth =
    fromX !== undefined && toX !== undefined ? Math.max(80, Math.abs(toX - fromX)) : 88;
  const maxChars = Math.max(18, Math.min(52, Math.floor(spanWidth / 6.5)));
  const lines = wrapTextLines(label, maxChars);
  return Math.max(0, lines.length - 1) * 16;
}

function buildFragmentContainmentTree(rawFragments) {
  const generatedEntries = [];
  rawFragments.forEach((frag, idx) => {
    if (frag?.origin === "user") return;
    generatedEntries.push({
      idx,
      frag,
      msgSet: new Set(Array.isArray(frag.messageIds) ? frag.messageIds : []),
    });
  });

  const entryById = new Map(generatedEntries.map((e) => [e.frag.id, e]));
  const parentOf = new Map();

  for (const inner of generatedEntries) {
    if (Object.hasOwn(inner.frag, "parentId")) {
      const parentEntry = inner.frag.parentId ? entryById.get(inner.frag.parentId) : null;
      if (parentEntry && parentEntry.idx !== inner.idx) {
        parentOf.set(inner.idx, parentEntry.idx);
      }
      continue;
    }

    let bestParent = null;
    let bestSize = Infinity;
    for (const outer of generatedEntries) {
      if (outer.idx === inner.idx) continue;
      if (!isDirectOrContainedChild(outer.frag, inner.frag, outer.msgSet, inner.msgSet)) continue;
      if (outer.msgSet.size < bestSize) {
        bestSize = outer.msgSet.size;
        bestParent = outer.idx;
      }
    }
    if (bestParent !== null) {
      parentOf.set(inner.idx, bestParent);
    }
  }

  return { generatedEntries, parentOf };
}

/**
 * Computes initial coordinates for lifelines, messages, and combined fragments
 * from a logical sequence diagram description without mutating the input.
 *
 * @param {object} rawDiagram
 * @param {object} [userConfig]
 * @returns {object} LayoutModel
 */
export function computeInitialLayout(rawDiagram, userConfig = {}) {
  const config = {
    ...DEFAULT_LAYOUT_CONFIG,
    ...userConfig,
    weights: { ...DEFAULT_LAYOUT_CONFIG.weights, ...(userConfig.weights || {}) },
  };

  const normalizedLifelines = normalizeLifelines(rawDiagram?.lifelines || []);
  const lifelineById = new Map(normalizedLifelines.map((l) => [l.id, l]));
  const lifelineIds = normalizedLifelines.map((l) => l.id);

  const rawMessages = Array.isArray(rawDiagram?.messages) ? rawDiagram.messages : [];
  const rawFragments = Array.isArray(rawDiagram?.fragments) ? rawDiagram.fragments.map(f =>
    !Object.hasOwn(f, 'parentId') && Object.hasOwn(f, 'parentFragmentId') ? { ...f, parentId: f.parentFragmentId } : f) : [];

  if (userConfig.startX === undefined && rawMessages.some((m) => m.type === "found" || (!m.sender && m.receiver))) {
    config.startX = Math.max(config.startX, 145);
  }

  // 1. Optimize lifeline ordering
  const { order, cost, method } = optimizeLifelineOrder(lifelineIds, rawMessages, rawFragments, {
    exhaustiveLimit: config.exhaustiveLimit,
    weights: config.weights,
  });

  // 2. Assign X coordinates to lifelines (respecting header widths to avoid adjacent box overlap)
  const xByLifelineId = new Map();
  let prevX = 0;
  let prevHalfW = 0;
  const lifelines = order.map((id, idx) => {
    const meta = lifelineById.get(id) || { id };
    const halfW = estimateLifelineHeaderWidth(meta) / 2;
    const x =
      idx === 0
        ? Math.max(config.startX, Math.ceil(halfW + 32))
        : prevX + Math.max(config.lifelineSpacing, Math.ceil(prevHalfW + halfW + 28));
    prevX = x;
    prevHalfW = halfW;
    xByLifelineId.set(id, x);
    return {
      ...meta,
      x,
    };
  });

  // 3. Assign Y coordinates to message occurrences
  const rawMessageById = new Map(rawMessages.map((m) => [m.id, m]));
  const { generatedEntries, parentOf } = buildFragmentContainmentTree(rawFragments);

  const containingFragsByMsgId = new Map();
  for (const msg of rawMessages) {
    const set = new Set();
    for (const entry of generatedEntries) {
      if (entry.msgSet.has(msg.id)) set.add(entry.idx);
    }
    containingFragsByMsgId.set(msg.id, set);
  }

  function computeOpeningTopSpace(openingIndices, firstMsgExtra) {
    if (openingIndices.size === 0) return 0;
    let maxTop = 0;
    for (const idx of openingIndices) {
      const frag = rawFragments[idx];
      let space =
        (hasFragmentTopGuard(frag) ? config.fragmentGuardPaddingTop : config.fragmentPaddingTop) +
        firstMsgExtra;
      let cursor = parentOf.get(idx);
      const visited = new Set([idx]);
      while (cursor !== undefined && !visited.has(cursor)) {
        visited.add(cursor);
        if (openingIndices.has(cursor)) {
          space += getNestedTopPadding(rawFragments[cursor], config.nestedStep);
        }
        cursor = parentOf.get(cursor);
      }
      if (space > maxTop) maxTop = space;
    }
    return maxTop;
  }

  function computeClosingBottomSpace(closingIndices, prevIsSelf) {
    if (closingIndices.size === 0) return 0;
    let maxBottom = 0;
    for (const idx of closingIndices) {
      let space = (prevIsSelf ? 28 : 0) + config.fragmentPaddingBottom;
      let cursor = parentOf.get(idx);
      const visited = new Set([idx]);
      while (cursor !== undefined && !visited.has(cursor)) {
        visited.add(cursor);
        if (closingIndices.has(cursor)) {
          space += config.nestedStep;
        }
        cursor = parentOf.get(cursor);
      }
      if (space > maxBottom) maxBottom = space;
    }
    return maxBottom;
  }

  function findCrossedOperandInfo(prevId, msgId) {
    let crossed = false;
    let hasGuard = false;
    for (const { frag } of generatedEntries) {
      const operands = Array.isArray(frag.operands) ? frag.operands : null;
      if (!operands || operands.length < 2) continue;
      let prevOp = -1;
      let currOp = -1;
      for (let i = 0; i < operands.length; i += 1) {
        const ids = Array.isArray(operands[i]?.messageIds) ? operands[i].messageIds : [];
        if (ids.includes(prevId)) prevOp = i;
        if (ids.includes(msgId)) currOp = i;
      }
      if (prevOp !== -1 && currOp !== -1 && prevOp !== currOp) {
        crossed = true;
        if (operands[currOp]?.guard && String(operands[currOp].guard).trim()) {
          hasGuard = true;
        }
      }
    }
    return { crossed, hasGuard };
  }

  const showFrame = rawDiagram?.showFrame !== false;
  const hasActor = normalizedLifelines.some((l) => l.role === "actor");
  const headerBottom = (showFrame ? 34 : 18) + 36 + (hasActor ? 16 : 0);

  const messageById = new Map();
  const rawReferences = Array.isArray(rawDiagram?.references) ? rawDiagram.references : [];
  const referencesBefore = new Map();
  const referenceRowHeight = 76;
  for (const reference of rawReferences) {
    if (!reference.beforeMessageId) continue;
    const upcoming = referencesBefore.get(reference.beforeMessageId) || [];
    upcoming.push(reference);
    referencesBefore.set(reference.beforeMessageId, upcoming);
  }
  const referenceY = new Map();
  let curY = config.startY;
  if (rawMessages.length > 0) {
    const firstMsg = rawMessages[0];
    const firstExtra = estimateMessageTopExtra(firstMsg, xByLifelineId);
    const firstOpening = containingFragsByMsgId.get(firstMsg.id) || new Set();
    const firstOpeningTop = computeOpeningTopSpace(firstOpening, firstExtra);
    curY = Math.max(config.startY, headerBottom + 18 + Math.max(firstOpeningTop, 22 + firstExtra));
  }

  const messages = rawMessages.map((msg, idx) => {
    if (idx > 0) {
      const prev = rawMessages[idx - 1];
      const prevIsSelf = isSelfRawMessage(prev);
      const msgTopExtra = estimateMessageTopExtra(msg, xByLifelineId);
      const baseStep = Math.max(
        prevIsSelf ? Math.max(config.messageSpacing, 78) : config.messageSpacing,
        config.messageSpacing + msgTopExtra
      );

      const prevSet = containingFragsByMsgId.get(prev.id) || new Set();
      const currSet = containingFragsByMsgId.get(msg.id) || new Set();
      const closingIndices = new Set([...prevSet].filter((fIdx) => !currSet.has(fIdx)));
      const openingIndices = new Set([...currSet].filter((fIdx) => !prevSet.has(fIdx)));

      const closingSpace = computeClosingBottomSpace(closingIndices, prevIsSelf);
      const openingSpace = computeOpeningTopSpace(openingIndices, msgTopExtra);
      const { crossed, hasGuard } = findCrossedOperandInfo(prev.id, msg.id);

      let step = baseStep;
      if (closingSpace > 0 || openingSpace > 0 || crossed) {
        const prevClearance = Math.max(prevIsSelf ? 38 : 16, closingSpace);
        const dividerSpace = crossed ? (hasGuard ? 36 : 18) : 0;
        const gap =
          closingSpace > 0 && openingSpace > 0 && !crossed
            ? 16
            : (closingSpace > 0 || openingSpace > 0) && !crossed
              ? 12
              : 0;
        const nextClearance =
          openingSpace > 0 ? openingSpace : crossed ? 26 + msgTopExtra : 22 + msgTopExtra;
        step = Math.max(baseStep, prevClearance + dividerSpace + gap + nextClearance);
      }
      curY += step;
    }
    const before = referencesBefore.get(msg.id) || [];
    if (before.length) {
      const opening = containingFragsByMsgId.get(msg.id) || new Set();
      const topSpace = Math.max(24, computeOpeningTopSpace(opening, estimateMessageTopExtra(msg, xByLifelineId)));
      const firstReferenceY = curY - topSpace;
      before.forEach((ref, index) => referenceY.set(ref, firstReferenceY + index * referenceRowHeight));
      curY += before.length * referenceRowHeight;
    }
    const positioned = {
      id: msg.id,
      interaction: msg.interaction,
      sender: msg.sender ?? "",
      receiver: msg.receiver ?? "",
      y: curY,
      ...(msg.type !== undefined ? { type: msg.type } : {}),
      ...(msg.label !== undefined ? { label: msg.label } : {}),
      ...(msg.guard !== undefined ? { guard: msg.guard } : {}),
      ...(msg.side !== undefined ? { side: msg.side } : {}),
    };
    messageById.set(positioned.id, positioned);
    return positioned;
  });

  // 4. Compute initial bounding boxes for combined fragments

  const boxByFragIndex = rawFragments.map((frag) => {
    const participantIds = extractFragmentLifelines(frag, messageById);
    const xs = [];
    for (const id of participantIds) {
      const x = xByLifelineId.get(id);
      if (x !== undefined) xs.push(x);
    }

    const minX = xs.length > 0 ? Math.min(...xs) : config.startX;
    const maxX = xs.length > 0 ? Math.max(...xs) : minX;

    const ys = [];
    let topMsg = null;
    let bottomMsg = null;
    if (Array.isArray(frag.messageIds)) {
      for (const msgId of frag.messageIds) {
        const msg = messageById.get(msgId);
        if (msg) {
          ys.push(msg.y);
          if (!topMsg || msg.y < topMsg.y) topMsg = msg;
          if (!bottomMsg || msg.y > bottomMsg.y) bottomMsg = msg;
        }
      }
    }

    const minY = ys.length > 0 ? Math.min(...ys) : config.startY;
    const maxY = ys.length > 0 ? Math.max(...ys) : minY;

    const topMsgExtra = topMsg ? estimateMessageTopExtra(rawMessageById.get(topMsg.id) || topMsg, xByLifelineId) : 0;
    const bottomSelfExtra = bottomMsg && isSelfRawMessage(bottomMsg) ? 28 : 0;
    const hasGuardAtTop = hasFragmentTopGuard(frag);
    const padTop =
      (hasGuardAtTop ? Math.max(config.fragmentGuardPaddingTop, 64) : config.fragmentPaddingTop) +
      topMsgExtra;

    const x = minX - config.fragmentPaddingX;
    const y = minY - padTop;
    const width = Math.max(maxX - minX, 0) + config.fragmentPaddingX * 2;
    const height = Math.max(maxY - minY, 0) + padTop + config.fragmentPaddingBottom + bottomSelfExtra;

    return {
      left: x,
      top: y,
      right: x + width,
      bottom: y + height,
    };
  });

  const fragments = rawFragments.map((frag, idx) => {
    const box = boxByFragIndex[idx];
    const width = box.right - box.left;
    const height = box.bottom - box.top;
    const operands = Array.isArray(frag.operands)
      ? frag.operands.map((op) => ({
          ...(op.guard !== undefined ? { guard: op.guard } : {}),
          ...(Array.isArray(op.messageIds) ? { messageIds: [...op.messageIds] } : {}),
          ...(Number.isFinite(op.dividerY) ? { dividerY: op.dividerY } : {}),
        }))
      : undefined;

    const dividers = Array.isArray(frag.dividers) ? [...frag.dividers] : undefined;

    return {
      id: frag.id,
      ...(Object.hasOwn(frag, "parentId") ? { parentId: frag.parentId } : Object.hasOwn(frag, "parentFragmentId") ? { parentId: frag.parentFragmentId } : {}),
      ...(Object.hasOwn(frag, "parentFragmentId") ? { parentFragmentId: frag.parentFragmentId } : {}),
      type: frag.type,
      origin: frag.origin || "generated",
      x: box.left,
      y: box.top,
      width,
      height,
      messageIds: Array.isArray(frag.messageIds) ? [...frag.messageIds] : [],
      interactions: Array.isArray(frag.interactions) ? [...frag.interactions] : [],
      ...(Array.isArray(frag.lifelineIds) && frag.lifelineIds.length > 0
        ? { lifelineIds: [...frag.lifelineIds] }
        : {}),
      ...(frag.label !== undefined ? { label: frag.label } : {}),
      ...(frag.guard !== undefined ? { guard: frag.guard } : {}),
      ...(frag.headerNote !== undefined ? { headerNote: frag.headerNote } : {}),
      ...(operands ? { operands } : {}),
      ...(dividers ? { dividers } : {}),
    };
  });

  encloseChildren(fragments, config.nestedStep);

  // Compute operand dividers after nested enclosure so inner child frames are never bisected
  for (let fragIdx = 0; fragIdx < fragments.length; fragIdx += 1) {
    const frag = fragments[fragIdx];
    const rawFrag = rawFragments[fragIdx];
    if (Array.isArray(rawFrag?.dividers)) continue;
    const operands = Array.isArray(frag.operands) ? frag.operands : [];
    if (operands.length < 2) continue;

    const minDivY = frag.y + 28;
    const maxDivY = frag.y + frag.height - 14;
    const directChildren = [];
    parentOf.forEach((pIdx, childIdx) => {
      if (pIdx === fragIdx && fragments[childIdx]) {
        directChildren.push(fragments[childIdx]);
      }
    });

    frag.dividers = [];
    for (let i = 1; i < operands.length; i += 1) {
      if (Number.isFinite(operands[i].dividerY)) {
        frag.dividers.push(Math.max(minDivY, Math.min(maxDivY, operands[i].dividerY)));
        continue;
      }

      const prevSet = new Set(Array.isArray(operands[i - 1].messageIds) ? operands[i - 1].messageIds : []);
      const currSet = new Set(Array.isArray(operands[i].messageIds) ? operands[i].messageIds : []);

      const prevBounds = [];
      for (const id of prevSet) {
        const m = messageById.get(id);
        if (m) prevBounds.push(m.y + (isSelfRawMessage(m) ? 28 : 0));
      }
      for (const child of directChildren) {
        const cIds = Array.isArray(child.messageIds) ? child.messageIds : [];
        if (cIds.length > 0 && cIds.every((id) => prevSet.has(id))) {
          prevBounds.push(child.y + child.height);
        }
      }

      const currBounds = [];
      for (const id of currSet) {
        const m = messageById.get(id);
        if (m) {
          const extra = estimateMessageTopExtra(rawMessageById.get(id) || m, xByLifelineId);
          currBounds.push(m.y - 22 - extra);
        }
      }
      for (const child of directChildren) {
        const cIds = Array.isArray(child.messageIds) ? child.messageIds : [];
        if (cIds.length > 0 && cIds.every((id) => currSet.has(id))) {
          currBounds.push(child.y);
        }
      }

      if (prevBounds.length > 0 && currBounds.length > 0) {
        const prevMaxY = Math.max(...prevBounds);
        const currMinY = Math.min(...currBounds);
        const hasOpGuard = Boolean(operands[i].guard && String(operands[i].guard).trim());
        let divY;
        if (hasOpGuard) {
          const ideal = Math.round((prevMaxY + (currMinY - 18)) / 2);
          divY = Math.max(prevMaxY + 8, Math.min(currMinY - 22, ideal));
          if (divY > currMinY - 22) {
            divY = Math.round((prevMaxY + currMinY) / 2);
          }
        } else {
          divY = Math.round((prevMaxY + currMinY) / 2);
        }
        frag.dividers.push(Math.max(minDivY, Math.min(maxDivY, divY)));
      } else {
        frag.dividers.push(
          Math.max(minDivY, Math.min(maxDivY, Math.round(frag.y + 26 + ((frag.height - 28) * i) / operands.length)))
        );
      }
    }
  }

  // 6. Optional UML Interaction References (`ref`)
  const lastMsgY = messages.length > 0 ? messages[messages.length - 1].y : config.startY;
  const references = rawReferences.map((ref, idx) => {
    const refLifelines =
      Array.isArray(ref.lifelineIds) && ref.lifelineIds.length > 0
        ? ref.lifelineIds
        : lifelineIds;
    const xs = refLifelines.map((id) => xByLifelineId.get(id)).filter(Number.isFinite);
    const minX = xs.length > 0 ? Math.min(...xs) : config.startX;
    const maxX = xs.length > 0 ? Math.max(...xs) : minX + 160;
    const afterMsg = ref.afterMessageId ? messageById.get(ref.afterMessageId) : null;
      const y = Number.isFinite(ref.y)
      ? ref.y
        : referenceY.has(ref)
          ? referenceY.get(ref)
          : afterMsg
        ? afterMsg.y + 24
        : lastMsgY + 34 + idx * 70;
    return {
      id: ref.id || `ref_${idx + 1}`,
      label: ref.label || ref.target || ref.targetDiagramId || "InteractionUse",
      ...(ref.targetDiagramId !== undefined ? { targetDiagramId: ref.targetDiagramId } : {}),
      ...(ref.parentFragmentId !== undefined ? { parentFragmentId: ref.parentFragmentId } : {}),
      ...(ref.participantBindings !== undefined ? { participantBindings: JSON.parse(JSON.stringify(ref.participantBindings)) } : {}),
      x: Number.isFinite(ref.x) ? ref.x : Math.max(20, minX - config.fragmentPaddingX),
      y,
      width: Number.isFinite(ref.width)
        ? ref.width
        : Math.max(160, maxX - minX + config.fragmentPaddingX * 2),
      height: Number.isFinite(ref.height) ? ref.height : ref.targetDiagramId ? 580 : 56,
      ...(Array.isArray(ref.lifelineIds) ? { lifelineIds: [...ref.lifelineIds] } : {}),
    };
  });

  // 7. Optional explicit Activations & Notes
  const activations = Array.isArray(rawDiagram?.activations)
    ? rawDiagram.activations.map((a, idx) => ({
        id: a.id || `act_${idx + 1}`,
        lifeline: a.lifeline,
        ...(a.parentFragmentId !== undefined ? { parentFragmentId: a.parentFragmentId } : {}),
        ...(a.startMessageId !== undefined ? { startMessageId: a.startMessageId } : {}),
        ...(a.endMessageId !== undefined ? { endMessageId: a.endMessageId } : {}),
        ...(Number.isFinite(a.startY) ? { startY: a.startY } : {}),
        ...(Number.isFinite(a.endY) ? { endY: a.endY } : {}),
        level: Number.isFinite(a.level) ? a.level : 0,
      }))
    : [];

  const notes = Array.isArray(rawDiagram?.notes)
    ? rawDiagram.notes.map((n, idx) => {
        const targetX = n.targetLifeline ? xByLifelineId.get(n.targetLifeline) : undefined;
        const afterMsg = n.afterMessageId ? messageById.get(n.afterMessageId) : null;
        return {
          id: n.id || `note_${idx + 1}`,
          text: n.text || "",
          ...(n.parentFragmentId !== undefined ? { parentFragmentId: n.parentFragmentId } : {}),
          x: Number.isFinite(n.x)
            ? n.x
            : targetX !== undefined
              ? targetX + 18
              : config.startX,
          y: Number.isFinite(n.y)
            ? n.y
            : afterMsg
              ? afterMsg.y + 18
              : lastMsgY + 34 + idx * 60,
          width: Number.isFinite(n.width) ? n.width : 170,
          height: Number.isFinite(n.height) ? n.height : 52,
          ...(n.targetLifeline ? { targetLifeline: n.targetLifeline } : {}),
        };
      })
    : [];

  return {
    diagramId: rawDiagram?.diagramId || "untitled",
    ...(rawDiagram?.interactionDefinitions ? { interactionDefinitions: JSON.parse(JSON.stringify(rawDiagram.interactionDefinitions)) } : {}),
    ...(rawDiagram?.meta !== undefined ? { meta: rawDiagram.meta } : {}),
    ...(rawDiagram?.title !== undefined ? { title: rawDiagram.title } : {}),
    ...(rawDiagram?.showFrame !== undefined ? { showFrame: rawDiagram.showFrame } : {}),
    lifelines,
    messages,
    fragments,
    ...(references.length > 0 ? { references } : {}),
    ...(activations.length > 0 ? { activations } : {}),
    ...(notes.length > 0 ? { notes } : {}),
    layoutMeta: {
      orderingMethod: method,
      cost,
    },
  };
}
