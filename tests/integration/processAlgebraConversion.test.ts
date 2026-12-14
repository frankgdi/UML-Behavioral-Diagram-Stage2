import { describe, expect, it } from 'vitest';
import sample from '../../fixtures/rs-order-conversion.smd.json';
import { convertDiagram, type ConvertibleDiagramKind, type DiagramConversion } from '../../src/conversion/convertDiagram';
import { backend } from '../../src/editor/backend';
import { formatTransitionLabel } from '../../src/editor/umlGeometry';
import { loadActivityLib } from '../activity/loadActivityLib.js';
import { readProcessAlgebra } from '../../src/conversion/source';
import { detectDiagramKind } from '../../src/shared/diagramContract';
import { parseImportedJson, serializeLayout } from '../../src/sequence/persistence/storage.js';
import { computeInitialLayout } from '../../src/sequence/layout/layoutEngine.js';

const project = readProcessAlgebra('Order preparation', sample.meta)!;
const kinds: ConvertibleDiagramKind[] = ['state-machine', 'sequence', 'activity'];
const directions = kinds.flatMap((from) => kinds.filter((to) => to !== from).map((to) => [from, to] as const));
const sourceFor = (kind: ConvertibleDiagramKind) => kind === 'activity'
  ? { ...project, source: 'OrderPreparation = fork(i1 . C, i2 . C) >> join >> (i3 . C)' } : project;

type DiagramInteractions = { interaction?: string }[];
function interactions(document: { nodes?: DiagramInteractions; messages?: DiagramInteractions }, target: ConvertibleDiagramKind): string[] {
  const entries = (target === 'sequence' ? document.messages : document.nodes) ?? [];
  return entries.flatMap(({ interaction }) => interaction === undefined ? [] : [interaction]);
}

const guarded = 'System = (((guard[ok], -, behavior[i1]) . C) alt ((guard[retry], -, behavior[i2]) . C)) >> (i3 . C)';
const optional = 'System = (((guard[ok], -, behavior[i1]) . C) alt C) >> (i3 . C)';
const namedReference = 'Prepare = i1 . C\nSystem = ref Prepare >> (i3 . C)';
const hierarchy = 'System = (["Review"]: (["Check"]: i1 . C)) >> (i3 . C)';

function reopenSource(conversion: DiagramConversion) {
  let saved;
  if (conversion.kind === 'state-machine') {
    saved = JSON.parse(backend.exportDocument(backend.loadSavedDocument(conversion.file)));
  } else if (conversion.kind === 'sequence') {
    const { model } = parseImportedJson(conversion.file, computeInitialLayout);
    saved = JSON.parse(serializeLayout(model));
  } else {
    const activity = loadActivityLib('model.js');
    saved = activity.serialize(activity.prepare(JSON.parse(conversion.file)).doc);
  }
  const source = readProcessAlgebra(conversion.name, saved.meta);
  expect(source).not.toBeNull();
  return source!;
}

