import { describe, expect, it } from 'vitest';
import { detectDiagramKind } from '../../src/shared/diagramContract';
import { parseDrawing } from '../../src/shared/interactionOverview';

const format = 'interaction-overview-diagram';
const nodes = ['a', 'b'].map((id, x) => ({ id, x, y: 42, kind: 'Interaction Use', label: id }));
const flow = { id: 'f', from: 'a', to: 'b', label: '' };

describe('Interaction Overview JSON', () => {
  it('routes IOD files to the correct workspace', () => {
    expect(detectDiagramKind({ format })).toBe('interaction-overview');
  });
  it.each([undefined, 1])('opens version %s', (version) => {
    const drawing = { nodes, flows: [flow] };
    expect(parseDrawing(JSON.stringify({ format, version, ...drawing }))).toEqual(drawing);
  });
  it.each(['a', 'missing'])('rejects invalid destination %s', (to) => {
    expect(() => parseDrawing(JSON.stringify({ format, nodes, flows: [{ ...flow, to }] }))).toThrow();
  });
  it('rejects duplicate node IDs', () => {
    expect(() => parseDrawing(JSON.stringify({ format, nodes: [nodes[0], nodes[0]], flows: [] }))).toThrow();
  });
});
