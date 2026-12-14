import { describe, expect, it } from 'vitest';
import { convertDiagram } from '../../src/conversion/convertDiagram';
import { readProcessAlgebra } from '../../src/conversion/source';
import { detectDiagramKind } from '../../src/shared/diagramContract';
import { backend } from '../../src/editor/backend';
import { loadActivityLib } from '../activity/loadActivityLib.js';
import { parseImportedJson, serializeLayout } from '../../src/sequence/persistence/storage.js';
import { computeInitialLayout } from '../../src/sequence/layout/layoutEngine.js';
import { moveMessage } from '../../src/sequence/editor/editorState.js';
import sample from '../../fixtures/rs-order-conversion.smd.json';

const AD = loadActivityLib('model.js');
const project = readProcessAlgebra('GH contract', sample.meta);
const types = ['state-machine', 'activity', 'sequence'];
const directions = types.flatMap((from) => types.filter((to) => to !== from).map((to) => [from, to]));
const sourceCases = [
  ['strict order', 'System = i1 strict i2 strict i3 . C', ['i1', 'i2', 'i3']],
  ['termination stops remainder', 'System = (i1 . 0) >> (i3 . C)', ['i1']],
  ['explicit continuation', 'System = (i1 . C) >> (i3 . C)', ['i1', 'i3']],
];
// Independently reopen/render via each target editor's native persistence,
// rather than asserting solely against the converter's raw output.
function nativeRoundTrip(kind, file) {
  if (kind === 'state-machine') {
    let doc = backend.loadSavedDocument(file);
    const n = doc.nodes.find((n) => n.interaction);
    const moved = backend.moveNode(doc, n.id, n.x + 17, n.y + 23);
    const saved = backend.exportDocument(moved);
    doc = backend.loadSavedDocument(saved);
    expect(doc.nodes.find((x) => x.id === n.id)).toMatchObject({ x: n.x + 17, y: n.y + 23 });
    return JSON.parse(saved);
  }
  if (kind === 'activity') {
    const { doc } = AD.prepare(JSON.parse(file));
    const n = doc.nodes.find((n) => n.interaction);
    const x = n.x + 17,
      y = n.y + 23;
    AD.moveNode(doc, n.id, x, y);
    const saved = AD.serialize(doc);
    const restored = AD.prepare(saved);
    expect(restored.mode).toBe('restored');
    expect(restored.doc.nodes.find((x) => x.id === n.id)).toMatchObject({
      x: Math.round(x),
      y: Math.round(y),
    });
    return saved;
  }
  let { model } = parseImportedJson(file, computeInitialLayout);
  const m = model.messages[0];
  model = moveMessage(model, m.id, m.y + 23);
  expect(model.messages.find((x) => x.id === m.id).y).toBe(Math.round(m.y + 23));
  const saved = serializeLayout(model);
  const restored = parseImportedJson(saved, computeInitialLayout);
  expect(restored.source).toBe('imported-layout');
  expect(restored.model.messages).toEqual(model.messages);
  return JSON.parse(saved);
}
// The fixture cases are linear. Check their actual execution links, not
// merely the order in which the converter happened to serialize its nodes.
function checkTrace(kind, document, wanted) {
  const sequence = kind === 'sequence';
  const actions = sequence ? document.messages : document.nodes.filter((n) => n.interaction);
  expect(actions.map((n) => n.interaction)).toEqual(wanted);
  for (const [i, action] of actions.entries()) {
    const { label, from, to } = project.context.interactions[wanted[i]];
    expect(action.label).toBe(label);
    if (sequence) {
      expect(action).toMatchObject({ sender: from, receiver: to });
      if (i) expect(action.y).toBeGreaterThan(actions[i - 1].y);
    }
  }
  if (sequence) return;
  const smd = kind === 'state-machine';
  const start = document.nodes.find((n) => (smd ? n.pseudostateKind : n.type) === 'initial');
  const end = document.nodes.find((n) =>
    smd
      ? n.umlKind === 'final' || n.pseudostateKind === 'terminate'
      : ['connector', 'flowFinal'].includes(n.type),
  );
  const path = [start, ...actions, end];
  const pairs = document.edges.map((e) => (smd ? [e.source, e.target] : [e.from, e.to]));
  expect(pairs).toHaveLength(path.length - 1);
  for (let i = 1; i < path.length; i++) expect(pairs).toContainEqual([path[i - 1].id, path[i].id]);
}

describe.each(directions)('conversion integration: %s → %s', (from, to) => {
  it.each(sourceCases)('%s survives native geometry edit, export and reopen', (_label, source, wanted) => {
    const converted = convertDiagram({ ...project, source }, from, to);
    const raw = JSON.parse(converted.file);
    expect(detectDiagramKind(raw)).toBe(to);
    const saved = nativeRoundTrip(to, converted.file);
    expect(detectDiagramKind(saved)).toBe(to);
    checkTrace(to, saved, wanted);
    const recovered = readProcessAlgebra(converted.name, saved.meta);
    expect(recovered?.source).toBe(readProcessAlgebra(converted.name, raw.meta).source);
    expect(recovered?.context).toEqual(project.context);
    // A second native conversion must preserve the same observable actions.
    const back = JSON.parse(convertDiagram(recovered, to, from).file);
    checkTrace(from, back, wanted);
  });
  it('rejects unsupported object-flow conversion rather than silently dropping it', () => {
    expect(() =>
      convertDiagram(
        { ...project, context: { ...project.context, objectFlows: [{ from: 'i1', to: 'i2' }] } },
        from,
        to,
      ),
    ).toThrow(/object flow/i);
  });
  it('rejects malformed source instead of generating a misleading diagram', () => {
    expect(() => convertDiagram({ ...project, source: 'System = (i1 .' }, from, to)).toThrow();
  });
});

it('retains a converted named sequence child after a native edit, save and reopen', () => {
  const source = 'Prepare = i1 . C\nOrderPreparation = ref Prepare >> (i3 . C)';
  const converted = convertDiagram({ ...project, source }, 'state-machine', 'sequence');
  const saved = nativeRoundTrip('sequence', converted.file);
  const { model } = parseImportedJson(JSON.stringify(saved), computeInitialLayout);
  expect(model.references).toHaveLength(1);
  const ref = model.references[0];
  expect(ref.targetDiagramId).toBe('Prepare');
  expect(ref.y + ref.height).toBeLessThan(model.messages[0].y);
  checkTrace('sequence', model.interactionDefinitions[ref.targetDiagramId], ['i1']);
  checkTrace('sequence', model, ['i3']);
});
