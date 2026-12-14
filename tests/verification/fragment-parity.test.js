import { describe, expect, it } from 'vitest';
import { parse } from '../../src/sequence/pretty/parser.js';
import { parseProgram } from '../../src/conversion/core/language/parser';
import { provideConversionDocument } from '../../src/conversion/core/semantic';
import { conversionDocumentFromSyntaxAst } from '../../src/conversion/core/converters/from-syntax-ast';
import { convertSource } from '../../src/conversion/core/application/workflow';

const cases = [
  ["opt[狀態 == 'a,b]']", { guard: "狀態 == 'a,b]'" }],
  ['break[inSet(x, {a,b})]', { guard: 'inSet(x, {a,b})' }],
  ['loop(*)', { bounds: '0,*' }],
  ['consider[付款,取消]', { interactions: ['付款', '取消'] }],
  ['neg', { traceClassification: 'negative' }],
  ['assert[ready]', { guard: 'ready', traceClassification: 'asserted' }],
  ['opt[ready]', { guard: 'ready' }],
  ['break[blocked]', { guard: 'blocked' }],
  ['critical', {}],
  ['ignore[a,b]', { interactions: ['a', 'b'] }],
  ['consider[a]', { interactions: ['a'] }],
  ['loop', {}],
  ['loop(3)', { bounds: '0,3' }],
  ['loop(1,*)[ok(x,y)]', { bounds: '1,*', guard: 'ok(x,y)' }],
  ['loop(0,2)[items[i] != "a,b"]', { bounds: '0,2', guard: 'items[i] != "a,b"' }],
];

describe('Sequence fragment parity', () => {
  it.each(cases)('%s preserves the same header through both converter adapters', (header, expected) => {
    const expression = '(' + header + ': a . C)';
    const native = parse(expression);
    const source = 'System = ' + expression;
    const { ast, diagnostics } = parseProgram(source);
    expect(diagnostics).toEqual([]);
    const shared = ast.equations[0].expression;
    expect(shared.kind).toBe('CombinedFragment');
    expect(shared.operator).toBe(native.op);
    expect(shared.guard).toBe(native.guards[0]);
    expect(shared.interactions ?? []).toEqual(native.filter);
    expect(shared.bounds ?? '').toBe(native.bounds);
    expect(source.slice(shared.span.start.offset, shared.span.end.offset)).toBe(expression);
    for (const node of [shared, ...[provideConversionDocument, conversionDocumentFromSyntaxAst]
      .map(fn => fn(ast).equations[0].expression.payload)]) {
      expect(node).toMatchObject({ operator: native.op, ...expected });
      expect(node.traceClassification).toBe(expected.traceClassification);
    }
    for (const target of ['AD', 'SMD']) {
      const result = convertSource(source, 'SD', target);
      expect(result.status).not.toBe('syntax_error');
      expect(result.status).not.toBe('success');
      expect(result.diagnostics.length).toBeGreaterThan(0);
      expect(result.output).toBeFalsy();
    }
  });
  it.each(['opt[{a,b]', 'opt[x)]', 'loop(2,1)', 'ignore', 'opt[]', 'opt[a,b]', 'break', 'ignore[]', 'ignore[a,]', 'consider[a b]',
    'loop(3,1)', 'loop(*,2)', 'loop(-1)', 'loop(2,)', 'critical[x]', 'assert[x,y]'])(
    'both parsers reject malformed %s', header => {
      const expression = '(' + header + ': a . C)';
      expect(() => parse(expression)).toThrow();
      expect(parseProgram('System = ' + expression).diagnostics.length).toBeGreaterThan(0);
    });
  it('preserves nested guard scope', () => {
    const result = parseProgram('System = (opt[outer]: (loop(2)[inner]: a . C))');
    expect(result.diagnostics).toEqual([]);
    expect(result.ast.equations[0].expression).toMatchObject({
      operator: 'opt', guard: 'outer', expression: { operator: 'loop', bounds: '0,2', guard: 'inner' },
    });
  });
  it('uses Unicode identifiers without losing source offsets across CRLF', () => {
    const source = '訂單 = 付款 . C\r\n確認 = (opt[已付]: 𐐀收據 . C)';
    const { ast, diagnostics } = parseProgram(source);
    expect(diagnostics).toEqual([]);
    const node = ast.equations[1].expression;
    expect(node.span.start.line).toBe(2);
    expect(source.slice(node.span.start.offset, node.span.end.offset)).toBe('(opt[已付]: 𐐀收據 . C)');
    expect(parse('(opt[已付]: 𐐀收據 . C)').guards).toEqual([node.guard]);
  });
  it('keeps existing non-header identifiers legal', () => {
    expect(parseProgram('loop = (opt . critical . C)').diagnostics).toEqual([]);
  });
});
