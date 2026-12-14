import { describe, expect, it } from 'vitest';
import { backend } from '../../src/editor/backend';
import { loadActivityLib } from '../activity/loadActivityLib.js';
import { detectDiagramKind } from '../../src/shared/diagramContract';
import { computeInitialLayout } from '../../src/sequence/layout/layoutEngine.js';
import { moveLifeline, moveMessage } from '../../src/sequence/editor/editorState.js';
import { parseImportedJson, serializeLayout } from '../../src/sequence/persistence/storage.js';
import { regionValidation } from '../../src/model/regionValidation';

const AD = loadActivityLib('model.js');
const AH = loadActivityLib('hierarchy.js');

// Identical directed topology for the two node/edge layout engines.
// Sequence uses each graph vertex as a lifeline and each directed edge as a
// message occurrence; its x/y values have different semantics, not graph ranks.
const graphs = [
  {
    name: 'linear',
    nodes: ['A', 'B', 'C', 'D'],
    arcs: [
      ['A', 'B'],
      ['B', 'C'],
      ['C', 'D'],
    ],
  },
  {
    name: 'diamond',
    nodes: ['A', 'B', 'C', 'D'],
    arcs: [
      ['A', 'B'],
      ['A', 'C'],
      ['B', 'D'],
      ['C', 'D'],
    ],
  },
  {
    name: 'feedback',
    nodes: ['A', 'B', 'C', 'D'],
    arcs: [
      ['A', 'B'],
      ['B', 'C'],
      ['C', 'B'],
      ['C', 'D'],
    ],
  },
  {
    name: 'crossing',
    nodes: ['A', 'B', 'C', 'D', 'E', 'F'],
    arcs: [
      ['A', 'D'],
      ['B', 'F'],
      ['C', 'E'],
      ['A', 'F'],
      ['B', 'E'],
      ['C', 'D'],
    ],
  },
];
// Systematically combine shortcuts, a back edge and a repeated endpoint
// pair. The mask is a reproducible counterexample, not a random seed.
function topology(mask) {
  const optional = [
    ['A', 'C'],
    ['B', 'D'],
    ['D', 'B'],
    ['A', 'B'],
  ];
  return {
    name: 'mask-' + mask,
    nodes: ['A', 'B', 'C', 'D'],
    arcs: [['A', 'B'], ['B', 'C'], ['C', 'D'], ...optional.filter((_, i) => mask & (1 << i))],
  };
}

