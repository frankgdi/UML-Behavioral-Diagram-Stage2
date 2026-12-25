import { parseSignature } from '../interaction/signature';
import type { Library, RecordData } from './model';

type Call = { operationRefId?: unknown; operationId?: unknown; signature?: unknown; operation?: unknown };

/** Use declaration identity even for overloads and two roles of the same type. */
export function resolveOperation<T extends Call>(call: T, names: ReadonlyMap<string, string>): T {
  const id = call.operationRefId || call.operationId;
  const name = typeof id === 'string' ? names.get(id) : undefined;
  if (!name) return call;

  // Replace only the operation token. The qualifier, actual arguments, quoted
  // text, whitespace and result annotation belong to this specific call.
  let signature = call.signature;
  if (typeof signature === 'string') {
    const parsed = parseSignature(signature);
    if (parsed && parsed.operation !== name && /^[\p{L}_][\p{L}\p{N}_]*$/u.test(name)) {
      const end = signature.slice(0, signature.indexOf('(')).trimEnd().length;
      signature = signature.slice(0, end - parsed.operation.length) + name + signature.slice(end);
    }
  }
  if (signature === call.signature && call.operation === name) return call;
  return { ...call, operation: name, ...(signature !== call.signature ? { signature } : {}) };
}

export function syncOperationLinks(library: Library, features: readonly RecordData[]): Library {
  const names = new Map<string, string>();
  for (const feature of features) {
    if (feature.kind === 'operation' && feature.state !== 'proposed' && feature.name) {
      names.set(feature.id, feature.name);
    }
  }
  const interactions = library.interactions.map(row => resolveOperation<RecordData & Call>(row, names));
  // A project can also persist exchange records for import/export. Keep their
  // operation names in sync with the canonical model after undo and redo.
  const structure = library.structure.map(row => {
    const name = row.kind === 'operation' ? names.get(row.id) : undefined;
    return name && row.name !== name ? { ...row, name } : row;
  });
  const changed = interactions.some((row, index) => row !== library.interactions[index])
    || structure.some((row, index) => row !== library.structure[index]);
  return changed ? { ...library, interactions, structure } : library;
}

/** Reconcile against the exact snapshot being saved or restored, even if React
 * has not rendered the latest history step yet. Leave legacy projects alone. */
export function projectOperationLinks(library: Library, snapshot: unknown): Library {
  if (!snapshot || typeof snapshot !== 'object' || !('features' in snapshot)
    || !Array.isArray(snapshot.features)) return library;
  return syncOperationLinks(library, snapshot.features);
}
