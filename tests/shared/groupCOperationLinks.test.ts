import { describe, expect, it } from 'vitest';
import example from '../../examples/group-c-libraries/LibraryExample.json';
import station from '../../fixtures/integration/station.json';
import { exportRecords, libraryIssues, readLibrary } from '../../src/shared/libraries/model';
import { linkedDefinition } from '../../src/shared/libraries/interaction';
import { PROJECT_KINDS, prepareProject, serializeProject, type ProjectKind } from '../../src/shared/projectDocument';
import type { DiagramWorkspaceHandle } from '../../src/shared/diagramContract';
import { projectOperationLinks, resolveOperation, syncOperationLinks } from '../../src/shared/libraries/operationLinks';
import * as B from '../../src/bdd/integration.mjs';
import * as M from '../../src/bdd/structureModel.mjs';
import { contextView, toIbdModel } from '../../src/ibd/canonical';
import { generateIbd } from '../../src/ibd/derived/generate';

describe('Group C shared structure operation links', () => {
  const fixture = () => readLibrary(example);
  const names = new Map([['OP1', 'readValue']]);

  it('refreshes all three linked calls without changing role IDs, guards or wrappers', () => {
    const initial = fixture();
    const structure = initial.structure.map(row => row.id === 'OP1' ? { ...row, name: 'readValue' } : row);
    const updated = syncOperationLinks({ ...initial, structure }, structure);
    expect(updated.structure.filter(r => r.typeId === 'B2').map(r => r.id)).toEqual(['left', 'right']);
    expect(updated.usages).toBe(initial.usages);
    for (const site of ['S1', 'S2', 'S3']) {
      const call = linkedDefinition(updated, { id: site, extra: { librarySiteId: site } });
      expect(call).toMatchObject({ id: site, operationRefId: 'OP1', operation: 'readValue',
        signature: 'Sensor.readValue(channel)', guard: site === 'S2' ? 'retryAllowed' : 'enabled' });
      expect(call.pre).toBe(site === 'S2' ? 'logRetry()' : undefined);
    }
    expect(initial.interactions[0].signature).toBe('Sensor.read(channel)');
    expect(syncOperationLinks(updated, structure)).toBe(updated);
  });

  it('preserves argument text, whitespace, nested calls and the return annotation', () => {
    const call = { operationId: 'OP1', signature: '  left . read (read(7), "read") : Boolean  ' };
    expect(resolveOperation(call, names).signature).toBe('  left . readValue (read(7), "read") : Boolean  ');
    const label = { operationRefId: 'OP1', signature: 'Read from sensor' };
    expect(resolveOperation(label, names).signature).toBe(label.signature);
  });

  it('does not bind by name, use proposals, or rewrite a different overload', () => {
    const initial = fixture();
    const other = { operation: 'read', signature: 'Sensor.read(channel)' };
    for (const row of [other, { ...other, operationRefId: 'OP2' }]) {
      expect(resolveOperation(row, names)).toBe(row);
    }
    expect(syncOperationLinks(initial, [
      { id: 'OP1', kind: 'operation', name: 'pending', state: 'proposed' },
      { id: 'OP2', kind: 'operation', name: 'other' },
    ])).toBe(initial);
  });

  it('tracks undo in the exchange copy of an operation without mutating the live model', () => {
    const initial = fixture();
    const updated = syncOperationLinks(initial, [{ id: 'OP1', kind: 'operation', name: 'readValue' }]);
    expect(updated.structure.find(row => row.id === 'OP1')?.name).toBe('readValue');
    expect(syncOperationLinks(updated, initial.structure)).toEqual(initial);
    expect(initial.structure.find(row => row.id === 'OP1')?.name).toBe('read');
  });

  it('keeps the renamed declaration and its references through partial export and import', () => {
    const initial = fixture();
    const structure = initial.structure.map(row => row.id === 'OP1' ? { ...row, name: 'readValue' } : row);
    const linked = syncOperationLinks({ ...initial, structure }, structure);
    const saved = exportRecords(linked, ['P1']);
    const reopened = readLibrary(JSON.parse(JSON.stringify(saved)));
    expect(libraryIssues(reopened)).toEqual([]);
    expect(reopened.structure.find(r => r.id === 'OP1')).toMatchObject({ name: 'readValue', ownerId: 'B2' });
    expect(reopened.interactions[0]).toMatchObject({ operationRefId: 'OP1', signature: 'Sensor.readValue(channel)' });
  });

  it('follows BDD rename, undo, redo and reopen while preserving IBD roles, ports and layout', () => {
    const original = B.read(JSON.stringify(station));
    const changed = M.apply(M.newHistory(original), [
      { collection: 'features', id: 'O1', op: 'update', patch: { name: 'readValue' } },
    ]);
    const undone = M.undo(changed);
    const reopened = B.read(B.write(M.redo(undone).present));
    const initial = fixture();
    let exchange: typeof initial = { ...initial, structure: [],
      interactions: initial.interactions.map(row => ({ ...row, operationRefId: 'O1' })) };
    for (const [lib, name] of [[changed.present, 'readValue'], [undone.present, 'read'], [reopened, 'readValue']] as const) {
      exchange = syncOperationLinks(exchange, lib.features);
      expect(exchange.interactions[0]).toMatchObject({ operationRefId: 'O1', signature: 'Sensor.' + name + '(channel)' });
      expect(B.featureLines(lib, 'B2', 'view').join(' ')).toContain(name + '(');
      expect(lib.uses).toEqual(original.uses);
      expect(lib.views).toEqual(original.views);
      expect(lib.ibdContexts).toEqual(original.ibdContexts);
      const scene = generateIbd(toIbdModel(lib), contextView(lib.ibdContexts[0]));
      expect(scene.parts.map(part => part.label)).toEqual(expect.arrayContaining(['left : Sensor', 'right : Sensor']));
      expect(scene.ports.filter(p => p.port.id === 'P1').map(p => p.key).sort()).toEqual(['R1/P1', 'R2/P1']);
    }
  });

  it('saves and reopens each history state with consistent OP1 and unchanged site bindings', () => {
    const editors = Object.fromEntries(PROJECT_KINDS.map(kind => [kind, {
      exportProjectSnapshot: () => ({ kind }), prepareProjectSnapshot: () => () => {},
    }])) as unknown as Record<ProjectKind, DiagramWorkspaceHandle>;
    const initial = fixture();
    let exchange = initial;
    for (const name of ['readValue', 'read', 'readValue']) {
      const structure = { features: initial.structure.filter(r => r.recordFamily === 'features')
        .map(r => r.id === 'OP1' ? { ...r, name } : r) };
      const saved = JSON.parse(serializeProject(editors, 'internal-block', {
        structure, exchange: projectOperationLinks(exchange, structure),
      }));
      expect(saved.sharedLibraries.exchange.structure.find((r: {id: string}) => r.id === 'OP1').name).toBe(name);
      expect(saved.sharedLibraries.exchange.interactions[0].signature).toBe('Sensor.' + name + '(channel)');
      prepareProject(saved, editors, shared => () => {
        exchange = projectOperationLinks(readLibrary(shared?.exchange), shared?.structure);
      }).restore();
      expect(exchange.interactions[0]).toMatchObject({ id: 'I1', operationRefId: 'OP1', operation: name });
      expect(exchange.usages).toEqual(initial.usages);
      expect(libraryIssues(exchange)).toEqual([]);
    }
  });

  it('repairs stale exchange names on load and ignores absent structural history', () => {
    const initial = fixture();
    const stale = syncOperationLinks(initial, [{id:'OP1', kind:'operation', name:'obsolete'}]);
    expect(projectOperationLinks(stale, {features:initial.structure})).toEqual(initial);
    expect(projectOperationLinks(stale, undefined)).toBe(stale);
    expect(resolveOperation({operationRefId:'OP1', signature:'Sensor.read(channel)'},
      new Map([['OP1', 'not a token']])).signature).toBe('Sensor.read(channel)');
  });
});