const edges = (graph) => graph.arcs.map(([s, t], i) => ({ id: 'e' + i, s, t }));
const smInput = (graph) => ({
  nodes: graph.nodes.map((id) => ({ id, label: id })),
  edges: edges(graph).map(({ id, s, t }) => ({ id, source: s, target: t })),
  regions: [],
});
const adInput = (graph) => ({
  lanes: [{ id: 'main', name: 'Main' }],
  nodes: graph.nodes.map((id) => ({ id, label: id, type: 'action', lane: 'main' })),
  edges: edges(graph).map(({ id, s, t }) => ({ id, from: s, to: t, kind: 'control' })),
});
const sdInput = (graph) => ({
  diagramId: 'gh-' + graph.name,
  lifelines: graph.nodes.map((id) => ({ id, label: id })),
  messages: edges(graph).map(({ id, s, t }) => ({
    id,
    interaction: id,
    sender: s,
    receiver: t,
    label: id,
    type: 'synchronous',
  })),
  fragments: [],
});
const byEdgeId = (a, b) => a[0].localeCompare(b[0]);
const nodeGeometry = (d) => d.nodes.map((n) => [n.id, n.x, n.y, n.width, n.height]);
const signature = (nodes, links, from, to) => ({
  ids: nodes.map((n) => n.id).sort(),
  edges: links.map((e) => [e.id, e[from], e[to]]).sort(byEdgeId),
});
const expected = (g) => ({ ids: [...g.nodes].sort(), edges: edges(g).map((e) => [e.id, e.s, e.t]).sort(byEdgeId) });
const adapters = [
  {
    kind: 'state-machine',
    load: (g) => backend.computeLayout(backend.importExternalGraph(smInput(g))).document,
    semantic: (d) => signature(d.nodes, d.edges, 'source', 'target'),
    geometry: nodeGeometry,
    edit: (d) => {
      const n = d.nodes.find((n) => n.id === 'A');
      return backend.moveNode(d, n.id, n.x + 35, n.y + 45);
    },
    save: (d) => backend.exportDocument(d),
    reopen: (text) => backend.loadSavedDocument(text),
    assertNative: (d) => {
      expect(backend.evaluateLayout(d).nodeOverlaps).toBe(0);
      for (const e of d.edges)
        for (const p of e.waypoints) expect(Number.isFinite(p.x) && Number.isFinite(p.y)).toBe(true);
    },
  },
  {
    kind: 'activity',
    load: (g) => AD.prepare(adInput(g)).doc,
    semantic: (d) => signature(d.nodes, d.edges, 'from', 'to'),
    geometry: nodeGeometry,
    edit: (d) => {
      const n = d.nodes.find((n) => n.id === 'A');
      AD.moveNode(d, n.id, n.x + 35, n.y + 45);
      return d;
    },
    save: (d) => JSON.stringify(AD.serialize(d)),
    reopen: (text) => AD.prepare(JSON.parse(text)).doc,
    assertNative: (d) => {
      for (const e of d.edges) {
        const pts = AD.edgePoints(d, e);
        expect(pts.length).toBeGreaterThanOrEqual(2);
        for (const p of pts) expect(Number.isFinite(p.x) && Number.isFinite(p.y)).toBe(true);
      }
    },
  },
  {
    kind: 'sequence',
    load: (g) => computeInitialLayout(sdInput(g)),
    semantic: (d) => signature(d.lifelines, d.messages, 'sender', 'receiver'),
    geometry: (d) => [...d.lifelines.map((n) => [n.id, n.x]), ...d.messages.map((n) => [n.id, n.y])],
    edit: (d) => {
      const last = d.lifelines.at(-1);
      return moveMessage(moveLifeline(d, 'A', last.x + 180), 'e0', d.messages[0].y + 40);
    },
    save: serializeLayout,
    reopen: (text) => parseImportedJson(text, computeInitialLayout).model,
    assertNative: (d) => {
      const xs = d.lifelines.map((l) => l.x);
      for (let i = 1; i < xs.length; i++) expect(xs[i]).toBeGreaterThan(xs[i - 1]);
      for (const m of d.messages) expect(Number.isFinite(m.y)).toBe(true);
    },
  },
];
describe.each(adapters)('native editor contract: $kind', (adapter) => {
  it.each(graphs)('$name auto-layout retains endpoints and finite geometry', (graph) => {
    const doc = adapter.load(graph);
    expect(adapter.semantic(doc)).toEqual(expected(graph));
    for (const row of adapter.geometry(doc))
      for (const value of row.slice(1)) expect(Number.isFinite(value)).toBe(true);
    adapter.assertNative(doc);
  });
  it('retains a large chain through layout, edit and reload', () => {
    const nodes = Array.from({ length: 128 }, (_, i) => i ? 'N' + i : 'A');
    const arcs = nodes.slice(1).map((to, i) => [nodes[i], to]);
    checkEdits({ name: 'large-chain', nodes, arcs }, 1);
  }, 15000);

  function checkEdits(graph, rounds) {
    let doc = adapter.load(graph);
    const target = expected(graph);
    for (let i = 0; i < rounds; i++) {
      const before = new Map(adapter.geometry(doc).map(([id, ...coords]) => [id, coords]));
      const edited = adapter.edit(doc);
      const geometry = adapter.geometry(edited);
      const after = new Map(geometry.map(([id, ...coords]) => [id, coords]));
      // A successful move must affect its intended target, not just some
      // layout field. AD may clamp x at a lane boundary; y is unconstrained.
      if (adapter.kind === 'sequence') {
        expect(after.get('A')[0]).toBeGreaterThan(before.get('A')[0]);
        expect(after.get('e0')[0]).toBe(Math.round(before.get('e0')[0] + 40));
      } else {
        const y = before.get('A')[1] + 45;
        expect(after.get('A')[1]).toBe(adapter.kind === 'activity' ? Math.round(y) : y);
      }
      expect(adapter.semantic(edited)).toEqual(target);
      const text = adapter.save(edited);
      expect(detectDiagramKind(JSON.parse(text))).toBe(adapter.kind);
      doc = adapter.reopen(text);
      expect(adapter.semantic(doc)).toEqual(target);
      expect(adapter.geometry(doc)).toEqual(geometry);
    }
  }

  it.each(graphs)(
    '$name edit, save, Smart Open routing and reload retain semantics and user coordinates',
    (graph) => {
      checkEdits(graph, 1);
    },
  );
  it('preserves endpoint multiplicity and coordinates over repeated edit/reopen cycles', () => {
    for (let mask = 0; mask < 16; mask++) {
      try {
        checkEdits(topology(mask), 2);
      } catch (error) {
        throw new Error('Failed graph mask ' + mask + ': ' + error.message, { cause: error });
      }
    }
  });
});

