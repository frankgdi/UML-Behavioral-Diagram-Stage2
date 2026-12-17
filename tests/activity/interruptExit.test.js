import { expect, it } from 'vitest';
import { loadActivityLib } from './loadActivityLib';

const U = loadActivityLib('uml-bridge.js');
const M = loadActivityLib('model.js');
const AD = U.PrettyAD;
const sample = U.examples().find(ex => ex.name === 'Two exits, one interrupt');
const project = (pa, context, layout) => M.prepare(U.fromProcessAlgebra(pa, context, layout)).doc;

function check(doc, id) {
  const model = M.toDrawing(doc);
  const edges = AD.renderer.complete(model).edges;
  expect(edges.filter(e => e.kind === 'interrupt').map(e => e.id)).toEqual([id]);
  expect(edges.filter(e => e.lightning).map(e => e.id)).toEqual([id]);
  const svg = U.exportSVG(model);
  expect(svg.match(/data-kind="interrupt"/g)).toHaveLength(1);
  const path = svg.split('<path ').find(p => p.includes('data-edge="' + id + '"')).split('/>')[0];
  expect(path.match(/L/g)).toHaveLength(edges.find(e => e.id === id).points.length + 3);
}

it.each(['structured', 'smart'])('rebinds repeated uses without copying routes: %s', layout => {
  const doc = project(sample.pa, sample.context, layout);
  expect(doc.nodes.filter(n => n.interaction === 'i1').map(n => n.id)).toEqual(['n1', 'n2']);
  expect(doc.edges.find(e => e.kind === 'interrupt').from).toBe('n2');
  check(doc, 'e3');
  const count = doc.edges.length;
  U.assignInterrupt(doc, 'r1', 'n3', 'e2');
  const saved = JSON.parse(JSON.stringify(M.serialize(doc)));
  check(M.prepare(saved).doc, 'e2');
  const { processAlgebra, context } = saved.meta.source;
  const fresh = project(processAlgebra, context, layout);
  expect(fresh.edges).toHaveLength(count);
  check(fresh, 'e2');
  U.assignInterrupt(fresh, 'r1', 'n3', 'e3');
  check(project(processAlgebra, fresh.meta.source.context, layout), 'e3');
  expect(sample.context.interruptExits[0].edgeId).toBe('e3');
});

it('rejects internal, unknown and mismatched bindings without mutating the graph', () => {
  const doc = project(sample.pa, sample.context, 'structured');
  const original = JSON.stringify(doc);
  for (const id of ['e1', 'e4', 'missing']) {
    expect(() => U.assignInterrupt(doc, 'r1', 'n3', id)).toThrow();
    expect(JSON.stringify(doc)).toBe(original);
  }
  expect(() => project(sample.pa, { interruptExits: [{ ...sample.context.interruptExits[0], from: 'n1' }] }, 'smart')).toThrow();
});

it('tracks the selected nested boundary on reroute and movement; clears stale marks', () => {
  const box = { kind: 'interruptible', members: ['a'], x: 0, y: 0, w: 80, h: 80 };
  const outer = { ...box, id: 'outer', w: 160, h: 160 };
  const edge = { kind: 'interrupt', source: 'a', target: 'b', interruptRegionId: 'outer', points: [[40,40],[200,40]] };
  const route = () => AD.geometry.routeAll({ nodes: [], regions: [{...box, id:'inner'},outer], edges:[edge] });
  route();
  expect(edge.lightning).toEqual([160,40]);
  outer.x = 10;
  edge.points = [[40,40],[40,70],[200,110]];
  route();
  expect(edge.lightning).toEqual([170,102.5]);
  edge.points = [[40,40],[60,60]];
  route();
  expect(edge.lightning).toBeUndefined();
  edge.kind = 'control';
  edge.lightning = [50,50];
  route();
  expect(edge.lightning).toBeUndefined();
});

it('keeps both exits distinct after moving the boundary and rerouting both paths', () => {
  const doc = project(sample.pa, sample.context, 'structured');
  const model = M.toDrawing(doc);
  const region = model.regions[0];
  const exits = model.edges.filter(e => ['e2', 'e3'].includes(e.id));
  for (const selected of ['e3', 'e2']) {
    region.x += 20;
    region.y += 15;
    exits.forEach((e, i) => {
      const x = region.x + 45 + 30 * i;
      const y = region.y + region.h;
      e.points = [[x, y - 32], [x, y + 32], [x + 30, y + 32]];
    });
    const routed = AD.renderer.complete(model).edges.filter(e => e.lightning);
    expect(routed.map(e => e.id)).toEqual([selected]);
    expect(routed[0].lightning[1]).toBe(region.y + region.h);
    const record = { regionId: 'r1', triggerId: 'n3', edgeId: 'e2', from: 'n3', to: 'n4' };
    AD.interrupts.bindExit(model, record);
  }
});

it.each(['structured', 'smart'])('retains the bundled examples through %s projection and SVG export', layout => {
  const examples = U.examples().filter(ex => !ex.category.startsWith('Invalid'));
  expect(examples.length).toBeGreaterThanOrEqual(31);
  for (const ex of examples) {
    const doc = project(ex.pa, ex.context, layout);
    const reopened = M.prepare(M.serialize(doc)).doc;
    const model = M.toDrawing(reopened);
    expect(U.exportSVG(model), ex.name).toContain('<svg');
    expect(reopened.edges.map(e => e.id)).toEqual(doc.edges.map(e => e.id));
    if (ex.name.startsWith('T8 ')) {
      expect(AD.renderer.complete(model).edges.filter(e => e.lightning)).toHaveLength(1);
    }
  }
});
