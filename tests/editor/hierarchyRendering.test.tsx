/** Static markup checks; the test environment is plain node (no DOM). */
import { describe, expect, it } from 'vitest';
import { backend } from '../../src/editor/backend';
import type { StateMachineDocument } from '../../src/types/graph';
import { nested } from '../fixtures/hierarchy';
import { sampleDoc } from './sampleDoc';
import { collapsedDoc, draw, expectBendHandles, expectCollapsedRegion } from './canvasFixture';

describe('DiagramCanvas', () => {
  it('marks eligibility on state nodes and highlights only the active boundary', () => {
    const doc = nested(true);
    const html = draw(doc, null, 'outer', new Map([
      ['S1', 'removable'],
      ['S2', 'fixed'],
      ['S3', 'addable'],
      ['S4', 'unavailable'],
    ]));
    expect(html).toContain('class="region-outline region-outline-active"');
    expect(html).toContain('data-node-id="S1" data-kind="state" data-eligibility="removable"');
    expect(html).toContain('data-node-id="S2" data-kind="state" data-eligibility="fixed"');
    expect(html).toContain('data-node-id="S3" data-kind="state" data-eligibility="addable"');
    expect(html).toContain('data-node-id="S4" data-kind="state" data-eligibility="unavailable"');
    expect(draw(doc)).not.toMatch(/data-eligibility|region-outline-active/);
    const collapsed = draw(backend.toggleRegionCollapse(doc, 'inner', true), null, 'outer',
      new Map([['inner', 'removable']]),
    );
    expect(collapsed).toContain('class="node collapsed" data-node-id="inner"');
    expect(collapsed).not.toContain('data-eligibility');
  });

  it('draws expanded regions with rounded dotted outlines, states as rectangles and edges with arrows', () => {
    const html = draw(nested());
    expect(html).toMatch(/<rect\b[^>]*\brx="[0-9.]+"[^>]*\bstroke-dasharray="0 5"[^>]*\bstroke-linecap="round"/);
    expect(html).toContain('data-node-id="S2"');
    expect(html).toContain('marker-end="url(#arrow)"');
    expect(html).not.toContain('<circle');
  });

  it.each([
    { name: 'nested regions', createDoc: () => nested() },
    { name: 'equal-membership regions', createDoc: () => nested(true) },
  ])('draws $name parent first with their own committed bounds', ({ createDoc }) => {
    const fixture = createDoc();
    // Supply the child first so the assertion exercises the canvas sorting.
    const doc = { ...fixture, regions: [...fixture.regions].reverse() };
    const graph = backend.projectVisibleGraph(doc);
    const boundaries = [...draw(doc).matchAll(/data-region-id="([^"]+)"[^>]*>\s*<rect\b([^>]*)>/g)];

    expect(boundaries.map(([, id]) => id)).toEqual(['outer', 'inner']);
    for (const [, id, attributes] of boundaries) {
      const region = graph.regions.find((candidate) => candidate.id === id)!;
      expect(attributes).toContain(`x="${region.x}"`);
      expect(attributes).toContain(`y="${region.y}"`);
      expect(attributes).toContain(`width="${region.width}"`);
      expect(attributes).toContain(`height="${region.height}"`);
    }
  });

  it('uses an invisible continuous stroke along each outline without covering the region interior', () => {
    const html = draw(nested(true));
    const targets = [...html.matchAll(
      /data-region-id="([^"]+)"[^>]*>\s*<rect\b([^>]*)(?:\/>|><\/rect>)\s*<rect\b([^>]*)>/g,
    )];
    expect(targets.map(([, id]) => id)).toEqual(['outer', 'inner']);
    for (const [, , outline, hit] of targets) {
      expect(outline).toContain('pointer-events="none"');
      expect(hit).toContain('class="region-hit"');
      expect(hit).toContain('fill="none"');
      expect(hit).toContain('stroke="transparent"');
      expect(hit).toContain('stroke-width="10"');
      expect(hit).toContain('pointer-events="stroke"');
      expect(hit).not.toContain('stroke-dasharray');
      const geometry = /\s(?:x|y|width|height|rx)="[^"]+"/g;
      expect(hit.match(geometry)).toEqual(outline.match(geometry));
    }
    expect(html.lastIndexOf('class="region-hit"')).toBeLessThan(html.indexOf('data-edge-id='));
    expect(html.lastIndexOf('class="region-hit"')).toBeLessThan(html.indexOf('data-node-id='));
  });

  // Exercise the same rendering invariants after persistence, not a second
  // rendering of the in-memory document already covered in rendering.test.
  const reopen = (doc: StateMachineDocument) =>
    backend.loadSavedDocument(backend.exportDocument(doc));

  it('restores a collapsed region without exposing hidden contents or hit targets', () => {
    expectCollapsedRegion(reopen(collapsedDoc()));
  });

  it('restores bend handles only for non-redirected selected edges', () => {
    expectBendHandles(reopen(sampleDoc()), reopen(collapsedDoc()));
  });
});

