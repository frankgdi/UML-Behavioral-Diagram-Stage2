import { cleanView } from './hierarchyState.js';

export function zoomAt(view, x, y, factor) {
  const next = cleanView({ ...view, zoom: view.zoom * factor });
  const ratio = next.zoom / view.zoom;
  next.panX = x - (x - view.panX) * ratio;
  next.panY = y - (y - view.panY) * ratio;
  return next;
}
export const viewportTransform = view => `translate(${view.panX} ${view.panY}) scale(${view.zoom})`;
export function boundaryDistance(rect, x, y) {
  const dx = Math.max(rect.left - x, 0, x - rect.right);
  const dy = Math.max(rect.top - y, 0, y - rect.bottom);
  if (dx || dy) return Math.hypot(dx, dy);
  return Math.min(x - rect.left, rect.right - x, y - rect.top, rect.bottom - y);
}
