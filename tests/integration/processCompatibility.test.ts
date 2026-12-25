import { describe, expect, it } from 'vitest';
import { parseProcess, type ProcessNode } from '../../src/conversion/processLanguage';
import { checkProcess, formatProcessDiagnostic } from '../../src/conversion/processCompatibility';
import { checkProcessDocument } from '../../src/conversion/processDocument';
import { generateProcessDiagram } from '../../src/conversion/convertDiagram';

describe('revised process language', () => {
  it('checks input before generating an existing diagram preview', () => {
    const project = { name: 'Example', source: 'i1 strict i2', context: {} };
    expect(generateProcessDiagram(project, 'activity').kind).toBe('activity');
    expect(() => generateProcessDiagram({ ...project, source: 'entry(i1 : pseudo(deepH))' }, 'sequence'))
      .toThrow(/entry.*pseudo/s);
    expect(project.source).toBe('i1 strict i2');
  });
  it.each([
    'i1 seq (i2 par i3)',
    '(i1 seq i2) strict (i3 par i4)',
    'i1 alt[g1,g2] i2 alt[g3] i3 alt[-] i4',
    '([expansion[parallel,"orders"]]: ref ProcessOrder)',
    'entry(i1 seq i2 : pseudo(deepH))',
    'fork(i1 . C, i2 >> C) strict join[done]',
    '([swimlanes["Team":"A","B"],inlane["Team":"A"],interrupt[e:i1],defer[e],invariant[ready]]: i1)',
    '(neg: (opt[ready]: i1))',
    'pseudo(fork: i1, i2)',
    'raise["Failure"]',
  ])('parses %s', source => {
    const result = parseProcess(source);
    expect(result.diagnostics).toEqual([]);
    expect(result.ast).not.toBeNull();
  });

  it('retains grouping, operator spellings, guards and attributes', () => {
    const chain = parseProcess('i1 >> i2 . i3 strict i4').ast!;
    expect(chain.operators?.map(o => o.text)).toEqual(['>>','.','strict']);
    expect(chain.operators?.map(o => o.span.start.column)).toEqual([4,10,15]);
    const alt = parseProcess('i1 alt[g1,g2] i2 alt[g3] i3 alt[-] i4').ast!;
    expect(alt.guards?.map(g => g.text)).toEqual(['g1','g2','g3','-']);
    const attr = parseProcess('([expansion[parallel,"orders"]]: ref ProcessOrder)').ast!.attributes![0];
    expect(attr.mode).toBe('parallel');
    expect(attr.binding).toBe('"orders"');
  });

  it('uses matching delimiters in conditions for authored and recorded source', () => {
    const malformed = 'i1 alt[ready(1},g2] i2';
    for (const allowRecordedPrecedence of [false, true]) {
      expect(parseProcess(malformed, allowRecordedPrecedence)).toMatchObject({
        ast: null, diagnostics: [{ text: '}', span: { start: { column: 15 } } }],
      });
    }
    const valid = parseProcess('i1 alt[ready({a: [1,2]}),g2] i2');
    expect(valid.ast?.guards?.map(g => g.text)).toEqual(['ready({a: [1,2]})', 'g2']);
  });

  it.each([
    ['i1 seq (i2 par )', 16],
    ['i1 alt i2 par i3', 11],
    ['i1 trailing', 4],
    ['([expansion[wrong]]: i1)', 13],
    ['i1\ntrailing', 1],
  ])('rejects malformed input %s', (source, column) => {
    const result = parseProcess(source as string);
    expect(result.ast).toBeNull();
    expect(result.diagnostics[0].span.start.column).toBe(column);
  });

  it('separates syntax from compatibility and preserves input across targets', () => {
    const source = 'entry(i1 : pseudo(deepH))';
    const sd = checkProcess(source, 'SD');
    expect(sd.validSyntax).toBe(true);
    expect(sd.compatible).toBe(false);
    expect(sd.diagnostics.map(d => [d.text, d.span.start.column])).toEqual([['entry',1],['pseudo',12]]);
    expect(checkProcess(source, 'SMD')).toMatchObject({ source, compatible: true });
    expect(checkProcess('i1 strict i2', 'SD').compatible).toBe(true);
    expect(checkProcess('i1 strict i2', 'AD').compatible).toBe(true);
    expect(checkProcess('i1 seq (i2 par )', 'SD').diagnostics.every(d => d.code === 'PROCESS_SYNTAX')).toBe(true);
  });

  it('checks IOD references and inline SD contents in their respective roles', () => {
    const definitions = {
      ChargeCard: { kind: 'interaction' as const, source: 'i1' },
      RejectPayment: { kind: 'AD' as const, source: 'i2' },
    };
    const source = 'ref ChargeCard alt ref RejectPayment';
    const result = checkProcess(source, 'IOD', { definitions });
    expect(result.diagnostics).toMatchObject([{ code: 'PROCESS_REFERENCE_TYPE', text: 'RejectPayment' }]);
    expect(checkProcess(source, 'IOD', { definitions: {
      ...definitions, RejectPayment: { kind: 'SD', source: '(neg: i2)' },
    } }).compatible).toBe(true);
    const inline = '(neg: i1 par i2)';
    expect(checkProcess(inline, 'IOD', { inlineInteractions: [{ start: 0, end: inline.length }] }).compatible).toBe(true);
    expect(checkProcess('entry(i1 : i2)', 'IOD', { inlineInteractions: [{ start: 0, end: 14 }] }).compatible).toBe(false);
  });

  it('reports missing definitions and recursion in context without hiding other paths', () => {
    const missing = checkProcess('ref MissingOrder', 'AD');
    expect(missing.diagnostics[0]).toMatchObject({ code: 'PROCESS_UNDEFINED_REFERENCE', text: 'MissingOrder',
      span: { start: { line: 1, column: 5 } } });
    const result = checkProcess('ref A alt ref B', 'SD', { definitions: {
      A: { kind: 'SD', source: 'ref A' },
      B: { kind: 'SD', source: 'entry(i1 : pseudo(deepH))', origin: 'node-b' },
    } });
    expect(result.diagnostics.map(d => d.code)).toEqual(['PROCESS_RECURSIVE_REFERENCE','PROCESS_UNSUPPORTED','PROCESS_UNSUPPORTED']);
    expect(result.diagnostics[1]).toMatchObject({ origin: 'node-b', path: ['SD:B'] });
  });

  it('locates document and generated source diagnostics without mutating input', () => {
    const source = 'First = i1\nSystem = entry(i1 : pseudo(deepH)) . ref First';
    const result = checkProcessDocument(source, 'SD', { sourceMap: [{ start: 20, end: source.length, elementId: 'state-1' }] });
    expect(result.diagnostics[0].span.start).toMatchObject({ line: 2, column: 10 });
    expect(result.diagnostics[0].origin).toBe('state-1');
    expect(formatProcessDiagnostic(result.diagnostics[0])).toContain('Line 2, column 10');
    expect(result.source).toBe(source);
  });

  it('selects the entry equation with the semantic analyzer rule', () => {
    // System is referenced by nobody, so it is the entry even though it is not last.
    const callerFirst = checkProcessDocument('System = ref Prepare\nPrepare = entry(i1 : i2)', 'SD');
    expect(callerFirst.diagnostics).toMatchObject([{ code: 'PROCESS_UNSUPPORTED', text: 'entry', path: ['SD:Prepare'] }]);
    // A definition placed above its caller is not the entry.
    const callerLast = checkProcessDocument('Prepare = entry(i1 : i2)\nSystem = ref Prepare', 'SD');
    expect(callerLast.diagnostics).toMatchObject([{ code: 'PROCESS_UNSUPPORTED', text: 'entry', path: ['SD:Prepare'] }]);
    // behavior[ref X] also counts as a reference.
    const augmented = checkProcessDocument('Prepare = entry(i1 : i2)\nSystem = (-, -, name[i1], behavior[ref Prepare])', 'SMD');
    expect(augmented).toMatchObject({ compatible: true, diagnostics: [] });
    expect(augmented.ast?.kind).toBe('interaction');
    // When every equation is referenced, the first equation is used.
    const cycle = checkProcessDocument('A = i1 . ref B\nB = entry(i2 : i3) . ref A', 'SD');
    expect(cycle.ast?.span.start).toMatchObject({ line: 1, column: 5 });
  });

  it('collects references from the AST before falling back to lexer tokens', () => {
    // `ref Main` inside an alt guard must not make Helper appear to reference Main.
    const guardText = checkProcessDocument('Helper = i1 alt[ref Main, g2] i2\nMain = ref Helper', 'SD');
    expect(guardText.compatible).toBe(true);
    expect(guardText.ast?.span.start).toMatchObject({ line: 2, column: 8 });
    // References inside region attribute bodies still count as references.
    const inAttribute = checkProcessDocument('Handler = i2\nMain = ([interrupt[e: ref Handler]]: i1)', 'AD');
    expect(inAttribute.compatible).toBe(true);
    expect(inAttribute.ast?.span.start).toMatchObject({ line: 2, column: 8 });
    // A syntactically broken caller falls back to token scanning so it remains the entry.
    const brokenCaller = checkProcessDocument('Helper = i1\nMain = ref Helper . (', 'SD');
    expect(brokenCaller.validSyntax).toBe(false);
    expect(brokenCaller.diagnostics[0].span.start.line).toBe(2);
  });

  it('checks unreferenced support equations and reports their problems as warnings', () => {
    // A valid unused support definition adds no diagnostics.
    const valid = checkProcessDocument('System = i1 . C\nHelper = i2 par i3', 'SD');
    expect(valid).toMatchObject({ validSyntax: true, compatible: true, diagnostics: [] });

    // An incompatible unused equation is a located warning; the entry stays compatible.
    const source = 'System = i1 . C\nHelper = entry(i2 : i3)';
    const unsupported = checkProcessDocument(source, 'SD');
    expect(unsupported).toMatchObject({ source, validSyntax: true, compatible: true });
    expect(unsupported.diagnostics).toMatchObject([{
      code: 'PROCESS_UNSUPPORTED', severity: 'warning', equation: 'Helper', text: 'entry',
      span: { start: { line: 2, column: 10 } },
    }]);
    const [warning] = unsupported.diagnostics;
    expect(source.slice(warning.span.start.offset, warning.span.end.offset)).toBe('entry');
    expect(warning.message).toContain('Equation Helper is not referenced from the entry equation System');
    expect(formatProcessDiagnostic(warning)).toMatch(/^Warning\. Line 2, column 10/);
    // The same document is accepted without warnings by a diagram that supports entry.
    expect(checkProcessDocument(source, 'SMD')).toMatchObject({ compatible: true, diagnostics: [] });

    // A syntax error in an unused equation is a warning and does not hide the entry result.
    const broken = checkProcessDocument('System = i1 . C\nHelper = i2 par', 'SD');
    expect(broken).toMatchObject({ validSyntax: true, compatible: true });
    expect(broken.diagnostics).toMatchObject([{ code: 'PROCESS_SYNTAX', severity: 'warning', equation: 'Helper' }]);

    // Errors in the entry equation stay errors and come before the warnings.
    const both = checkProcessDocument('System = pseudo(deepH)\nHelper = entry(i2 : i3)', 'SD');
    expect(both.compatible).toBe(false);
    expect(both.diagnostics.map(d => [d.text, d.severity])).toEqual([['pseudo', undefined], ['entry', 'warning']]);

    // An equation reached through a reference is checked as a definition, not as an unused equation.
    const referenced = checkProcessDocument('System = ref Helper\nHelper = entry(i2 : i3)', 'SD');
    expect(referenced.compatible).toBe(false);
    expect(referenced.diagnostics).toMatchObject([{ text: 'entry', path: ['SD:Helper'] }]);
    expect(referenced.diagnostics[0].severity).toBeUndefined();
  });

  it('checks unreachable equations by reachability and uses SD rules for IOD helpers', () => {
    // Disconnected dead cycle: both are unreachable from System, so DeadB still warns.
    const deadCycle = checkProcessDocument('System = i1\nDeadA = ref DeadB\nDeadB = entry(i2 : i3) . ref DeadA', 'SD');
    expect(deadCycle.compatible).toBe(true);
    expect(deadCycle.diagnostics).toHaveLength(1);
    expect(deadCycle.diagnostics[0]).toMatchObject({
      severity: 'warning', equation: 'DeadB', text: 'entry',
      span: { start: { line: 3, column: 9 } },
    });

    // Dead chain (DeadA -> DeadB): reported once at DeadB's own location.
    const deadChain = checkProcessDocument('System = i1\nDeadA = ref DeadB\nDeadB = entry(i2 : i3)', 'SD');
    expect(deadChain.compatible).toBe(true);
    expect(deadChain.diagnostics).toHaveLength(1);
    expect(deadChain.diagnostics[0]).toMatchObject({
      severity: 'warning', equation: 'DeadB', text: 'entry',
      span: { start: { line: 3, column: 9 } },
    });

    // Unreachable caller referencing a shared reachable definition does not duplicate its error.
    const shared = checkProcessDocument('System = ref Shared\nShared = entry(i1 : i2)\nUnused = ref Shared', 'SD');
    expect(shared.compatible).toBe(false);
    expect(shared.diagnostics).toHaveLength(1);
    expect(shared.diagnostics[0]).toMatchObject({ text: 'entry', path: ['SD:Shared'] });
    expect(shared.diagnostics[0].severity).toBeUndefined();

    // Under IOD, unreachable SD helper definitions are checked with SD rules.
    const iodValidHelper = checkProcessDocument('Main = i1 alt i2\nSubSD = (neg: i3)', 'IOD');
    expect(iodValidHelper).toMatchObject({ compatible: true, diagnostics: [] });
    const iodInvalidHelper = checkProcessDocument('Main = i1 alt i2\nSubSD = entry(i2 : i3)', 'IOD');
    expect(iodInvalidHelper.compatible).toBe(true);
    expect(iodInvalidHelper.diagnostics).toHaveLength(1);
    expect(iodInvalidHelper.diagnostics[0]).toMatchObject({
      code: 'PROCESS_UNSUPPORTED', severity: 'warning', equation: 'SubSD', text: 'entry',
    });
  });

  it('accepts the corrected expression after a syntax error', () => {
    const broken = checkProcess('i1 seq (i2 par )', 'SD');
    expect(broken).toMatchObject({ source: 'i1 seq (i2 par )', validSyntax: false, compatible: false, ast: null });
    expect(broken.diagnostics).toMatchObject([{ code: 'PROCESS_SYNTAX', text: ')', span: { start: { line: 1, column: 16 } } }]);
    const corrected = checkProcess('i1 seq (i2 par i3)', 'SD');
    expect(corrected).toMatchObject({ source: 'i1 seq (i2 par i3)', validSyntax: true, compatible: true, diagnostics: [] });
    expect(corrected.ast?.kind).toBe('seq');
  });

  it('does not silently discard any construct after a failed check', () => {
    const source = 'entry(i1 : pseudo(deepH)) par ((neg: i2) seq ref Next)';
    const definitions = { Next: { kind: 'SMD' as const, source: 'i3' } };
    const kinds = (node: ProcessNode | null): string[] =>
      node ? [node.kind, ...node.children.flatMap(kinds)] : [];
    const constructs = ['par', 'entry', 'interaction', 'pseudo', 'group', 'seq', 'neg', 'ref'];
    for (const [target, unsupported] of [['SMD', ['seq', 'neg']], ['SD', ['entry', 'pseudo']]] as const) {
      const result = checkProcess(source, target, { definitions });
      expect(result).toMatchObject({ source, validSyntax: true, compatible: false });
      // The syntax tree still holds every construct of the input.
      expect(kinds(result.ast)).toEqual(expect.arrayContaining(constructs));
      // Every unsupported construct is reported once, at its own location in the unchanged source.
      expect(result.diagnostics.map(d => d.text)).toEqual(unsupported);
      for (const d of result.diagnostics) expect(source.slice(d.span.start.offset, d.span.end.offset)).toBe(d.text);
    }
  });

  it('supports default preview expression and multi-way guarded alt across SD, SMD, and AD', () => {
    const project = { name: 'Default', source: 'i1 alt[g1,g2] i2', context: {} };
    expect(generateProcessDiagram(project, 'state-machine').kind).toBe('state-machine');
    expect(generateProcessDiagram(project, 'activity').kind).toBe('activity');
    expect(generateProcessDiagram({
      ...project,
      context: { interactions: { i1: { from: 'A', to: 'B' }, i2: { from: 'B', to: 'A' } } },
    }, 'sequence').kind).toBe('sequence');
    const fourWay = 'i1 alt[g1,g2] i2 alt[g3] i3 alt[-] i4';
    const smdDoc = JSON.parse(generateProcessDiagram({ ...project, source: fourWay }, 'state-machine').file);
    const smdChoice = smdDoc.nodes.find((n: { pseudostateKind?: string }) => n.pseudostateKind === 'choice');
    expect(smdChoice).toBeTruthy();
    const smdGuards = smdDoc.edges
      .filter((e: { source: string }) => e.source === smdChoice.id)
      .map((e: { guard?: string }) => e.guard);
    expect(smdGuards).toEqual(['g1', 'g2', 'g3', undefined]);

    const adDoc = JSON.parse(generateProcessDiagram({ ...project, source: fourWay }, 'activity').file);
    const adDecision = adDoc.nodes.find((n: { type?: string }) => n.type === 'decision');
    expect(adDecision).toBeTruthy();
    const adGuards = adDoc.edges
      .filter((e: { from: string }) => e.from === adDecision.id)
      .map((e: { guard?: string }) => e.guard);
    expect(adGuards).toEqual(['g1', 'g2', 'g3', undefined]);

    const sdDoc = JSON.parse(generateProcessDiagram({
      ...project,
      source: fourWay,
      context: {
        interactions: {
          i1: { from: 'A', to: 'B' },
          i2: { from: 'B', to: 'A' },
          i3: { from: 'A', to: 'C' },
          i4: { from: 'C', to: 'A' },
        },
      },
    }, 'sequence').file);
    const altFrame = sdDoc.fragments.find((f: { type: string }) => f.type === 'alt');
    expect(altFrame.operands.map((op: { guard?: string }) => op.guard)).toEqual(['g1', 'g2', 'g3', undefined]);
  });

  it('checks attribute bodies in the enclosing role for IOD', () => {
    const result = checkProcess('([interrupt[e: raise["Fail"]]]: i1)', 'IOD');
    expect(result.compatible).toBe(false);
    expect(result.diagnostics.map(d => d.text)).toEqual(['interrupt[e: raise["Fail"]]', 'raise']);
  });

  it('ignores equation-like lines inside brackets and preserves caller definition kinds', () => {
    const multiline = 'i1 alt[a,\nb = 1] i2';
    expect(checkProcessDocument(multiline, 'SD')).toMatchObject({ validSyntax: true, compatible: true });
    const typed = checkProcessDocument(
      'RejectPayment = i2\nMain = ref RejectPayment',
      'IOD',
      { definitions: { RejectPayment: { kind: 'AD', source: 'i2' } } },
    );
    expect(typed.diagnostics).toMatchObject([{ code: 'PROCESS_REFERENCE_TYPE', text: 'RejectPayment' }]);
  });

  it('validates legacy augmented behavior[ref ...] targets and suggests SD/AD alternatives', () => {
    const missing = checkProcess('(-,-,name[i1],behavior[ref MissingProc])', 'SD');
    expect(missing.diagnostics).toMatchObject([{ code: 'PROCESS_UNDEFINED_REFERENCE', text: 'MissingProc' }]);
    expect(formatProcessDiagnostic(checkProcess('i1 seq i2', 'AD').diagnostics[0])).toContain('Sequence Diagram');
    expect(formatProcessDiagnostic(checkProcess('raise["Fail"]', 'SD').diagnostics[0])).toContain('Activity Diagram');
  });
});