describe('DiagramCanvas modification mode (mock rendering)', () => {
  const activeIds = (html: string) =>
    [...html.matchAll(/data-region-id="([^"]+)"[^>]*>\s*<rect\b[^>]*class="region-outline region-outline-active"/g)]
      .map(([, id]) => id);

  it('keeps normal outlines for omitted, null, unknown and hidden active IDs', () => {
    const doc = nested();
    const normal = draw(doc);
    expect(activeIds(normal)).toEqual([]);
    expect(draw(doc, null, null)).toBe(normal);
    expect(draw(doc, null, 'unknown')).toBe(normal);

    const collapsed = backend.toggleRegionCollapse(doc, 'outer', true);
    expect(draw(collapsed, null, 'inner')).toBe(draw(collapsed));
  });

  it.each([
    { name: 'nested regions', doc: nested() },
    { name: 'equal-membership regions', doc: nested(true) },
  ])('highlights each target by ID in $name without changing other SVG attributes', ({ doc }) => {
    const normal = draw(doc);
    for (const id of ['outer', 'inner']) {
      const active = draw(doc, null, id);
      expect(activeIds(active)).toEqual([id]);
      expect(active.replace(' region-outline-active', '')).toBe(normal);
    }
  });

  it('renders only committed bounds through proposal changes, failure, reject and accept', () => {
    // Mock O3 state. Only the committed document and active ID reach the canvas.
    const session = {
      committedDoc: nested(),
      activeId: 'inner',
      proposedMembers: ['S2', 'S3'],
    };
    const render = ({ committedDoc, activeId }: {
      committedDoc: StateMachineDocument;
      activeId: string | null;
    }) => draw(committedDoc, null, activeId);
    const normal = draw(session.committedDoc);
    const editing = render(session);
    expect(activeIds(editing)).toEqual(['inner']);
    expect(editing.replace(' region-outline-active', '')).toBe(normal);

    const added = { ...session, proposedMembers: ['S1', ...session.proposedMembers] };
    const removed = { ...session, proposedMembers: session.proposedMembers.slice(0, 1) };
    expect(render(added)).toBe(editing);
    expect(render(removed)).toBe(editing);

    const failedSave = { ...removed };
    expect(render(failedSave)).toBe(editing);
    expect(render({ ...failedSave, activeId: null })).toBe(normal);

    const committedDoc = {
      ...session.committedDoc,
      regions: session.committedDoc.regions.map((region) =>
        region.id === 'inner' ? { ...region, width: 120 } : region,
      ),
    };
    const accepted = render({ committedDoc, activeId: null });
    expect(activeIds(accepted)).toEqual([]);
    expect(accepted).not.toBe(normal);
    expect(accepted).toMatch(
      /data-region-id="inner"[^>]*>\s*<rect\b[^>]*width="120"[^>]*class="region-outline"[^<]*(?:<\/rect>)?\s*<rect\b[^>]*width="120"[^>]*class="region-hit"/,
    );
  });
});
