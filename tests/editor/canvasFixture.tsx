import { expect } from 'vitest';
/** Static markup checks; the test environment is plain node (no DOM). */
import { renderToStaticMarkup } from 'react-dom/server';
import { backend } from '../../src/editor/backend';
import { DiagramCanvas, type CanvasHandlers, type DiagramCanvasProps } from '../../src/editor/DiagramCanvas';
import type { Selection } from '../../src/editor/useDiagramInteraction';
import type { StateMachineDocument } from '../../src/types/graph';
import { sampleDoc } from './sampleDoc';

const noop = () => {};
const handlers: CanvasHandlers = {
  onBackgroundPointerDown: noop,
  onBackgroundContextMenu: noop,
  onRegionContextMenu: noop,
  onNodePointerDown: noop,
  onNodeContextMenu: noop,
  onEdgePointerDown: noop,
  onEdgeDoubleClick: noop,
  onWaypointPointerDown: noop,
  onWaypointContextMenu: noop,
};

export const draw = (
  doc: StateMachineDocument,
  selection: Selection | null = null,
  activeRegionId?: DiagramCanvasProps['activeRegionId'],
  eligibility?: DiagramCanvasProps['eligibility'],
) =>
  renderToStaticMarkup(
    <DiagramCanvas
      graph={backend.projectVisibleGraph(doc)}
      viewport={{ x: 0, y: 0, scale: 1 }}
      selection={selection}
      mode="select"
      pendingSource={null}
      handlers={handlers}
      activeRegionId={activeRegionId}
      eligibility={eligibility}
    />,
  );

export const collapsedDoc = () => backend.toggleRegionCollapse(sampleDoc(), 'work', true);

export function expectCollapsedRegion(doc: StateMachineDocument) {
  const html = draw(doc);
  expect(html).toContain('<circle');
  expect(html).not.toContain('data-node-id="load"');
  expect(html).not.toContain('stroke-dasharray');
  expect(html).not.toContain('class="region-hit"');
}

export function expectBendHandles(expanded: StateMachineDocument, collapsed: StateMachineDocument) {
  const selection: Selection = { type: 'edge', id: 'leave', waypoint: null };
  expect(draw(expanded, selection)).toContain('class="waypoint"');
  expect(draw(collapsed, selection)).not.toContain('class="waypoint"');
}