describe('Process Algebra in the unified workspace', () => {
  it.each(directions)('renders strict order, choices, references, hierarchy and termination from %s to %s', (from, to) => {
    const render = (source: string) => JSON.parse(convertDiagram({ ...project, source }, from, to).file);
    const strict = render('System = i1 strict i2 strict i3 . C');
    expect(interactions(strict, to)).toEqual(['i1', 'i2', 'i3']);

    const referenced = render(namedReference);
    if (to === 'sequence') expect(referenced.references).toContainEqual(expect.objectContaining({ label: 'Prepare' }));
    else expect(referenced.nodes).toContainEqual(expect.objectContaining({ label: 'Prepare' }));
    expect(interactions(referenced, to)).not.toContain('i1');

    const nested = render(hierarchy);
    const groups = to === 'sequence' ? nested.fragments.map(({ headerNote }: { headerNote?: string }) => headerNote)
      : nested.regions.map(({ label }: { label?: string }) => label);
    expect(groups).toEqual(expect.arrayContaining(['Review', 'Check']));
    expect(interactions(render('System = (i1 . C) >> (i3 . C)'), to)).toEqual(['i1', 'i3']);
    expect(interactions(render('System = (i1 . 0) >> (i3 . C)'), to)).toEqual(['i1']);
  });

  it.each(directions)('preserves both guarded branches and the optional bypass from %s to %s', (from, to) => {
    const choice = JSON.parse(convertDiagram({ ...project, source: guarded }, from, to).file);
    const bypass = JSON.parse(convertDiagram({ ...project, source: optional }, from, to).file);
    expect(interactions(choice, to)).toEqual(['i1', 'i2', 'i3']);
    expect(interactions(bypass, to)).toEqual(['i1', 'i3']);

    if (to === 'sequence') {
      const [first, second, tail] = choice.messages;
      const alt = choice.fragments.find(({ type }: { type: string }) => type === 'alt');
      expect(alt.operands).toEqual([
        expect.objectContaining({ guard: 'ok', messageIds: [first.id] }),
        expect.objectContaining({ guard: 'retry', messageIds: [second.id] }),
      ]);
      expect(alt.messageIds).not.toContain(tail.id);
      const opt = bypass.fragments.find(({ type }: { type: string }) => type === 'opt');
      expect(opt.operands).toEqual([
        expect.objectContaining({ guard: 'ok', messageIds: [bypass.messages[0].id] }),
      ]);
      expect(opt.messageIds).not.toContain(bypass.messages[1].id);
    } else {
      const endpoints = to === 'activity' ? ['from', 'to'] : ['source', 'target'];
      const [start, end] = endpoints;
      const fork: Record<string, string> = to === 'activity' ? { type: 'decision' } : { pseudostateKind: 'choice' };
      const join: Record<string, string> = to === 'activity' ? { type: 'merge' } : { pseudostateKind: 'junction' };
      const nodeId = (document: typeof choice, fields: Record<string, string>) =>
        document.nodes.find((node: Record<string, unknown>) => Object.entries(fields).every(([key, value]) => node[key] === value)).id;

      for (const [document, branches] of [[choice, [['i1', 'ok'], ['i2', 'retry']]], [bypass, [['i1', 'ok']]]] as const) {
        const decision = nodeId(document, fork);
        const merge = nodeId(document, join);
        for (const [name, guard] of branches) {
          const target = nodeId(document, { interaction: name });
          expect(document.edges).toContainEqual(expect.objectContaining({ [start]: decision, [end]: target, guard }));
          expect(document.edges).toContainEqual(expect.objectContaining({ [start]: target, [end]: merge }));
        }
        expect(document.edges).toContainEqual(expect.objectContaining({ [start]: merge, [end]: nodeId(document, { interaction: 'i3' }) }));
      }
      const skip = bypass.edges.find((edge: Record<string, unknown>) => edge[start] === nodeId(bypass, fork) && edge[end] === nodeId(bypass, join));
      expect(skip).toBeDefined();
      expect(skip.guard).toBeUndefined();
    }
  });

  const roundTripCases = [
    ['strict sequence', 'System = i1 strict i2 strict i3 . C'],
    ['guarded alternative', guarded],
    ['optional behavior', optional],
    ['named reference', namedReference],
    ['nested regions', hierarchy],
  ] as const;
  const roundTripPaths = [['state-machine', 'activity'], ['sequence', 'state-machine']] as const;
  it.each(roundTripCases.flatMap(([label, source]) => roundTripPaths.map(([from, via]) => [label, from, via, source] as const)))(
    'round-trips %s through %s → %s and back using native persistence', (_label, from, via, source) => {
      const start = convertDiagram({ ...project, source }, via, from);
      const middle = convertDiagram(reopenSource(start), from, via);
      const result = convertDiagram(reopenSource(middle), via, from);
      expect(JSON.parse(result.file)).toEqual(JSON.parse(start.file));
    },
  );

  it.each([['state-machine', 'activity'], ['sequence', 'state-machine']] as const)(
    'round-trips a parallel document through %s and %s', (from, via) => {
      const first = convertDiagram(project, from, via);
      const middle = readProcessAlgebra(project.name, JSON.parse(first.file).meta)!;
      const result = JSON.parse(convertDiagram(middle, via, from).file);
      expect(interactions(result, from)).toEqual(['i1', 'i2', 'i3']);
      expect(result.meta.source).toBe(project.source);
    },
  );
  it.each(directions)('converts %s to the native %s document', (from, to) => {
    const converted = convertDiagram(sourceFor(from), from, to);
    const document = JSON.parse(converted.file);
    expect(detectDiagramKind(document)).toBe(to);
    expect(readProcessAlgebra(converted.name, document.meta)?.source).toContain('OrderPreparation = ');
    if (to === 'activity') {
      expect(document.nodes.map((node: { type: string }) => node.type)).toEqual(['initial', 'fork', 'action', 'action', 'join', 'action', 'connector']);
      expect(document.nodes.filter((node: { interaction: string }) => node.interaction === 'i3')).toHaveLength(1);
    } else if (to === 'state-machine') {
      expect(document.layoutApplied).toBe(true);
      expect(document.regions.filter((region: { role: string }) => region.role === 'orthogonal-region')).toHaveLength(2);
      expect(document.nodes.filter(({ umlKind }: { umlKind: string }) => umlKind === 'state')).toHaveLength(3);
      expect(document.nodes.filter(({ pseudostateKind }: { pseudostateKind?: string }) => pseudostateKind === 'initial')).toHaveLength(3);
      expect(backend.validateUmlDocument(document)).toEqual([]);
      expect(document.nodes.filter((node: { interaction: string }) => node.interaction === 'i3')).toHaveLength(1);
    } else {
      const { model } = parseImportedJson(converted.file, computeInitialLayout);
      expect(model.messages.map(({ interaction }) => interaction)).toEqual(['i1', 'i2', 'i3']);
      expect(model.fragments.find(({ type }) => type === 'par')?.operands).toHaveLength(2);
    }
  });

  it('Test 7: preserves the guard and wrapper through SMD → AD → SMD', () => {
    const source = 'System = (guard[i < 3], pre["i = 0"] post["i++"], name[Calculate]) . C';
    const activity = JSON.parse(convertDiagram({ ...project, source }, 'state-machine', 'activity').file);
    const action = activity.nodes.find((node: { label?: string }) => node.label === 'Calculate');
    expect(activity.edges).toContainEqual(expect.objectContaining({ to: action.id, guard: 'i < 3' }));
    expect(activity.notes).toContainEqual(expect.objectContaining({ attachTo: action.id, text: 'pre: i = 0\npost: i++' }));

    const activityModel = loadActivityLib('model.js');
    const savedActivity = activityModel.serialize(activityModel.prepare(activity).doc);
    const reopened = readProcessAlgebra(project.name, savedActivity.meta)!;
    const converted = convertDiagram(reopened, 'activity', 'state-machine');
    const output = backend.loadSavedDocument(converted.file);
    const choice = output.nodes.find((node) => node.pseudostateKind === 'choice')!;
    const calculate = output.nodes.find((node) => node.label === 'Calculate')!;
    const final = output.nodes.find((node) => node.umlKind === 'final')!;
    expect(calculate.behaviors?.entry).toBeUndefined();
    expect(calculate.behaviors?.exit).toBeUndefined();
    const incoming = output.edges.find((edge) => edge.source === choice.id && edge.target === calculate.id)!;
    expect(formatTransitionLabel(incoming)).toBe('[i < 3] / i = 0');
    const outgoing = output.edges.find((edge) => edge.source === calculate.id && edge.target === final.id)!;
    expect(formatTransitionLabel(outgoing)).toBe('/ i++');
    expect(backend.validateUmlDocument(output)).toEqual([]);
  });

  it('orders the outgoing action post before the incoming action pre on a shared transition', () => {
    const source = 'System = (-, post["finish();"], name[First]) . (guard[allowed], pre["prepare()"], name[Second]) . C';
    const converted = convertDiagram({ ...project, source }, 'activity', 'state-machine');
    const output = backend.loadSavedDocument(converted.file);
    const first = output.nodes.find((node) => node.label === 'First')!;
    const second = output.nodes.find((node) => node.label === 'Second')!;
    const shared = output.edges.find((edge) => edge.source === first.id && edge.target === second.id)!;
    expect(shared).toMatchObject({ guard: 'allowed', effect: 'finish(); prepare()' });
  });

  const firstWrapped = '(-, pre["prepareFirst()"] post["finishFirst()"], name[First])';
  const secondWrapped = '(-, pre["prepareSecond()"] post["finishSecond()"], name[Second])';
  it.each([
    ['guarded alternatives', `System = ((guard[ok], pre["prepareFirst()"] post["finishFirst()"], name[First]) . C) alt ((guard[retry], pre["prepareSecond()"] post["finishSecond()"], name[Second]) . C)`, 'choice', 'junction', ['ok', 'retry']],
    ['orthogonal branches', `System = ((${firstWrapped} . C) par (${secondWrapped} . C)) >> (i3 . C)`, 'initial', 'final', [undefined, undefined]],
    ['before termination', `System = ${firstWrapped} . 0`, 'initial', 'terminate', [undefined]],
    ['named reference', 'Prepare = i1 . C\nSystem = (-, pre["prepareFirst()"] post["finishFirst()"], name[First], behavior[ref Prepare]) . C', 'initial', 'final', [undefined]],
  ] as const)('preserves pre/post transition effects for %s', (label, source, entry, exit, guards) => {
    const converted = convertDiagram({ ...project, source }, 'activity', 'state-machine');
    const diagram = backend.loadSavedDocument(converted.file);
    guards.forEach((guard, index) => {
      const name = index === 0 ? 'First' : 'Second';
      const action = diagram.nodes.find((node) => node.label === name)!;
      expect(action).toBeDefined();
      expect(action.behaviors?.entry).toBeUndefined();
      expect(action.behaviors?.exit).toBeUndefined();
      const incoming = diagram.edges.filter((edge) => edge.target === action.id);
      const outgoing = diagram.edges.filter((edge) => edge.source === action.id);
      expect(incoming).toEqual([expect.objectContaining({ effect: `prepare${name}()` })]);
      expect(incoming[0].guard).toBe(guard);
      expect(outgoing).toEqual([expect.objectContaining({ effect: `finish${name}()` })]);
      const predecessor = diagram.nodes.find((node) => node.id === incoming[0].source)!;
      const successor = diagram.nodes.find((node) => node.id === outgoing[0].target)!;
      expect(predecessor.pseudostateKind).toBe(entry);
      expect(successor.pseudostateKind ?? successor.umlKind).toBe(exit);
      if (label === 'orthogonal branches') {
        expect(action.regionId).not.toBeNull();
        expect(predecessor.regionId).toBe(action.regionId);
        expect(successor.regionId).toBe(action.regionId);
      }
      if (label === 'named reference') expect(action.submachine?.id).toBe('Prepare');
    });
    expect(backend.validateUmlDocument(diagram)).toEqual([]);
  });

it('keeps the next pre outside a trailing line comment in the previous post', () => {
    const source = 'System = (-, post["completed++ // record completion;"], name[First]) . (-, pre["started++"], name[Second]) . C';
    const converted = convertDiagram({ ...project, source }, 'activity', 'state-machine');
    const output = backend.loadSavedDocument(converted.file);
    const reopened = backend.loadSavedDocument(backend.exportDocument(output));
    const first = reopened.nodes.find((node) => node.label === 'First')!;
    const second = reopened.nodes.find((node) => node.label === 'Second')!;
    const shared = reopened.edges.find((edge) => edge.source === first.id && edge.target === second.id)!;
    expect(shared.effect).toBe('completed++ // record completion;\n; started++');
  });

  it('retains the post of a terminating submachine without adding a continuation', () => {
    const source = 'StopWork = DoWork . 0\nSystem = (-, pre["begin()"] post["finish()"], name[StopCall], behavior[ref StopWork]) . C';
    const converted = convertDiagram({ ...project, source }, 'activity', 'state-machine');
    const output = backend.loadSavedDocument(converted.file);
    const call = output.nodes.find((node) => node.label === 'StopCall')!;
    expect(call).toMatchObject({ umlKind: 'submachine', behaviors: { exit: ['finish()'] } });
    expect(output.edges).toContainEqual(expect.objectContaining({ target: call.id, effect: 'begin()' }));
    expect(output.edges.some((edge) => edge.source === call.id)).toBe(false);
  });

  it('keeps a named process as a reference and places it before its continuation', () => {
    const source = 'Prepare = i1 . C\nOrderPreparation = ref Prepare >> (i3 . C)';
    const result = JSON.parse(convertDiagram({ ...project, source }, 'state-machine', 'sequence').file);
    expect(result.messages.map(({ interaction }: { interaction: string }) => interaction)).toEqual(['i3']);
    expect(result.references).toHaveLength(1);
    expect(result.references[0].label).toBe('Prepare');
    expect(result.references[0].targetDiagramId).toBe('Prepare');
    expect(result.interactionDefinitions.Prepare.messages.map(({ interaction }: { interaction: string }) => interaction)).toEqual(['i1']);
    expect(result.references[0].y + result.references[0].height).toBeLessThan(result.messages[0].y);
  });

  it('never draws a continuation after termination', () => {
    const source = 'System = (i1 . 0) >> (i2 . C)';
    const result = JSON.parse(convertDiagram({ ...project, source }, 'state-machine', 'activity').file);
    expect(result.nodes.map(({ type }: { type: string }) => type)).toEqual(['initial', 'action', 'flowFinal']);
    expect(result.nodes.some(({ interaction }: { interaction: string }) => interaction === 'i2')).toBe(false);
  });

  it('converts the built-in Activity T3 example and keeps both guards and action labels', () => {
    const nativeT3 = {
      ...project,
      source: '(i1 . C) alt [approved, rejected] (i2 . C)',
      context: { interactions: { i1: 'Approve Request', i2: 'Reject Request' } },
    };
    const smd = JSON.parse(convertDiagram(nativeT3, 'activity', 'state-machine').file);
    const choice = smd.nodes.find(({ pseudostateKind }: { pseudostateKind?: string }) => pseudostateKind === 'choice');
    expect(smd.edges.filter(({ source }: { source: string }) => source === choice.id))
      .toEqual([['approved', 'Approve Request'], ['rejected', 'Reject Request']].map(([guard, label]) =>
        expect.objectContaining({ guard, target: smd.nodes.find((node: { label?: string }) => node.label === label)?.id })));

    const sd = JSON.parse(convertDiagram({ ...nativeT3, context: project.context }, 'activity', 'sequence').file);
    expect(sd.fragments.find(({ type }: { type: string }) => type === 'alt').operands)
      .toEqual([expect.objectContaining({ guard: 'approved' }), expect.objectContaining({ guard: 'rejected' })]);
  });

  it('preserves commas within a guard expression and rejects an incomplete guard list', () => {
    const source = '(i1 . C) alt [allowed(i1, i2), rejected] (i2 . C)';
    const output = JSON.parse(convertDiagram({ ...project, source }, 'activity', 'state-machine').file);
    expect(output.edges).toContainEqual(expect.objectContaining({ guard: 'allowed ( i1 , i2 )' }));
    expect(() => convertDiagram({ ...project, source: '(i1 . C) alt [approved] (i2 . C)' }, 'activity', 'state-machine'))
      .toThrow(/requires exactly two guards/);
  });

  it('refuses incomplete behavior, absent sequence endpoints, stale metadata and object flows', () => {
    expect(() => convertDiagram({ ...project, source: 'System = ref Missing' }, 'state-machine', 'activity')).toThrow(/undefined|missing/i);
    expect(() => convertDiagram({ ...project, context: {} }, 'state-machine', 'sequence')).toThrow(/sender and receiver/);
    expect(() => readProcessAlgebra(project.name, { ...sample.meta, sourceStale: true })).toThrow(/changed since/);
    expect(() => convertDiagram({ ...project, context: { objectFlows: [{}] } }, 'activity', 'state-machine')).toThrow(/object flows/i);
  });

  it('rejects open or terminating parallel branches even when the target accepts par syntax', () => {
    for (const source of ['System = (i1 par i2) >> (i3 . C)', 'System = ((i1 . 0) par (i2 . C)) >> (i3 . C)']) {
      expect(() => convertDiagram({ ...project, source }, 'sequence', 'state-machine')).toThrow(/explicit completion/i);
    }
  });
});
