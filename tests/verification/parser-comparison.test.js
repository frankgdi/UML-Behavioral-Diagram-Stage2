import { describe, expect, it } from 'vitest';
import { parseProgram } from '../../src/conversion/core/language/parser';
import { parse as parseSequence } from '../../src/sequence/pretty/parser.js';
import { loadActivityLib } from '../activity/loadActivityLib.js';

const AD = loadActivityLib('pad/node-entry.js');
const sequence = (...items) => ['seq', ...items.flatMap(x => x[0] === 'seq' ? x.slice(1) : [x])];
const interaction = name => ['interaction', name];
const terminal = symbol => ['terminal', symbol === '0' || symbol === '◉' ? 'stop' : 'continue'];
function shared(node) {
  switch (node.kind) {
    case 'Parenthesized': return shared(node.expression);
    case 'Interaction': return interaction(node.name);
    case 'Terminal': return terminal(node.marker);
    case 'Continuation': return terminal(node.marker);
    case 'Reference': return ['ref', node.target];
    case 'Sequence': case 'ContinuationChain': return sequence(...node.elements.map(shared));
    case 'Alternative': return ['alt', ...node.branches.map(shared)];
    case 'Parallel': return ['par', ...node.branches.map(shared)];
    default: throw Error('No common-subset mapping for ' + node.kind);
  }
}
function activity(node) {
  switch (node.type) {
    case 'prefix': return sequence(interaction(node.id), activity(node.next));
    case 'sequence': return sequence(...node.branches.map(activity));
    case 'alt': case 'par': return [node.type, ...node.branches.map(activity)];
    case 'continue': case 'terminate': return terminal(node.symbol);
    case 'ref': return ['ref', node.name];
    default: throw Error('No common-subset mapping for ' + node.type);
  }
}
function sd(node) {
  switch (node.kind) {
    case 'message': return interaction(node.id);
    case 'sequence': return sequence(...node.items.map(sd));
    case 'terminal': return terminal(node.value);
    case 'ref': return ['ref', node.name];
    case 'fragment': return node.op === 'strict'
      ? sequence(...node.operands.map(sd))
      : [node.op, ...node.operands.map(sd)];
    default: throw Error('No common-subset mapping for ' + node.kind);
  }
}
function parseShared(expression) {
  const result = parseProgram('System = ' + expression);
  if (!result.ast || result.diagnostics.length) throw Error(result.diagnostics.map(x => x.message).join('; '));
  return result.ast.equations[0].expression;
}
// Keep parsing and semantic conversion separate. These are independent native
// parsers, with only the named-equation vs bare-expression entry adapted.
const engines = [
  ['shared R&S parser', parseShared, shared],
  ['PrettyAD parser', source => AD.parseProcessAlgebra(source), activity],
  ['PrettySD parser', parseSequence, sd],
];
const a = interaction('a'), b = interaction('b'), c = interaction('c');
const done = terminal('C'), stop = terminal('0');
const sharedCases = [
  ['one interaction', 'a . C', sequence(a, done)],
  ['ordered prefix chain', 'a . b . C', sequence(a, b, done)],
  ['strict order', 'a strict b . C', sequence(a, b, done)],
  ['explicit termination', 'a . 0', sequence(a, stop)],
  ['unicode continuation', 'a . ©', sequence(a, done)],
  ['unicode termination', 'a . ◉', sequence(a, stop)],
  ['alternative', '(a . C) alt (b . 0)', ['alt', sequence(a, done), sequence(b, stop)]],
  ['parallel', '(a . C) par (b . C)', ['par', sequence(a, done), sequence(b, done)]],
  ['nested branch', '((a . C) alt (b . C)) >> (c . C)', sequence(['alt', sequence(a, done), sequence(b, done)], sequence(c, done))],
  ['named reference', 'a . ref Next', sequence(a, ['ref','Next'])],
];
describe.each(engines)('common parser contract: %s', (_name, parse, normalize) => {
  it.each(sharedCases)('%s retains structure, identifiers and terminal symbols', (_label, input, expected) => {
    expect(normalize(parse(input))).toEqual(expected);
  });
  it.each(['a .', '(a . C', 'a . C alt', 'a . C )'])('rejects malformed input: %s', input => {
    expect(() => parse(input)).toThrow();
  });
});

describe('native parser capabilities (intentionally not identical)', () => {
  it('PrettyAD retains fork/join; PrettySD explicitly rejects AD syntax', () => {
    const expression = 'fork(a . C, b . C) >> join >> (c . C)';
    const ast = AD.parseProcessAlgebra(expression);
    expect(ast.branches.map(x => x.type)).toEqual(['fork', 'join', 'prefix']);
    expect(parseShared(expression).kind).toBe('ContinuationChain');
    expect(() => parseSequence(expression)).toThrow();
  });
  it('PrettySD and shared retain opt guards while AD remains specialized', () => {
    const expression = '(opt[ready]: a . C)';
    expect(parseSequence(expression)).toMatchObject({ kind: 'fragment', op: 'opt', guards: ['ready'] });
    expect(parseShared(expression)).toMatchObject({ kind: 'CombinedFragment', operator: 'opt', guard: 'ready' });
    expect(() => AD.parseProcessAlgebra(expression)).toThrow();
  });
  it('shared and PrettySD parsers both retain assert guards; PrettyAD rejects assert', () => {
    const expression = '(assert[ready]: a . C)';
    expect(parseSequence(expression)).toMatchObject({ kind: 'fragment', op: 'assert', guards: ['ready'] });
    expect(parseShared(expression)).toMatchObject({ kind: 'CombinedFragment', operator: 'assert', guard: 'ready' });
    expect(() => AD.parseProcessAlgebra(expression)).toThrow();
  });
  it('shared parser accepts named SMD equations and region attributes', () => {
    const ast = parseShared('(["Active", defer[pause]]: a . C)');
    expect(ast).toMatchObject({ kind: 'Region', attributes: [{ kind: 'name', value: 'Active' }, { kind: 'defer', events: ['pause'] }] });
  });
});
