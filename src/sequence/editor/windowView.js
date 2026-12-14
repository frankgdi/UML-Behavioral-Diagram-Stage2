import { fitContent, prepareNavigation, targetLayout } from './hierarchyState.js';

// Launch a view by existing definition ID. Transport the original registry and
// layout snapshot because the parent may contain unsaved layout edits.
export function makeWindowSpec(handle, source, parentKey, size) {
  const selected = handle.kind === 'ref' ? handle.target : handle.model;
  if (!selected) return null;
  const bindings = [];
  for (const [childId, parentId] of Object.entries(handle.frame.participantBindings || {})) {
    const child = selected.lifelines.find(l => l.id === childId);
    const parent = handle.model.lifelines.find(l => l.id === parentId);
    if (child && parent) bindings.push([child.label || child.id, parent.label || parent.id]);
  }
  return {
    key: JSON.stringify([parentKey || '', handle.path]),
    source,
    targetDiagramId: selected.diagramId,
    focus: handle.kind === 'fragment' ? { frame: handle.frame, size } : null,
    context: { parentTitle: handle.model.title || handle.model.diagramId,
      fragment: handle.kind === 'fragment' ? `${handle.frame.type} (${handle.frame.id})` : null, bindings },
  };
}

export function resolveWindowModel(spec) {
  const source = spec.source;
  const selected = targetLayout(source, source.navigation, { targetDiagramId: spec.targetDiagramId });
  if (!selected) throw new Error('Referenced interaction definition is unavailable.');
  const catalog = { ...(source.interactionDefinitions || {}) };
  const { navigation, interactionDefinitions, ...root } = source;
  if (!Object.hasOwn(catalog, source.diagramId)) {
    Object.defineProperty(catalog, source.diagramId, { value: root, enumerable: true });
  }
  const { navigation: unusedNav, interactionDefinitions: unusedDefinitions, ...local } = selected;
  const model = prepareNavigation({ ...local, interactionDefinitions: catalog,
    navigation: { localLayouts: source.navigation.localLayouts } });
  if (spec.focus) {
    const { frame, size } = spec.focus;
    const fit = fitContent(frame, { x: 25, y: 25, width: Math.max(100, size.width - 50), height: Math.max(100, size.height - 50) });
    model.navigation.viewport = { zoom: fit.scale, panX: fit.x, panY: fit.y };
  }
  return model;
}

// Saved child views restore positions only for elements that still exist. The
// source definition retains its messages, operator types and participant IDs.
export function restoreViewGeometry(base, saved) {
  if (!saved || saved.diagramId !== base.diagramId) return base;
  const next = JSON.parse(JSON.stringify(base));
  for (const [name, keys] of Object.entries({
    lifelines: ['x', 'headerWidth'], messages: ['y'], fragments: ['x','y','width','height','dividers'],
    references: ['x','y','width','height'], notes: ['x','y','width','height'], activations: ['startY','endY'],
  })) {
    const previous = new Map((saved[name] || []).map(item => [item.id, item]));
    for (const item of next[name] || []) {
      const old = previous.get(item.id);
      if (!old) continue;
      for (const key of keys) {
        if (Number.isFinite(old[key]) || key === 'dividers' && Array.isArray(old[key]) && old[key].every(Number.isFinite)) {
          item[key] = Array.isArray(old[key]) ? [...old[key]] : old[key];
        }
      }
    }
  }
  next.lifelines.sort((a,b) => a.x - b.x);
  const oldNav = saved.navigation || {};
  const localLayouts = {};
  for (const [id, layout] of Object.entries(next.navigation.localLayouts)) {
    // Local cached layouts already belong to the current registry. Keep them
    // rather than copying stale behavioral definitions from a saved window.
    Object.defineProperty(localLayouts, id, { value: layout, enumerable: true });
  }
  next.navigation = { ...next.navigation, frames: oldNav.frames, depth: oldNav.depth,
    viewport: oldNav.viewport, externalContext: oldNav.externalContext, localLayouts };
  return prepareNavigation(next);
}
