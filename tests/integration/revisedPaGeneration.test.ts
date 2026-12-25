import { describe, expect, it } from 'vitest';
import fixture from '../../fixtures/rs-order-conversion.smd.json';
import { generateProcessDiagram, type ConvertibleDiagramKind } from '../../src/conversion/convertDiagram';
import { checkProcessDocument, diagramCheckOptions } from '../../src/conversion/processDocument';
import type { ProcessTarget } from '../../src/conversion/processCompatibility';
import { loadActivityLib } from '../activity/loadActivityLib.js';

const baseMeta = fixture.meta as { name: string; source: string; context: Record<string, unknown> };

function makeProject(source: string, target: ProcessTarget) {
  const context = structuredClone(baseMeta.context);
  if (source === 'ref Prepare') {
    context.definitions = { Prepare: { kind: target, source: 'i1 . C' } };
  }
  return { name: baseMeta.name, source, context };
}

const probes: Array<{
  expr: string;
  SD: 'Built' | 'Rejected';
  SMD: 'Built' | 'Rejected';
  AD: 'Built' | 'Rejected';
}> = [
  { expr: 'i1', SD: 'Built', SMD: 'Built', AD: 'Built' },
  { expr: 'i1 >> i2 >> i3', SD: 'Built', SMD: 'Built', AD: 'Built' },
  { expr: 'i1 . i2 . C', SD: 'Built', SMD: 'Built', AD: 'Built' },
  { expr: 'i1 alt[g1,g2] i2', SD: 'Built', SMD: 'Built', AD: 'Built' },
  { expr: 'i1 alt[g1,g2] i2 alt[g3] i3', SD: 'Built', SMD: 'Built', AD: 'Built' },
  { expr: 'i1 seq (i2 par i3)', SD: 'Built', SMD: 'Rejected', AD: 'Rejected' },
  { expr: '(loop(2,4)[ok]: i1 . C)', SD: 'Built', SMD: 'Rejected', AD: 'Built' },
  { expr: '(opt[ok]: i1 . C)', SD: 'Built', SMD: 'Rejected', AD: 'Rejected' },
  { expr: '(ignore[i1]: i2 . C)', SD: 'Built', SMD: 'Rejected', AD: 'Rejected' },
  { expr: '(["Check"]: i1 . C)', SD: 'Built', SMD: 'Built', AD: 'Built' },
  { expr: '([expansion[parallel]]: i1 . C)', SD: 'Rejected', SMD: 'Rejected', AD: 'Built' },
  { expr: '([interrupt[i2:i3 . C]]: i1 . C)', SD: 'Rejected', SMD: 'Rejected', AD: 'Built' },
  { expr: 'entry(i1 >> i2 : i3 . C)', SD: 'Rejected', SMD: 'Built', AD: 'Rejected' },
  { expr: 'pseudo(deepH:i1 . C)', SD: 'Rejected', SMD: 'Built', AD: 'Rejected' },
  { expr: 'ref Prepare', SD: 'Built', SMD: 'Built', AD: 'Built' },
  { expr: 'i1 alt i2 >> i3', SD: 'Rejected', SMD: 'Rejected', AD: 'Rejected' },
];

const targetMap: Array<['SD' | 'SMD' | 'AD', ConvertibleDiagramKind]> = [
  ['SD', 'sequence'],
  ['SMD', 'state-machine'],
  ['AD', 'activity'],
];

it('checks and previews a recorded equation with its original operator precedence', () => {
  const source = 'A = i1 seq i2 . C';
  const project = makeProject(source, 'SD');
  const options = { ...diagramCheckOptions(project), allowRecordedPrecedence: true };

  expect(checkProcessDocument(source, 'SD')).toMatchObject({
    validSyntax: false, diagnostics: [{ code: 'PROCESS_MIXED_CHAIN_OPERATORS' }],
  });
  expect(() => generateProcessDiagram(project, 'sequence')).toThrow(/require parentheses/);
  const recorded = checkProcessDocument(source, 'SD', options);
  expect(recorded).toMatchObject({
    source, compatible: true, diagnostics: [],
    ast: { kind: 'strict', children: [{ kind: 'seq' }, { kind: 'marker' }] },
  });
  const preview = generateProcessDiagram(project, 'sequence', options);
  expect(JSON.parse(preview.file)).toMatchObject({
    format: 'sequence-diagram',
    fragments: [{ type: 'seq' }],
  });
});

