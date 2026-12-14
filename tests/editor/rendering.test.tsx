/** Static markup checks; the test environment is plain node (no DOM). */
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { backend } from '../../src/editor/backend';
import type { LayoutComparison, LayoutMetrics } from '../../src/types/graph';
import { MetricsPanel } from '../../src/ui/MetricsPanel';
import { sampleDoc } from './sampleDoc';
import { collapsedDoc, draw, expectBendHandles, expectCollapsedRegion } from './canvasFixture';

describe('DiagramCanvas', () => {
  it('projects legacy regions as named rounded composites and draws states and arrows', () => {
    const html = draw(sampleDoc());
    // Stage 1 upgrades ordinary regions to composites. The WP3 renderer
    // owns the solid outline and dashed parallel-lane separator tests.
    expect(backend.projectVisibleGraph(sampleDoc()).regions[0].role).toBe('composite');
    expect(html).toMatch(/data-region-id="work"[^>]*>\s*<rect[^>]*rx="[1-9]/);
    expect(html).toContain('Working');
    expect(html).toContain('data-node-id="load"');
    expect(html).toContain('marker-end="url(#arrow)"');
    expect(html).not.toContain('<circle');
  });

  it('draws a collapsed region as a circle and hides its contents', () => {
    expectCollapsedRegion(collapsedDoc());
  });

  it('offers bend handles for a selected edge, but not for a redirected one', () => {
    expectBendHandles(sampleDoc(), collapsedDoc());
  });
});

describe('MetricsPanel', () => {
  const metrics: LayoutMetrics = {
    edgeCrossings: 2,
    nodeOverlaps: 0,
    totalEdgeLength: 100.4,
    totalBends: 3,
    boundingWidth: 10,
    boundingHeight: 10,
    boundingArea: 100,
    aspectRatio: 1,
  };

  it('shows the crossing reduction as a count and a percentage', () => {
    const comparison: LayoutComparison = {
      baseline: { ...metrics, edgeCrossings: 8 },
      optimized: metrics,
      crossingReductionCount: 6,
      crossingReductionPercent: 75,
    };
    const html = renderToStaticMarkup(<MetricsPanel current={metrics} comparison={comparison} />);
    expect(html).toContain('交叉減少 6（75.0%）');
  });

  it('explains why there is no comparison after loading a saved file', () => {
    const html = renderToStaticMarkup(<MetricsPanel current={metrics} comparison={null} />);
    expect(html).toContain('載入儲存檔不會執行排版');
  });
});
