// Display state lives beside, not inside, the interaction definitions.
import { computeInitialLayout } from '../layout/layoutEngine.js';
import { isValidLayoutModel } from '../persistence/storage.js';

export const MODES = ['expanded', 'collapsed', 'faded', 'hidden', 'compact'];
export const DEFAULT_VIEW = { zoom: 1, panX: 0, panY: 0 };
const copy = value => JSON.parse(JSON.stringify(value));
const own = (obj, key) => obj && Object.hasOwn(obj, key) ? obj[key] : undefined;
export const frameKey = path => JSON.stringify(path);
export const framePath = (path, kind, id) => [...path, [kind, id]];
export const rootPath = model => [['diagram', model.diagramId]];
export function cleanView(view = {}) {
  return {
    zoom: Number.isFinite(view?.zoom) ? Math.max(0.05, Math.min(64, view.zoom)) : 1,
    panX: Number.isFinite(view?.panX) ? view.panX : 0,
    panY: Number.isFinite(view?.panY) ? view.panY : 0,
  };
}
export function prepareNavigation(model) {
  const old = model.navigation || {};
  const frames = {};
  for (const [key, value] of Object.entries(old.frames || {})) {
    if (MODES.includes(value)) frames[key] = value;
  }
  const navigation = {
    frames,
    depth: [1, 2, 3].includes(old.depth) ? old.depth : null,
    viewport: cleanView(old.viewport),
    externalContext: old.externalContext !== false,
    localLayouts: {},
  };
  for (const [id, definition] of Object.entries(model.interactionDefinitions || {})) {
    // A definition can supply its saved LayoutModel or a RawDiagram. Compute only once.
    const saved = own(old.localLayouts, id);
    const raw = isValidLayoutModel(saved) && saved.diagramId === id ? saved : definition;
    if (!raw || raw.diagramId !== id || !Array.isArray(raw.lifelines) || !Array.isArray(raw.messages)) continue;
    const layout = isValidLayoutModel(raw) ? copy(raw) : computeInitialLayout(raw);
    delete layout.navigation;
    delete layout.interactionDefinitions;
    Object.defineProperty(navigation.localLayouts, id, { value: layout, enumerable: true, writable: true, configurable: true });
  }
  return { ...model, navigation };
}
export function targetLayout(model, nav, ref) {
  const id = ref.targetDiagramId;
  if (typeof id !== 'string') return null;
  return id === model.diagramId ? model : own(nav?.localLayouts, id) || null;
}
export function effectiveMode(nav, path, level, defaultMode = 'expanded') {
  const manual = own(nav?.frames, frameKey(path));
  if (MODES.includes(manual)) return manual;
  if (nav?.depth != null) return level >= nav.depth ? 'collapsed' : 'expanded';
  return defaultMode;
}
export function changeMode(nav, path, mode) {
  if (!MODES.includes(mode)) return nav;
  return { ...nav, frames: { ...nav.frames, [frameKey(path)]: mode } };
}
export function changeDepth(nav, depth) {
  return [1, 2, 3].includes(depth) ? { ...nav, depth, frames: {} } : nav;
}
export function displayBox(frame, mode) {
  // Keep x and width so the compact frame still spans its original lifelines.
  const height = mode === 'collapsed' ? Math.min(frame.height, 38)
    : mode === 'compact' ? Math.min(frame.height, Math.max(60, frame.height * 0.55)) : frame.height;
  return { x: frame.x, y: frame.y, width: frame.width, height };
}
export function fitContent(source, destination, maxScale = 1) {
  const scale = Math.max(0.0001, Math.min(maxScale,
    Math.max(1, destination.width) / Math.max(1, source.width),
    Math.max(1, destination.height) / Math.max(1, source.height)));
  return { scale, x: destination.x + (destination.width - source.width * scale) / 2 - source.x * scale,
    y: destination.y + (destination.height - source.height * scale) / 2 - source.y * scale };
}
export const transformString = t => `translate(${t.x} ${t.y}) scale(${t.scale})`;
export function fragmentMessages(fragment) {
  return new Set([...(fragment.messageIds || []), ...(fragment.operands || []).flatMap(op => op.messageIds || [])]);
}
// Explicit parents take precedence; older models use the layout engine's strict-superset rule.
export function fragmentHierarchy(model) {
  const fragments = model.fragments || [];
  const byId = new Map(fragments.map(f => [f.id, f]));
  const members = new Map(fragments.map(f => [f.id, fragmentMessages(f)]));
  const parents = new Map();
  for (const frag of fragments) {
    if (Object.hasOwn(frag, 'parentId') || Object.hasOwn(frag, 'parentFragmentId')) {
      const parent = Object.hasOwn(frag, 'parentId') ? frag.parentId : frag.parentFragmentId;
      if (byId.has(parent) && parent !== frag.id) parents.set(frag.id, parent);
      continue;
    }
    const ids = members.get(frag.id);
    const candidates = fragments.filter(f => f.id !== frag.id && ids.size && members.get(f.id).size > ids.size && [...ids].every(id => members.get(f.id).has(id)));
    candidates.sort((a, b) => members.get(a.id).size - members.get(b.id).size);
    if (candidates.length) parents.set(frag.id, candidates[0].id);
  }
  // Invalid explicit cycles have no meaningful parent chain. Drop only the cycle edges.
  for (const id of parents.keys()) {
    const seen = new Map();
    let current = id;
    while (parents.has(current)) {
      if (seen.has(current)) {
        for (const [node, index] of seen) if (index >= seen.get(current)) parents.delete(node);
        break;
      }
      seen.set(current, seen.size);
      current = parents.get(current);
    }
  }
  function chain(id) {
    const result = [], seen = new Set();
    while (byId.has(id) && !seen.has(id)) {
      seen.add(id); result.unshift(byId.get(id)); id = parents.get(id);
    }
    return result;
  }
  function messageChain(id) {
    const candidates = fragments.filter(f => members.get(f.id).has(id));
    candidates.sort((a, b) => chain(b.id).length - chain(a.id).length || members.get(a.id).size - members.get(b.id).size);
    return candidates.length ? chain(candidates[0].id) : [];
  }
  return { chain, messageChain };
}
export function frameCommands(mode) {
  if (mode === 'collapsed') return [['Expand', 'expanded'], ['Expand Compactly', 'compact']];
  if (mode === 'hidden' || mode === 'faded') return [['Show Normally', 'expanded'], ['Collapse', 'collapsed']];
  return [...(mode === 'compact' ? [['Expand', 'expanded']] : []), ['Collapse', 'collapsed'], ['Fade Contents', 'faded'], ['Hide Contents', 'hidden']];
}
