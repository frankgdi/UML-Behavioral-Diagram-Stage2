import { useLayoutEffect } from 'react';
import { syncOperationLinks } from '../shared/libraries/operationLinks';
import { useOptionalStructure } from './mns/structureContext';
import * as structureModel from '../bdd/integration.mjs';
import type { RecordData } from '../shared/libraries/model';
import { LibraryManager } from './LibraryManager';

const families = ['packages', 'definitions', 'features', 'relationships'] as const;
type StructureFamily = (typeof families)[number];
const DEFINITION_KINDS = new Set([
  'block', 'valueType', 'unit', 'quantityKind', 'enumeration', 'signal',
  'dataType', 'primitiveType', 'constraintBlock', 'associationBlock',
  'instanceSpecification', 'interfaceBlock', 'interface', 'actor',
]);

function inferFamily(row: RecordData): StructureFamily {
  if (typeof row.recordFamily === 'string' && (families as readonly string[]).includes(row.recordFamily)) {
    return row.recordFamily as StructureFamily;
  }
  if (typeof row.sourceId === 'string' && typeof row.targetId === 'string') return 'relationships';
  if (typeof row.ownerId === 'string' && typeof row.kind === 'string' && !DEFINITION_KINDS.has(row.kind)) {
    return 'features';
  }
  if (row.kind === undefined) return 'packages';
  return 'definitions';
}

export function ProjectLibraryManager(props: Parameters<typeof LibraryManager>[0]) {
  const structure = useOptionalStructure();
  const snapshot = structure?.lib;
  // The existing structure provider owns the undo stack. Reconcile the exchange
  // after BDD/IBD edits, undo, redo and reopening projects with older signatures.
  const { library: exchange, onChange } = props;
  useLayoutEffect(() => {
    if (!snapshot) return;
    const resolved = syncOperationLinks(exchange, snapshot.features);
    if (resolved !== exchange) onChange(resolved);
  }, [snapshot, exchange, onChange]);
  const live = families.flatMap(family => ((snapshot?.[family] ?? []) as RecordData[])
    .map(row => ({ ...row, recordFamily: family })));
  const library = {
    ...props.library,
    structure: snapshot
      ? [...props.library.structure.filter(row => !row.recordFamily), ...live] : props.library.structure,
  };
  return <LibraryManager {...props} library={library} onChange={updated => {
    if (structure && JSON.stringify(library.structure) !== JSON.stringify(updated.structure)) {
      const normalizedStructure = updated.structure.map(row => ({ ...row, recordFamily: inferFamily(row) }));
      const base = structure.current() ?? { format: 'block-definition-diagram', version: 2, views: [] };
      const mapped = Object.fromEntries(families.map(family => [family, normalizedStructure
        .filter(row => row.recordFamily === family)
        .map(({ recordFamily: _family, ...row }) => row)])) as Record<StructureFamily, RecordData[]>;
      const views = Array.isArray(base.views) && base.views.length > 0
        ? base.views
        : mapped.definitions.length > 0
          ? [{ id: 'bdd-' + crypto.randomUUID(), name: 'Structure BDD', scope: { kind: 'all' }, geometry: {} }]
          : [];
      const next = structureModel.read(JSON.stringify({ ...base, ...mapped, views }));
      if (structure.current()) structure.commit(next);
      else structure.load(next);
      props.onChange(syncOperationLinks({ ...updated, structure: normalizedStructure }, next.features));
    } else {
      props.onChange({ ...updated, structure: props.library.structure });
    }
  }} />;
}
