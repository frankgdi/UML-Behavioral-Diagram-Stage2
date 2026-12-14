// A view is a reference to an existing diagram ID plus its layout snapshot.
// The fragment is never sent to a server and does not require opener access.
import { isValidLayoutModel } from '../persistence/storage.js';

export const VIEW_FILE_KIND = 'dsd-child-view-v1';
export const newViewToken = () => globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
export function makeViewFile(spec, model = null) {
  return { kind: VIEW_FILE_KIND, spec, model };
}
export function readViewFile(data) {
  if (data?.kind !== VIEW_FILE_KIND) return null;
  if (!data.spec || typeof data.spec.key !== 'string' || typeof data.spec.targetDiagramId !== 'string' ||
      !isValidLayoutModel(data.spec.source) || !data.spec.context ||
      typeof data.spec.context.parentTitle !== "string" || !Array.isArray(data.spec.context.bindings) ||
      !data.spec.context.bindings.every(pair => Array.isArray(pair) && pair.length === 2 && pair.every(v => typeof v === "string")) ||
      (data.model != null && (!isValidLayoutModel(data.model) || data.model.diagramId !== data.spec.targetDiagramId))) {
    throw new Error('Invalid interaction view file.');
  }
  return data;
}
export function makeViewUrl(href, token, spec, model = null) {
  const url = new URL(href);
  url.search = '';
  url.hash = 'dsd-view=' + encodeURIComponent(JSON.stringify({ token, ...makeViewFile(spec, model) }));
  return url.href;
}
export function readViewUrl(hash) {
  if (!hash.startsWith('#dsd-view=')) return null;
  const data = JSON.parse(decodeURIComponent(hash.slice('#dsd-view='.length)));
  if (typeof data.token !== 'string' || !data.token) throw new Error('Invalid view token.');
  const portable = readViewFile(data);
  if (!portable) throw new Error('Invalid interaction view URL.');
  return { ...portable, token: data.token };
}