describe('hierarchy contracts keep independent semantics', () => {
  it('SMD collapse/expand of nested regions preserves graph identity, coordinates and save/restore', () => {
    const initial = backend.computeLayout(
      backend.importExternalGraph({
        ...smInput(graphs[0]),
        regions: [
          { id: 'outer', children: ['A', 'inner'] },
          { id: 'inner', children: ['B', 'C'] },
        ],
      }),
    ).document;
    const before = adapters[0].semantic(initial),
      geometry = adapters[0].geometry(initial);
    const collapsed = backend.toggleRegionCollapse(initial, 'outer', true);
    expect(backend.projectVisibleGraph(collapsed).nodes.some((n) => n.id === 'A')).toBe(false);
    const reopened = backend.loadSavedDocument(backend.exportDocument(collapsed));
    expect(reopened.regions.find((r) => r.id === 'outer').collapsed).toBe(true);
    const expanded = backend.toggleRegionCollapse(reopened, 'outer', false);
    expect(adapters[0].semantic(expanded)).toEqual(before);
    expect(adapters[0].geometry(expanded)).toEqual(geometry);
  });
  it('AD creates nested activity membership, rejects partial edits, and round-trips boundaries', () => {
    const doc = adapters[1].load(graphs[0]),
      before = adapters[1].semantic(doc);
    const outer = AH.create(doc, 'A'),
      inner = AH.create(doc, null, 'nested', outer.id);
    AH.accept(doc, inner, ['B', 'C']);
    expect(AH.proposal(doc, inner, ['A', 'C']).ok).toBe(false);
    const reopened = adapters[1].reopen(adapters[1].save(doc));
    expect(AH.list(reopened)).toEqual(AH.list(doc));
    expect(adapters[1].semantic(reopened)).toEqual(before);
    expect(AH.get(reopened, inner.id).parentId).toBe(outer.id);
  });
  it('SD nested fragment membership and boundaries survive a geometry edit and JSON round-trip', () => {
    const raw = sdInput(graphs[0]);
    raw.fragments = [
      { id: 'outer', type: 'opt', messageIds: ['e0', 'e1', 'e2'] },
      { id: 'inner', parentId: 'outer', type: 'loop', messageIds: ['e1'] },
    ];
    const doc = computeInitialLayout(raw),
      moved = moveMessage(doc, 'e1', doc.messages[1].y + 40);
    const restored = adapters[2].reopen(adapters[2].save(moved));
    expect(restored.fragments).toEqual(moved.fragments);
    const outer = restored.fragments.find((f) => f.id === 'outer'),
      inner = restored.fragments.find((f) => f.id === 'inner');
    expect(inner.parentId).toBe(outer.id);
    expect(inner.x).toBeGreaterThanOrEqual(outer.x);
    expect(inner.y).toBeGreaterThanOrEqual(outer.y);
    expect(inner.x + inner.width).toBeLessThanOrEqual(outer.x + outer.width);
    expect(inner.y + inner.height).toBeLessThanOrEqual(outer.y + outer.height);
  });
  it('SMD and AD independently reject disconnected proposed membership', () => {
    // Validate the same disconnected B/D proposal; each native API owns its rules.
    const sm = adapters[0].load(graphs[0]);
    expect(
      regionValidation.validate(sm, { parentId: null }, { entryStateId: 'B', memberStateIds: ['B', 'D'] })
        .result.ok,
    ).toBe(false);
    const ad = adapters[1].load(graphs[0]);
    expect(AH.validate(ad, ['B', 'D'], 'B').ok).toBe(false);
  });
});

it('keeps sparse sequence fragments aligned across 2048 messages', () => {
  const input = sdInput({
    name: 'sparse',
    nodes: ['A', 'B'],
    arcs: Array.from({ length: 2048 }, () => ['A', 'B']),
  });
  input.fragments = Array.from({ length: 256 }, (_, i) => ({
    id: 'f' + i,
    operator: 'opt',
    parentId: null,
    messageIds: ['e' + (8 * i + 3), 'e' + (8 * i + 4)],
  }));
  const { messages, fragments } = computeInitialLayout(input);
  expect(messages).toHaveLength(2048);
  expect(fragments).toHaveLength(256);
  fragments.forEach(({ y, height }, i) => {
    const start = 8 * i + 3;
    expect(messages[start - 1].y).toBeLessThan(y);
    expect(messages[start].y).toBeGreaterThan(y);
    expect(messages[start + 1].y).toBeLessThan(y + height);
    expect(messages[start + 2].y).toBeGreaterThan(y + height);
  });
});
