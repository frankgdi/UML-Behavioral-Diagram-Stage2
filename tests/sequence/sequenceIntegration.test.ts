import { describe, expect, it } from 'vitest';
import { moveLifeline, moveMessage } from '../../src/sequence/editor/editorState.js';
import { computeInitialLayout } from '../../src/sequence/layout/layoutEngine.js';
import { hasFragmentTopGuard, isDirectOrContainedChild } from '../../src/sequence/layout/nesting.js';
import { computeLifelineHeaderWidth } from '../../src/sequence/renderer/sequenceSvgRenderer.js';
import { parseImportedJson, serializeLayout } from '../../src/sequence/persistence/storage.js';
import { prettyToRaw } from '../../src/sequence/pretty/adapter.js';
import prettyFragments from '../../src/sequence/pretty/fragments.json';
import prettyMessages from '../../src/sequence/pretty/messages.json';
import prettyWorkflow from '../../src/sequence/pretty/workflow.json';
import { BUILTIN_DEMOS } from '../../src/sequence/shared/demos.js';
import sixEleven from '../../src/sequence/shared/six-eleven.json';
import { detectDiagramKind } from '../../src/shared/diagramContract';

describe('Stage 2 Sequence integration (Groups J&K ce23186)', () => {
  it('bundles all 8 built-in demos (including 3 Pretty Sequence presets) without runtime fetch', () => {
    expect(BUILTIN_DEMOS).toHaveLength(8);
    for (const demo of BUILTIN_DEMOS) {
      const laidOut = computeInitialLayout(demo.raw);
      expect(laidOut.lifelines.length).toBeGreaterThan(0);
      expect(laidOut.messages.length).toBeGreaterThan(0);
    }
  });

  it('imports all 3 Pretty Sequence inputs via prettyToRaw and parseImportedJson', () => {
    for (const prettyInput of [prettyWorkflow, prettyMessages, prettyFragments]) {
      expect(detectDiagramKind(prettyInput)).toBe('sequence');
      const raw = prettyToRaw(prettyInput as { diagramId?: string; algebra: string; model: Record<string, unknown> });
      expect(raw.lifelines.length).toBeGreaterThan(0);

      const imported = parseImportedJson(JSON.stringify(prettyInput), computeInitialLayout);
      expect(imported.source).toBe('imported-pretty');
      expect(imported.model.messages.length).toBe(raw.messages.length);

      const serialized = serializeLayout(imported.model);
      const parsed = JSON.parse(serialized) as { format?: string; version?: number };
      expect(parsed.format).toBe('sequence-diagram');
      expect(parsed.version).toBe(1);
      expect(detectDiagramKind(parsed)).toBe('sequence');
    }
  });

  it('preserves endpoints, nested frame enclosure, and JSON round-trip on Six-Lifeline Editing Demo', () => {
    const initial = computeInitialLayout(sixEleven);
    expect(initial.lifelines.map((l) => l.id)).toEqual(['A', 'B', 'F', 'E', 'C', 'D']);

    const bLifeline = initial.lifelines.find((l) => l.id === 'B')!;
    const afterReorder = moveLifeline(initial, 'A', bLifeline.x + 80);
    expect(afterReorder.lifelines.findIndex((l) => l.id === 'A')).toBeGreaterThan(
      afterReorder.lifelines.findIndex((l) => l.id === 'B'),
    );

    const occ8 = afterReorder.messages.find((m) => m.id === 'occ8')!;
    const afterDragMsg = moveMessage(afterReorder, 'occ8', occ8.y + 120);

    const xByLifeline = new Map(afterDragMsg.lifelines.map((l) => [l.id, l.x]));
    const msgById = new Map(afterDragMsg.messages.map((m) => [m.id, m]));

    // Every message stays attached to its moved lifeline coordinates
    expect(afterDragMsg.messages).toHaveLength(11);
    for (const msg of afterDragMsg.messages) {
      expect(xByLifeline.has(msg.sender)).toBe(true);
      expect(xByLifeline.has(msg.receiver)).toBe(true);
    }

    // Every generated fragment encloses all of its member messages
    for (const frag of afterDragMsg.fragments) {
      if (frag.origin !== 'generated') continue;
      for (const msgId of frag.messageIds ?? []) {
        const msg = msgById.get(msgId)!;
        const x1 = xByLifeline.get(msg.sender)!;
        const x2 = xByLifeline.get(msg.receiver)!;
        expect(frag.x).toBeLessThanOrEqual(Math.min(x1, x2));
        expect(frag.x + frag.width).toBeGreaterThanOrEqual(Math.max(x1, x2));
        expect(frag.y).toBeLessThanOrEqual(msg.y);
        expect(frag.y + frag.height).toBeGreaterThanOrEqual(msg.y);
      }
    }

    // Outer `f-par` strictly encloses both corners of its nested `f-consider` child
    const par = afterDragMsg.fragments.find((f) => f.id === 'f-par')!;
    const consider = afterDragMsg.fragments.find((f) => f.id === 'f-consider')!;
    expect(par.x).toBeLessThan(consider.x);
    expect(par.y).toBeLessThan(consider.y);
    expect(par.x + par.width).toBeGreaterThan(consider.x + consider.width);
    expect(par.y + par.height).toBeGreaterThan(consider.y + consider.height);

    // JSON export & re-import round-trip preserves edited geometry identically
    const exported = serializeLayout(afterDragMsg);
    const reloaded = parseImportedJson(exported, computeInitialLayout);
    expect(reloaded.source).toBe('imported-layout');
    expect(reloaded.model.lifelines).toEqual(afterDragMsg.lifelines);
    expect(reloaded.model.messages).toEqual(afterDragMsg.messages);
    expect(reloaded.model.fragments).toEqual(afterDragMsg.fragments);
  });

  it('prevents text/tab overlaps across all 8 built-in sequence demos (nested tabs, headerNotes, guards, and dividers)', () => {
    for (const demo of BUILTIN_DEMOS) {
      const laidOut = computeInitialLayout(demo.raw);
      const showFrame = laidOut.showFrame !== false;
      const hasActor = laidOut.lifelines.some((l) => l.role === 'actor');
      const headerBottom = (showFrame ? 34 : 18) + 36 + (hasActor ? 16 : 0);
      const msgById = new Map(laidOut.messages.map((m) => [m.id, m]));

      // 0. Adjacent lifeline header boxes never overlap even with wide Pretty labels
      for (let i = 1; i < laidOut.lifelines.length; i += 1) {
        const prev = laidOut.lifelines[i - 1];
        const curr = laidOut.lifelines[i];
        const prevW = computeLifelineHeaderWidth(prev);
        const currW = computeLifelineHeaderWidth(curr);
        const headerGap = curr.x - currW / 2 - (prev.x + prevW / 2);
        expect(headerGap, `${demo.id}:${prev.id}->${curr.id} header gap`).toBeGreaterThanOrEqual(20);
      }

      // 1. No generated fragment overlaps lifeline headers
      for (const frag of laidOut.fragments) {
        if (frag.origin !== 'generated') continue;
        expect(frag.y, `${demo.id}:${frag.id} top below header`).toBeGreaterThanOrEqual(headerBottom + 10);

        // 2. Top message inside fragment leaves room for pentagon tab, {i1, i2} headerNote, and top guard
        const msgYs = (frag.messageIds ?? [])
          .map((id) => msgById.get(id)?.y)
          .filter((v): v is number => typeof v === 'number');
        if (msgYs.length > 0) {
          const minMsgY = Math.min(...msgYs);
          const minClearance = hasFragmentTopGuard(frag) ? 60 : 46;
          expect(minMsgY - frag.y, `${demo.id}:${frag.id} top message clearance`).toBeGreaterThanOrEqual(minClearance);
        }
      }

      // 3. Nested parent fragments expose outer pentagon/headerNote/guard above inner child top edge
      const sets = new Map(laidOut.fragments.map((f) => [f.id, new Set(f.messageIds ?? [])]));
      for (const outer of laidOut.fragments) {
        if (outer.origin !== 'generated') continue;
        for (const inner of laidOut.fragments) {
          if (inner.origin !== 'generated' || inner === outer) continue;
          const enclosed = isDirectOrContainedChild(
            outer,
            inner,
            sets.get(outer.id)!,
            sets.get(inner.id)!,
          );
          if (!enclosed) continue;
          const minTopGap = hasFragmentTopGuard(outer) ? 48 : 32;
          expect(inner.y - outer.y, `${demo.id}:${outer.id}->${inner.id} top gap`).toBeGreaterThanOrEqual(minTopGap);
          expect(inner.x - outer.x, `${demo.id}:${outer.id}->${inner.id} left gap`).toBeGreaterThanOrEqual(10);
          expect(
            outer.x + outer.width - (inner.x + inner.width),
            `${demo.id}:${outer.id}->${inner.id} right gap`,
          ).toBeGreaterThanOrEqual(10);
          expect(
            outer.y + outer.height - (inner.y + inner.height),
            `${demo.id}:${outer.id}->${inner.id} bottom gap`,
          ).toBeGreaterThanOrEqual(10);
        }
      }

      // 4. Multi-operand dividers stay between adjacent operand messages
      for (const frag of laidOut.fragments) {
        if (!Array.isArray(frag.operands) || frag.operands.length < 2) continue;
        expect(frag.dividers?.length).toBe(frag.operands.length - 1);
        for (let i = 1; i < frag.operands.length; i += 1) {
          const prevYs = (frag.operands[i - 1].messageIds ?? [])
            .map((id) => msgById.get(id)?.y)
            .filter((v): v is number => typeof v === 'number');
          const currYs = (frag.operands[i].messageIds ?? [])
            .map((id) => msgById.get(id)?.y)
            .filter((v): v is number => typeof v === 'number');
          const divY = frag.dividers![i - 1];
          if (prevYs.length > 0 && currYs.length > 0) {
            expect(divY, `${demo.id}:${frag.id} divider[${i - 1}]`).toBeGreaterThan(Math.max(...prevYs));
            expect(divY, `${demo.id}:${frag.id} divider[${i - 1}]`).toBeLessThan(Math.min(...currYs) - 16);
          }
        }
      }
    }

    // Specific regression check on default demo-sequence-1 (`alt`->`consider` & `ignore`->`par`)
    const demo1 = computeInitialLayout(BUILTIN_DEMOS[0].raw);
    const alt = demo1.fragments.find((f) => f.id === 'frag_alt_1')!;
    const consider = demo1.fragments.find((f) => f.id === 'frag_consider_1')!;
    const ignore = demo1.fragments.find((f) => f.id === 'frag_ignore_1')!;
    const par = demo1.fragments.find((f) => f.id === 'frag_par_1')!;
    const occ1 = demo1.messages.find((m) => m.id === 'occ1')!;
    const occ3 = demo1.messages.find((m) => m.id === 'occ3')!;

    expect(consider.y - alt.y).toBeGreaterThanOrEqual(34);
    expect(occ1.y - consider.y).toBeGreaterThanOrEqual(50);
    expect(par.y - ignore.y).toBeGreaterThanOrEqual(34);
    expect(occ3.y - par.y).toBeGreaterThanOrEqual(50);
  });
});
