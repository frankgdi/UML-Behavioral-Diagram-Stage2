import { useEffect, useState } from 'react';
import stationExample from '../../examples/group-c-libraries/LibraryExample.json';
import { saveProcessRecord } from '../shared/libraries/process';
import { downloadFile } from '../shared/download';
import { collections, exportRecords, libraryIssues, mergeLibrary, previewImport, readLibrary, splitUsage, usesOf,
  type Collection, type Library, type RecordData } from '../shared/libraries/model';

const labels: Record<Collection, string> = {
  processes: 'Process', interactions: 'Interaction', conditions: 'Condition',
  structure: 'Structure', usages: 'Interaction Usage Table',
};

export function LibraryManager({ library, onChange, pending, onPending }: {
  library: Library;
  onChange: (library: Library) => void;
  pending: Library | null;
  onPending: (library: Library | null) => void;
}) {
  const [kind, setKind] = useState<Collection>('processes');
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const [siteId, setSiteId] = useState('');
  const [conditionId, setConditionId] = useState('');
  // Track live records across undo/redo until the user starts a draft.
  const [localDraft, setDraft] = useState<string | null>(null);
  const liveRow = selected === null ? undefined : library[kind].find(row => row.id === selected);
  const draft = localDraft ?? (liveRow ? JSON.stringify(liveRow, null, 2) : '');
  const [message, setMessage] = useState('');
  const [open, setOpen] = useState(false);
  const [choices, setChoices] = useState(new Map<string, 'keep' | 'update' | 'copy'>());
  const [reviewedImport, setReviewedImport] = useState<Library | null>(null);
  useEffect(() => {
    if (pending) setOpen(true);
  }, [pending]);
  const decisions = reviewedImport === pending ? choices : new Map();
  const selectedUsage = kind === 'usages' ? library.usages.find(row => row.id === selected) : undefined;
  const filtered = library[kind].filter(row => JSON.stringify(row).toLowerCase().includes(query.toLowerCase()));

  function attempt(action: () => void) {
    try {
      action();
      setMessage('');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : String(error));
    }
  }

  function edit(row: RecordData) {
    setSiteId('');
    setConditionId(typeof row.conditionId === 'string' ? row.conditionId : '');
    setSelected(row.id);
    setDraft(null);
  }

  function create() {
    const fields = {
      processes: { expression: '', references: [] },
      interactions: { kind: 'action' },
      conditions: { triggers: [], guard: null },
      structure: { kind: 'block' },
      usages: { interactionId: '', conditionId: null, wrapper: null, sites: [] },
    };
    setSelected(null);
    setDraft(JSON.stringify({ id: crypto.randomUUID(), ...(kind === 'processes' ? { name: 'NewProcess' } : {}), ...fields[kind] }, null, 2));
  }

  function save() {
    const row: RecordData = JSON.parse(draft);
    if (selected !== null && !liveRow) throw new Error('The selected record is no longer available.');
    if (selected !== null && row.id !== selected) throw new Error('An existing record ID is immutable.');
    if (selected === null && library[kind].some(entry => entry.id === row.id)) throw new Error('That ID already exists.');
    const next = kind === 'processes' ? saveProcessRecord(library, row) : readLibrary({ ...library, [kind]: [
      ...library[kind].map(entry => entry.id === selected ? row : entry), ...(selected === null ? [row] : []),
    ] });
    const issues = libraryIssues(next);
    if (issues.length) throw new Error(issues.join('\n'));
    onChange(next);
    edit(row);
  }

  function remove() {
    if (!selected) return;
    const next = { ...library, [kind]: library[kind].filter(row => row.id !== selected) };
    const issues = libraryIssues(next);
    if (issues.length) throw new Error(issues.join('\n'));
    if (window.confirm('Delete this library record?')) {
      onChange(next);
      setSelected(null);
      setDraft(null);
    }
  }

  function download(selectedOnly: boolean) {
    const bundle = exportRecords(library, selectedOnly && selected ? [selected] : undefined);
    downloadFile('shared-libraries.json', JSON.stringify(bundle, null, 2), 'application/json');
  }

  return <details className="process-inspector" open={open} onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>Shared Libraries</summary>
    <div className="process-inspector-body">
      <div className="process-inspector-actions">
        <label>Library <select value={kind} onChange={event => {
          setKind(event.target.value as Collection);
          setSelected(null);
          setDraft(null);
        }}>
          {collections.map(key => <option value={key} key={key}>{labels[key]}</option>)}
        </select></label>
        <label>Filter library records <input value={query} onChange={event => setQuery(event.target.value)} /></label>
        <button type="button" onClick={create}>New record</button>
        <button type="button" onClick={() => download(false)}>Export all</button>
        <button type="button" onClick={() => attempt(() => onPending(readLibrary(stationExample)))}>Preview Station example</button>
      </div>
      <ul aria-label="Library records">
        {filtered.map(row => <li key={row.id}>
          <button type="button" onClick={() => edit(row)}>{row.name || row.id}</button>{' '}
          {row.name && <small>{row.id}</small>}
        </li>)}
      </ul>
      {(localDraft !== null || liveRow !== undefined) && <>
        <label>Record JSON <textarea rows={8} value={draft} spellCheck={false}
          onChange={event => setDraft(event.target.value)} /></label>
        <div className="process-inspector-actions">
          <button type="button" onClick={() => attempt(save)}>Save record</button>
          <button type="button" disabled={!selected} onClick={() => attempt(remove)}>Delete record</button>
          <button type="button" disabled={!selected} onClick={() => download(true)}>Export with dependencies</button>
        </div>
        {selected && usesOf(library, selected).map(({ kind: usedIn, row }) =>
          <button type="button" key={row.id} onClick={() => { setKind(usedIn); edit(row); }}>
            Used by {row.name || row.id}
          </button>)}
      </>}
      {selectedUsage && <div className="process-inspector-actions">
        <select aria-label="Occurrence" value={siteId}
          onChange={event => setSiteId(event.target.value)}>
          <option value="">Choose occurrence</option>
          {(selectedUsage.sites as RecordData[]).map(site =>
            <option key={site.id} value={site.id}>{site.id}</option>)}
        </select>
        <select aria-label="Occurrence condition" value={conditionId}
          onChange={event => setConditionId(event.target.value)}>
          <option value="">No condition</option>
          {library.conditions.map(row => <option key={row.id} value={row.id}>{row.name || row.id}</option>)}
        </select>
        <button type="button" disabled={!siteId} onClick={() => attempt(() => {
          onChange(splitUsage(library, selectedUsage.id, siteId,
            { conditionId: conditionId || null, wrapper: selectedUsage.wrapper }));
          setSiteId('');
          setSelected(null);
          setDraft(null);
        })}>Edit this use</button>
      </div>}
      {pending && <section aria-label="Library import preview">
        <h2>Import preview</h2>
        <ul>{previewImport(library, pending).map(({ row, status, existing }) => <li key={row.id}>
          {row.name || row.id} ({row.id}): {status}
          {status === 'conflict' && <>
            <details><summary>Compare records</summary><pre>{JSON.stringify({ existing, incoming: row }, null, 2)}</pre></details>
            <select aria-label={'Resolve ' + row.id} value={decisions.get(row.id) ?? ''}
              onChange={event => {
                setReviewedImport(pending);
                setChoices(new Map(decisions).set(row.id, event.target.value as 'keep' | 'update' | 'copy'));
              }}>
              <option value="" disabled>Choose an action</option>
              <option value="keep">Keep existing</option><option value="update">Update</option><option value="copy">Import as new</option>
            </select>
          </>}
        </li>)}</ul>
        <button type="button" onClick={() => attempt(() => {
          onChange(mergeLibrary(library, pending, decisions));
          onPending(null);
        })}>Commit import</button>
        <button type="button" onClick={() => { onPending(null); setMessage(''); }}>Cancel import</button>
      </section>}
      {message && <p role="alert" style={{ whiteSpace: 'pre-wrap' }}>{message}</p>}
    </div>
  </details>;
}
