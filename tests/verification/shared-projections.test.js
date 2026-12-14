import { expect, it } from 'vitest';
import { parseProgram } from '../../src/conversion/core/language/parser';
import { provideConversionDocument } from '../../src/conversion/core/semantic';
import { conversionDocumentFromSyntaxAst } from '../../src/conversion/core/converters/from-syntax-ast';
import { formatMessageLabel, computeLifelineHeaderWidth } from '../../src/sequence/renderer/sequenceSvgRenderer.js';

it('projects region attributes without source spans or shared event arrays', () => {
  const { ast, diagnostics } = parseProgram('System = (["Active", defer[pause], invariant[ready]]: a . C)');
  expect(diagnostics).toEqual([]);
  for (const convert of [provideConversionDocument, conversionDocumentFromSyntaxAst]) {
    const attrs = convert(ast).equations[0].expression.attributes;
    expect(attrs).toEqual([
      { kind: 'name', value: 'Active' },
      { kind: 'defer', events: ['pause'] },
      { kind: 'invariant', condition: 'ready' },
    ]);
    attrs[1].events.push('extra');
    expect(ast.equations[0].expression.attributes[1].events).toEqual(['pause']);
  }
});

it('preserves guarded labels and header sizing through the public renderer API', () => {
  expect(formatMessageLabel({ guard: ' [ok] ', interaction: 'pay' })).toBe('[ok] pay');
  expect(formatMessageLabel({ guard: 'ok', label: ' pay ' })).toBe('[ok] pay');
  expect(formatMessageLabel({ guard: 'ok' })).toBe('[ok]');
  expect(computeLifelineHeaderWidth({ name: 'A' })).toBe(96);
  expect(computeLifelineHeaderWidth({ name: 'A', headerWidth: 50 })).toBe(50);
  expect(computeLifelineHeaderWidth({ role: 'long_stereotype_for_layout' })).toBeGreaterThan(96);
});
