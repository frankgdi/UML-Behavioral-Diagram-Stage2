import { computeInitialLayout } from '../sequence/layout/layoutEngine.js';
import type { SequenceRawDiagram } from '../sequence/types';
import type { DiagramProcessAlgebra } from '../shared/diagramContract';
import { canContinue, leadingGuard, type Behavior } from './behavior';
import { interaction, record, string } from './source';

const messageTypes: Record<string, string> = {
  sync: 'synchronous', synchronous: 'synchronous', async: 'asynchronous', signal: 'asynchronous',
  asynchronous: 'asynchronous', reply: 'reply', self: 'self', create: 'create',
  delete: 'destroy', destroy: 'destroy', found: 'found', lost: 'lost',
};

// Build each named definition using the existing sequence conversion and layout.
// Keep unsupported reference placeholders and preserve the original root conversion.
export function sequenceDocument(project: DiagramProcessAlgebra, body: Behavior, definitions: ReadonlyMap<string, Behavior>) {
  const root = buildSequenceDocument(project, body, definitions);
  const catalog: Record<string, ReturnType<typeof buildSequenceDocument>> = {};
  const visited = new Set<string>();
  function resolveReferences(model: ReturnType<typeof buildSequenceDocument>) {
    for (const ref of model.references ?? []) {
      const id = string(ref.targetDiagramId);
      if (!id || visited.has(id)) continue;
      visited.add(id);
      const definition = definitions.get(id);
      if (!definition) continue;
      try {
        const child = buildSequenceDocument({ ...project, name: id }, definition, definitions);
        Object.defineProperty(catalog, id, { value: child, enumerable: true });
        resolveReferences(child);
      } catch {
        // Existing conversion may not support a subordinate construct. Do not invent its layout.
      }
    }
  }
  resolveReferences(root);
  return Object.keys(catalog).length ? { ...root, interactionDefinitions: catalog } : root;
}