describe('Revised PA checker-to-generator parity (48 probes)', () => {
  it('builds all 30 compatible target/expression pairs and rejects all 18 incompatible pairs', () => {
    let built = 0;
    let rejected = 0;

    for (const probe of probes) {
      for (const [targetName, targetKind] of targetMap) {
        const project = makeProject(probe.expr, targetName);
        const checked = checkProcessDocument(project.source, targetName, diagramCheckOptions(project));
        const expected = probe[targetName];

        if (expected === 'Rejected') {
          expect(checked.compatible, `${probe.expr} [${targetName}] should be rejected`).toBe(false);
          rejected += 1;
        } else {
          expect(checked.compatible, `${probe.expr} [${targetName}] should be compatible`).toBe(true);
          const result = generateProcessDiagram(project, targetKind);
          expect(result.kind).toBe(targetKind);
          const doc = JSON.parse(result.file);
          expect(doc).toBeTruthy();
          built += 1;
        }
      }
    }

    expect(built).toBe(30);
    expect(rejected).toBe(18);
  });

  it('preserves three guarded alt branches without an implicit bypass in SD, SMD, and AD', () => {
    const expr = 'i1 alt[g1,g2] i2 alt[g3] i3';

    const sdDoc = JSON.parse(generateProcessDiagram(makeProject(expr, 'SD'), 'sequence').file);
    const altFrame = sdDoc.fragments.find((f: { type: string }) => f.type === 'alt');
    expect(altFrame).toBeTruthy();
    expect(altFrame.operands.map((op: { guard?: string }) => op.guard)).toEqual(['g1', 'g2', 'g3']);

    const smdDoc = JSON.parse(generateProcessDiagram(makeProject(expr, 'SMD'), 'state-machine').file);
    const choice = smdDoc.nodes.find((n: { pseudostateKind?: string }) => n.pseudostateKind === 'choice');
    expect(choice).toBeTruthy();
    const smdGuards = smdDoc.edges
      .filter((e: { source: string }) => e.source === choice.id)
      .map((e: { guard?: string }) => e.guard);
    expect(smdGuards).toEqual(['g1', 'g2', 'g3']);

    const adDoc = JSON.parse(generateProcessDiagram(makeProject(expr, 'AD'), 'activity').file);
    const decision = adDoc.nodes.find((n: { type?: string }) => n.type === 'decision');
    expect(decision).toBeTruthy();
    const adGuards = adDoc.edges
      .filter((e: { from: string }) => e.from === decision.id)
      .map((e: { guard?: string }) => e.guard);
    expect(adGuards).toEqual(['g1', 'g2', 'g3']);
  });

  it('expands context.definitions for ref Prepare across SD, SMD, and AD', () => {
    const sdDoc = JSON.parse(generateProcessDiagram(makeProject('ref Prepare', 'SD'), 'sequence').file);
    expect(sdDoc.references).toHaveLength(1);
    expect(sdDoc.references[0]).toMatchObject({ label: 'Prepare', targetDiagramId: 'Prepare' });
    expect(sdDoc.interactionDefinitions?.Prepare).toBeTruthy();

    const smdDoc = JSON.parse(generateProcessDiagram(makeProject('ref Prepare', 'SMD'), 'state-machine').file);
    const sub = smdDoc.nodes.find((n: { umlKind?: string }) => n.umlKind === 'submachine');
    expect(sub?.submachine?.id).toBe('Prepare');

    const adDoc = JSON.parse(generateProcessDiagram(makeProject('ref Prepare', 'AD'), 'activity').file);
    const call = adDoc.nodes.find((n: { type?: string }) => n.type === 'call');
    expect(call?.ref).toBe('Prepare');
  });

  it('builds SD weak sequence, loop bounds, opt, and ignore filter frames with proper metadata', () => {
    const seqDoc = JSON.parse(generateProcessDiagram(makeProject('i1 seq (i2 par i3)', 'SD'), 'sequence').file);
    expect(seqDoc.fragments.some((f: { type: string }) => f.type === 'seq')).toBe(true);
    expect(seqDoc.fragments.some((f: { type: string }) => f.type === 'par')).toBe(true);

    const loopDoc = JSON.parse(generateProcessDiagram(makeProject('(loop(2,4)[ok]: i1 . C)', 'SD'), 'sequence').file);
    const loopFrame = loopDoc.fragments.find((f: { type: string }) => f.type === 'loop');
    expect(loopFrame.loopBounds).toEqual({ min: '2', max: '4' });
    expect(loopFrame.operands[0].guard).toBe('ok');

    const optDoc = JSON.parse(generateProcessDiagram(makeProject('(opt[ok]: i1 . C)', 'SD'), 'sequence').file);
    const optFrame = optDoc.fragments.find((f: { type: string }) => f.type === 'opt');
    expect(optFrame.operands[0].guard).toBe('ok');

    const ignoreDoc = JSON.parse(generateProcessDiagram(makeProject('(ignore[i1]: i2 . C)', 'SD'), 'sequence').file);
    const ignoreFrame = ignoreDoc.fragments.find((f: { type: string }) => f.type === 'ignore');
    expect(ignoreFrame.interactions).toEqual(['i1']);
    expect(ignoreFrame.headerNote).toBe('{i1}');
  });

  it('does not confuse a numeric loop guard with loop bounds', () => {
    const loopDoc = JSON.parse(generateProcessDiagram(makeProject('(loop[1]: i1 . C)', 'SD'), 'sequence').file);
    const loopFrame = loopDoc.fragments.find((f: { type: string }) => f.type === 'loop');
    expect(loopFrame.loopBounds).toBeUndefined();
    expect(loopFrame.operands[0].guard).toBe('1');
  });

  it('builds AD loop, expansion, and interruptible regions compatible with ActivityUML model.prepare', () => {
    const activityModel = loadActivityLib('model.js');

    const loopDoc = JSON.parse(generateProcessDiagram(makeProject('(loop(2,4)[ok]: i1 . C)', 'AD'), 'activity').file);
    const loopEdge = loopDoc.edges.find((e: { loopBounds?: { min?: number; max?: number } }) => e.loopBounds);
    expect(loopEdge?.loopBounds).toEqual({ min: 2, max: 4 });
    expect(loopEdge?.guard).toBe('[ok]');
    expect(activityModel.prepare(loopDoc).doc.nodes.length).toBeGreaterThan(0);

    const expDoc = JSON.parse(generateProcessDiagram(makeProject('([expansion[parallel]]: i1 . C)', 'AD'), 'activity').file);
    const expRegion = expDoc.regions.find((r: { kind: string }) => r.kind === 'expansion');
    expect(expRegion?.mode).toBe('parallel');
    expect(activityModel.prepare(expDoc).doc.regions.some((r: { kind: string }) => r.kind === 'expansion')).toBe(true);

    const intDoc = JSON.parse(generateProcessDiagram(makeProject('([interrupt[i2:i3 . C]]: i1 . C)', 'AD'), 'activity').file);
    const intRegion = intDoc.regions.find((r: { kind: string }) => r.kind === 'interruptible');
    expect(intRegion).toBeTruthy();
    expect(intDoc.nodes.some((n: { type: string; label?: string }) => n.type === 'accept' && n.label === 'i2')).toBe(true);
    expect(intDoc.edges.some((e: { kind?: string; name?: string }) => e.kind === 'interrupt' && e.name === 'i2')).toBe(true);
    const preparedInt = activityModel.prepare(intDoc).doc;
    expect(preparedInt.regions.some((r: { kind: string }) => r.kind === 'interruptible')).toBe(true);
    expect(preparedInt.edges.some((e: { kind?: string }) => e.kind === 'interrupt')).toBe(true);
  });

  it('builds SMD compound entry state behavior attached to the leading owner state', () => {
    const smdDoc = JSON.parse(generateProcessDiagram(makeProject('entry(i1 >> i2 : i3 . C)', 'SMD'), 'state-machine').file);
    const owner = smdDoc.nodes.find((n: { interaction?: string }) => n.interaction === 'i3');
    expect(owner).toBeTruthy();
    expect(owner.behaviors?.entry).toEqual(['i1 >> i2']);
  });
});
