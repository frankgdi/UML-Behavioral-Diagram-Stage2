import { parse } from "./parser.js";

const types = new Map(Object.entries({
  sync: "synchronous", async: "asynchronous", signal: "asynchronous",
  reply: "reply", create: "create", delete: "destroy", found: "found", lost: "lost",
}));

// Convert the Pretty renderer's logical input before K's initial layout runs.
export function prettyToRaw({ diagramId, algebra, model }) {
  if (!Array.isArray(model?.participants) || !model.participants.length) {
    throw new Error("Pretty input requires model.participants.");
  }
  const lifelines = model.participants.map(({ id, label }) => ({ id, label }));
  const participants = new Set(lifelines.map(line => line.id));
  if (participants.size !== lifelines.length || lifelines.some(line => !line.id || typeof line.id !== "string")) {
    throw new Error("Each participant needs a unique string ID.");
  }
  const messages = [], fragments = [], references = [];
  function visit(node, parentId = null) {
    if (node.kind === "terminal") return;
    if (node.kind === "sequence") {
      if (node.connector === "strict" || model.strictDots) {
        const operands = [];
        let cursor = node;
        while (cursor.kind === "sequence" && (cursor.connector === "strict" || model.strictDots)) {
          operands.push(cursor.items[0]);
          cursor = cursor.items[1];
        }
        if (cursor.kind !== "terminal") operands.push(cursor);
        if (operands.length > 1) visit({kind: "fragment", op: "strict", operands}, parentId);
        else visit(operands[0], parentId);
      } else node.items.forEach(item => visit(item, parentId));
      return;
    }
    if (node.kind === "message") {
      const m = model.interactions?.[node.id];
      if (!m || !types.has(m.type) || typeof m.label !== "string" ||
          (m.type === "found" ? m.from != null : !participants.has(m.from)) ||
          (m.type === "lost" ? m.to != null : !participants.has(m.to))) {
        throw new Error("Invalid interaction or endpoint: " + node.id);
      }
      messages.push({ id: "occ" + (messages.length + 1), interaction: node.id,
        sender: m.from ?? "", receiver: m.to ?? "", label: m.label, type: types.get(m.type), side: m.side });
      return;
    }
    if (node.kind === "ref") {
      const ref = model.references?.[node.name];
      if (!ref?.participants?.length || ref.participants.some(id => !participants.has(id))) {
        throw new Error("Invalid reference participants: " + node.name);
      }
      references.push({ id: "ref" + (references.length + 1), label: ref.label ?? node.name,
        lifelineIds: ref.participants, afterMessageId: messages.at(-1)?.id,
        ...(parentId ? { parentFragmentId: parentId } : {}),
        ...(typeof ref.targetDiagramId === 'string' ? { targetDiagramId: ref.targetDiagramId, height: Number.isFinite(ref.height) ? ref.height : 56 } : {}),
        ...(ref.participantBindings ? { participantBindings: ref.participantBindings } : {}) });
      return;
    }
    const frame = { id: "fragment" + (fragments.length + 1), parentId, type: node.op,
      interactions: [...(node.filter ?? [])], operands: [], messageIds: [] };
    if (frame.interactions.some(id => !Object.hasOwn(model.interactions ?? {}, id))) {
      throw new Error("Undefined interaction in " + node.op + " list.");
    }
    if (node.bounds) frame.headerNote = "(" + node.bounds + ")";
    fragments.push(frame);
    for (const [i, operand] of node.operands.entries()) {
      const start = messages.length;
      visit(operand, frame.id);
      const messageIds = messages.slice(start).map(m => m.id);
      frame.operands.push({ guard: node.guards?.[i] ?? "", messageIds });
      frame.messageIds.push(...messageIds);
    }
  }
  visit(parse(algebra));
  const activations = (model.activations ?? []).map(a => {
    if (!participants.has(a.participant) || !Number.isInteger(a.start) || !Number.isInteger(a.end) ||
        a.start < 1 || a.end < a.start || a.end > messages.length) throw new Error("Invalid activation interval.");
    return { lifeline: a.participant, startMessageId: messages[a.start-1].id,
      endMessageId: messages[a.end-1].id, level: a.depth ?? 0 };
  });
  return { diagramId: diagramId || model.title || "pretty-diagram", title: model.title,
    meta: { source: algebra, context: { participants: model.participants, interactions: model.interactions, references: model.references } },
    ...(model.interactionDefinitions ? { interactionDefinitions: model.interactionDefinitions } : {}),
    lifelines, messages, fragments, references, activations,
    notes: [...(model.notes ?? []), ...(model.constraints ?? []).map(c => ({...c, text: "{" + c.text + "}"}))] };
}
