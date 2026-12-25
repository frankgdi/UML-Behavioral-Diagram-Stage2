import { useEffect, useRef, useState } from 'react';
import { checkProcessDocument, diagramCheckOptions } from '../conversion/processDocument';
import { formatProcessDiagnostic, type CheckOptions, type ProcessCheck, type ProcessTarget } from '../conversion/processCompatibility';
import { generateProcessDiagram } from '../conversion/convertDiagram';
import type { ConvertibleDiagramKind, DiagramConversion } from '../conversion/convertDiagram';
import type { DiagramProcessAlgebra } from '../shared/diagramContract';
import type { Library } from '../shared/libraries/model';
import { saveProcessRecord } from '../shared/libraries/process';
import { DIAGRAM_FORMATS } from '../shared/diagramContract';
import { generateActivityProjection, type ActivityEditorInput } from '../activity/semanticIntegration';
import { loadActivityEngine } from '../activity/loadActivityEngine';
import { useOptionalStructure } from './mns/structureContext';

const kinds: Record<Exclude<ProcessTarget, 'IOD'>, ConvertibleDiagramKind> = {
  SD: 'sequence', SMD: 'state-machine', AD: 'activity',
};
export function ProcessInspector({ initialTarget, loadCurrent, onGenerated, library, onLibraryChange }: {
  initialTarget: ProcessTarget;
  library: Library;
  onLibraryChange: (library: Library) => void;
  loadCurrent: () => DiagramProcessAlgebra | null | undefined;
  onGenerated: (result: DiagramConversion) => void;
}) {
  const [processId, setProcessId] = useState('');
  const [processName, setProcessName] = useState('');
  const [referenceId, setReferenceId] = useState('');
  function saveProcess() {
    try {
      const name = processName.trim();
      if (!name) throw new Error('Enter a process name.');
      const existing = library.processes.find(row => row.id === processId);
      if (library.processes.some(row => row.name === name && row.id !== processId && (row.scope ?? '') === (existing?.scope ?? ''))) {
        throw new Error('The process name is already in use.');
      }

      const next = { ...existing, id: existing?.id ?? crypto.randomUUID(), name,
        expression: source, references: existing?.references ?? [],
        context: contextText.trim() ? JSON.parse(contextText) : project?.context ?? {} };
      onLibraryChange(saveProcessRecord(library, next));
      setProcessId(next.id);
      setNotice('Saved ' + name + ' to the Process Library.');
    } catch (error) {
      setNotice(error instanceof Error ? error.message : String(error));
    }
  }
  const [source, setSource] = useState('i1 alt[g1,g2] i2');
  const [target, setTarget] = useState<ProcessTarget>(initialTarget);
  const [result, setResult] = useState<ProcessCheck | null>(null);
  const [project, setProject] = useState<DiagramProcessAlgebra | null>(null);
  const [notice, setNotice] = useState('');
  const [definition, setDefinition] = useState('');
  const [contextText, setContextText] = useState('');
  const input = useRef<HTMLTextAreaElement>(null);
  const structure = useOptionalStructure();
  useEffect(() => { setTarget(initialTarget); setResult(null); setDefinition(''); }, [initialTarget]);
  function attachStructureLibrary() {
    if (!structure?.lib) return;
    try {
      const base = contextText.trim() ? JSON.parse(contextText) : (project?.context ?? {});
      if (!base || typeof base !== 'object' || Array.isArray(base)) throw new Error('Check context must be a JSON object.');
      setContextText(JSON.stringify({ ...base, structureLibrary: structure.lib }, null, 2));
      setResult(null);
      setNotice('Attached the active v2 Structure Library to the check context.');
    } catch (e) {
      setNotice(e instanceof Error ? e.message : String(e));
    }
  }
  function localOptions(): CheckOptions {
    if (contextText.trim()) {
      const value = JSON.parse(contextText) as CheckOptions;
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Check context must be a JSON object.');
      for (const item of Object.values(value.definitions ?? {})) {
        if (!item || typeof item.source !== 'string' || !['interaction','SD','SMD','AD','IOD'].includes(item.kind)) {
          throw new Error('Each definition needs a kind and source.');
        }
      }
      if (value.inlineInteractions && (!Array.isArray(value.inlineInteractions) ||
        value.inlineInteractions.some(b => !Number.isInteger(b.start) || !Number.isInteger(b.end) || b.start < 0 || b.end < b.start))) {
        throw new Error('Inline boundaries need valid start and end offsets.');
      }
      return { ...value, ...diagramCheckOptions({ name: project?.name ?? 'Process', source, context: value as Record<string, unknown> }) };
    }
    return project ? diagramCheckOptions(project) : {};
  };
  function options(): CheckOptions {
    const local = localOptions();
    const defKind = target === 'IOD' ? 'SD' : target;
    const definitions = Object.fromEntries(library.processes.flatMap(row => typeof row.expression === 'string' && row.name
      ? [[row.name, { kind: defKind, source: row.expression } as const]] : []));
    return { ...local, allowRecordedPrecedence: project?.source === source, definitions: { ...definitions, ...local.definitions } };
  }
  function check() {
    try {
      const next = checkProcessDocument(source, target, options());
      setResult(next); setDefinition(''); setNotice('');
      return next;
    } catch (e) {
      setResult(null); setNotice(e instanceof Error ? e.message : String(e));
      return null;
    }
  }
  function load() {
    try {
      const current = loadCurrent();
      if (!current) { setNotice('The current diagram has no recorded process expression.'); return; }
      setProject(current); setSource(current.source); setContextText(JSON.stringify(current.context, null, 2)); setResult(null); setDefinition('');
      setNotice((current.context.smdRecords as { mode?: string } | undefined)?.mode === 'authoredPaths'
        ? 'Loaded structural PA authored by diagram editing; the original behavior expression is retained in model records. Cross-diagram conversion requires behavioral PA.'
        : 'Loaded the recorded expression.');
    } catch (e) { setNotice(String(e)); }
  }
  async function generate() {
    const checked = check();
    if (!checked?.compatible || target === 'IOD') return;
    try {
      const model = {
        name: project?.name ?? 'Process', source, context: contextText.trim() ? JSON.parse(contextText) as Record<string, unknown> : project?.context ?? {},
      };
      const opts = options();
      const syntax = { allowRecordedPrecedence: opts.allowRecordedPrecedence };
      if (target === 'AD') {
        if (!window.ActivityUML) await loadActivityEngine();
        if (!window.ActivityUML) throw new Error('Activity diagram engine is unavailable.');
        const adDefinitions = opts.definitions && Object.keys(opts.definitions).length ? opts.definitions : undefined;
        const adModel = adDefinitions ? { ...model, context: { ...model.context, definitions: adDefinitions } } : model;
        const hasNativeAdContext = ['objectFlows', 'options', 'notes', 'library'].some(key => Object.hasOwn(adModel.context, key));
        try {
          const { input: diagram, projection } = generateActivityProjection(adModel, 'smart', window.ActivityUML, {
            checked,
            sharedNamedPreview: () => JSON.parse(generateProcessDiagram(adModel, 'activity', syntax).file) as ActivityEditorInput,
          });
          onGenerated({
            kind: 'activity', name: model.name, activityProjection: projection,
            file: JSON.stringify({ ...diagram, format: DIAGRAM_FORMATS.activity, version: 2 }),
          });
        } catch (adError) {
          if (hasNativeAdContext) throw adError;
          onGenerated(generateProcessDiagram(adModel, 'activity', syntax));
        }
      } else {
        // Checker options project definitions to kind/source. A submachine also needs its own records.
        const context = { ...model.context, ...opts };
        if (target === 'SMD' && model.context.definitions) {
          context.definitions = { ...opts.definitions, ...model.context.definitions as CheckOptions['definitions'] };
        }
        onGenerated(generateProcessDiagram({ ...model, context }, kinds[target], syntax));
      }
    } catch (e) { setNotice(e instanceof Error ? e.message : String(e)); }
  }
  return <details className="process-inspector">
    <summary>Process Algebra · syntax and diagram compatibility</summary>
    <div className="process-inspector-body">
      <div className="process-inspector-actions">
        <label>Process Library <select value={processId} onChange={event => {
          const id = event.target.value;
          const definition = library.processes.find(row => row.id === id);
          setProcessId(id);
          setProcessName(definition?.name ?? '');
          if (!definition) return;
          setProject(null);
          setSource(String(definition.expression));
          setContextText(JSON.stringify(definition.context ?? {}, null, 2));
          setResult(null);
        }}>
          <option value="">New / Save as copy</option>
          {library.processes.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
        </select></label>
        <label>Process name <input value={processName} onChange={event => setProcessName(event.target.value)} /></label>
        <select aria-label="Reference target" value={referenceId} onChange={event => setReferenceId(event.target.value)}>
          <option value="">Choose reference target</option>
          {library.processes.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
        </select>
        <button type="button" disabled={!referenceId} onClick={() => {
          const reference = library.processes.find(row => row.id === referenceId);
          if (!reference) return;
          setSource(value => value.trim() ? value + ' >> ref ' + reference.name : 'ref ' + reference.name);
          setResult(null);
        }}>Insert reference</button>
        <button type="button" onClick={saveProcess}>Save to Process Library</button>
      </div>
      <label>Process expression
        <textarea ref={input} value={source} rows={4} spellCheck={false}
          placeholder="e.g. i1 alt[g1,g2] i2 or i1 alt[g1,g2] i2 alt[g3] i3 alt[-] i4"
          onChange={e => { setSource(e.target.value); setResult(null); setDefinition(''); setNotice(''); }} />
      </label>
      <div className="process-inspector-actions">
        <button type="button" onClick={load}>Load current diagram</button>
        <label htmlFor="process-target-select">Target</label>
        <select id="process-target-select" value={target} onChange={e => { setTarget(e.target.value as ProcessTarget); setResult(null); setDefinition(''); }}>
          {(['SD','SMD','AD','IOD'] as const).map(t => <option key={t}>{t}</option>)}
        </select>
        <button type="button" onClick={check}>Check</button>
        <button type="button" disabled={target === 'IOD'} onClick={generate}>Generate preview</button>
      </div>
      <details>
        <summary>Model records, definitions and IOD boundaries</summary>
        <label>Optional model/check context (JSON)
          <textarea rows={4} value={contextText} spellCheck={false}
            placeholder={'{"definitions":{"ChargeCard":{"kind":"interaction","source":"i1"}}}'}
            onChange={e => { setContextText(e.target.value); setResult(null); setNotice(''); }} />
        </label>
        <button type="button" disabled={structure?.lib?.version !== 2} onClick={attachStructureLibrary}>
          Attach active Structure Library
        </button>
      </details>
      {notice && <p role="status">{notice}</p>}
      {result && <div aria-live="polite">
        <p>{result.validSyntax ? 'Valid process algebra.' : 'Syntax error.'} {result.validSyntax && (result.compatible ? 'Compatible with the selected diagram.' : 'The selected diagram cannot display this expression.')}</p>
        <ul>{result.diagnostics.map((d, i) => <li key={i}>
          <button type="button" onClick={() => {
            if (d.path?.length) setDefinition(d.source);
            else {
              setDefinition(''); input.current?.focus();
              input.current?.setSelectionRange(d.span.start.offset, d.span.end.offset);
            }
          }}>{formatProcessDiagnostic(d)}{d.origin ? ' Model element: ' + d.origin : ''}</button>
          {d.path?.length ? <button type="button" onClick={() => {
            setDefinition(d.source);
            requestAnimationFrame(() => {
              const el = document.getElementById('process-definition-source') as HTMLTextAreaElement | null;
              el?.focus(); el?.setSelectionRange(d.span.start.offset, d.span.end.offset);
            });
          }}>Locate in definition</button> : null}
        </li>)}</ul>
        {definition && <textarea id="process-definition-source" aria-label="Referenced definition" readOnly value={definition} rows={3} />}
      </div>}
    </div>
  </details>;
}