function buildSequenceDocument(project: DiagramProcessAlgebra, body: Behavior, definitions: ReadonlyMap<string, Behavior>) {
  const raw: SequenceRawDiagram = { diagramId: project.name, title: project.name, lifelines: [], messages: [], fragments: [], references: [] };
  const lifelines = new Map<string, { id: string; label?: string; role?: string }>();
  if (Array.isArray(project.context.participants)) {
    for (const entry of project.context.participants) {
      const participant = record(entry);
      const id = string(entry) ?? string(participant.id);
      if (id) lifelines.set(id, { id, label: string(participant.label), role: string(participant.role) });
    }
  }
  function endpoints(name: string) {
    const data = interaction(project.context, name);
    const typeName = string(data.type) ?? 'sync';
    const type = Object.hasOwn(messageTypes, typeName) ? messageTypes[typeName] : undefined;
    const sender = string(data.from) ?? string(data.sender) ?? '';
    const receiver = string(data.to) ?? string(data.receiver) ?? '';
    if (!type || (type !== 'found' && !sender) || (type !== 'lost' && !receiver)) {
      throw new Error(`Sequence Diagram requires sender and receiver information for interaction "${name}".`);
    }
    for (const id of [sender, receiver]) if (id && !lifelines.has(id)) lifelines.set(id, { id });
    return { data, type, sender, receiver };
  }
  function referenceLifelines(name: string): string[] {
    const references = record(project.context.references);
    const explicit = Object.hasOwn(references, name) ? record(references[name]).participants : undefined;
    if (Array.isArray(explicit) && explicit.length) {
      const ids = explicit.map((value) => string(value));
      if (ids.some((id) => !id || !lifelines.has(id))) throw new Error(`Unknown participant in reference "${name}".`);
      return ids as string[];
    }
    function collect(node: Behavior): string[] {
      switch (node.kind) {
        case 'action': {
          const { sender, receiver } = endpoints(node.name);
          return [sender, receiver].filter(Boolean);
        }
        case 'reference':
          return referenceLifelines(node.target);
        case 'sequence':
        case 'alternative':
        case 'parallel':
          return node.items.flatMap(collect);
        case 'region':
          return collect(node.body);
        default:
          return [];
      }
    }
    const definition = definitions.get(name);
    const ids = definition ? [...new Set(collect(definition))] : [];
    if (!ids.length) throw new Error(`Sequence Diagram requires participants for reference "${name}".`);
    return ids;
  }
  const frames = raw.fragments!;
  const refs = raw.references!;
  const pendingRefs: Record<string, unknown>[] = [];
  function visit(node: Behavior, parentId: string | null = null): void {
    switch (node.kind) {
      case 'action': {
        const { data, type, sender, receiver } = endpoints(node.name);
        const id = `message-${raw.messages.length + 1}`;
        for (const ref of pendingRefs.splice(0)) ref.beforeMessageId = id;
        raw.messages.push({
          id, interaction: node.name, sender, receiver, type,
          label: node.metadata?.behavior.name ?? data.label ?? node.metadata?.behavior.specification ?? node.name,
          guard: node.metadata?.condition?.guard ?? string(data.guard),
          side: string(data.side),
        });
        return;
      }
      case 'reference': {
        if (parentId) throw new Error('This Sequence renderer cannot place a reference inside a combined fragment.');
        const supplied = record(record(project.context.references)[node.target]);
        const ref = { id: `ref-${refs.length + 1}`, label: node.target, lifelineIds: referenceLifelines(node.target),
          // Preserve the existing converter's reserved reference row and message order.
          height: 56, ...(definitions.has(node.target) ? { targetDiagramId: node.target } : {}),
          ...(supplied.participantBindings ? { participantBindings: supplied.participantBindings } : {}),
        };
        refs.push(ref);
        pendingRefs.push(ref);
        return;
      }
      case 'continue':
      case 'terminate':
        return;
      case 'sequence': {
        // References occupy their own rows. Their ordering relative to messages is retained by the layout anchors.
        if (node.items.some((item) => item.kind === 'reference')) {
          for (const item of node.items) {
            visit(item, parentId);
            if (!canContinue(item, definitions)) break;
          }
          return;
        }
        const visited: Behavior[] = [];
        for (const item of node.items) {
          if (item.kind !== 'continue' && item.kind !== 'terminate') visited.push(item);
          if (!canContinue(item, definitions)) break;
        }
        if (visited.length > 1) frame('strict', visited, parentId);
        else if (visited[0]) visit(visited[0], parentId);
        return;
      }
      case 'region':
        frame('strict', [node.body], parentId, node.name ?? 'Region');
        return;
      case 'alternative': {
        const body = node.items.filter((item) => item.kind !== 'continue');
        if (body.length === 1 && body.length + 1 === node.items.length) frame('opt', body, parentId);
        else frame('alt', node.items, parentId);
        return;
      }
      case 'parallel':
        frame('par', node.items, parentId);
    }
  }
  function frame(type: string, items: Behavior[], parentId: string | null, headerNote?: string) {
    const id = `frame-${frames.length + 1}`;
    const frameData = { id, parentId, type, headerNote, origin: 'generated', messageIds: [] as string[], operands: [] as { messageIds: string[]; guard?: string }[] };
    frames.push(frameData);
    for (const item of items) {
      const start = raw.messages.length;
      visit(item, id);
      const messageIds = raw.messages.slice(start).map((message) => String(message.id));
      frameData.messageIds.push(...messageIds);
      frameData.operands.push({ messageIds, ...(type === 'alt' || type === 'opt' ? { guard: leadingGuard(item) } : {}) });
    }
    if (!frameData.messageIds.length) throw new Error(`A message-free ${type} frame cannot be displayed in the Sequence Diagram.`);
  }
  visit(body);
  raw.lifelines = [...lifelines.values()];
  if (!raw.lifelines.length || (!raw.messages.length && !refs.length)) {
    throw new Error('The converted process has no messages or references to render.');
  }
  return {
    ...computeInitialLayout(raw), format: 'sequence-diagram', version: 1,
    meta: { name: project.name, source: project.source, context: project.context },
  };
}
