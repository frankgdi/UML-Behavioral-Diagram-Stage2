/**
 * Shared interaction editor (Task 4): one dialog the State Machine, Sequence and Activity editors use
 * to edit an interaction definition (src/shared/interaction). The fields the current diagram shows are
 * listed first; the other common fields (caller, callee, operation, pre / post, behavior references…)
 * can be filled in any diagram and are kept in the document's interaction library.
 */
import { useContext, useEffect, useId, useMemo, useRef, useState } from 'react';
import type { FormEvent, MouseEvent as ReactMouseEvent, ReactNode } from 'react';
import { formatSignature, parseSignature } from '../shared/interaction/signature';
import type { DiagramKind, InteractionDefinition, InteractionLibrary, MessageSort } from '../shared/interaction/types';
import * as B from '../bdd/integration.mjs';
import { definitionFromDraft, draftFromDefinition, list, MESSAGE_SORT_OPTIONS, opt, validateDefinition, type Draft } from './interactionDraft';
import { listDeclaredOperations, listDeclaredSignals, useOptionalStructure } from './mns/structureContext';
import { linkedDefinition, linkedUsage, publishInteraction } from '../shared/libraries/interaction';
import { resolveOperation } from '../shared/libraries/operationLinks';
import { SharedLibraryContext } from './sharedLibraryContext';
import './interactionEditor.css';

export interface InteractionParticipant {
  id: string;
  label?: string;
}

export interface InteractionEditorProps {
  diagram: DiagramKind;
  /** What is being edited, e.g. "Transition e1". */
  elementLabel: string;
  /** The definition the element refers to (library entry overlaid with the element's own fields). */
  definition: InteractionDefinition | null;
  /** The document's interaction library (ids offered for linking). */
  library: InteractionLibrary;
  /** How many elements of this document use each interaction id. */
  usages: ReadonlyMap<string, number>;
  /** SD lifelines (caller / callee are chosen from them). */
  participants?: InteractionParticipant[];
  /** An element may stay unlinked (SMD transitions, AD nodes); SD messages always have an id. */
  idRequired?: boolean;
  managedSequenceSite?: boolean;
  sequenceScope?: { value: 'use' | 'definition'; change?(scope: 'use' | 'definition'): void };
  actionUsage?: { hasEntry: boolean };
  onSave(definition: InteractionDefinition): void;
  onClose(): void;
  onDelete?(): void;
  onOpenProcessAlgebra?(target: string): void;
}

const DIAGRAM_NAMES: Record<DiagramKind, string> = { smd: 'State Machine（狀態機圖）', sd: 'Sequence（循序圖）', ad: 'Activity（活動圖）' };

export function InteractionEditor(props: InteractionEditorProps) {
  const { diagram, elementLabel, definition, library, usages, participants, idRequired = false } = props;
  const messageUse = props.sequenceScope?.value === 'use';
  const [base, setBase] = useState<InteractionDefinition | null>(definition);
  const [draft, setDraft] = useState<Draft | null>(definition ? draftFromDefinition(definition) : null);
  const [error, setError] = useState<string | null>(null);
  const datalistId = useId();
  const backdropRef = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLFormElement>(null);
  const onCloseRef = useRef(props.onClose);
  onCloseRef.current = props.onClose;

  // The dialog is modal for the keyboard: while it is open, no keydown reaches any other listener, so
  // the editors' window / document shortcuts (Delete / Backspace deletes the selected state,
  // transition, message or node) never run, wherever focus is: in a field, on a button, on the card or
  // on <body> after a click on the dialog's background. The listener is on window in the capture phase
  // (it runs before every editor listener) and does not depend on the dialog element being rendered yet.
  // Only propagation is stopped, not the default action, so typing, Tab, Enter and Space still work.
  const open = Boolean(definition);
  useEffect(() => {
    if (!open) return;
    const onWindowKey = (event: KeyboardEvent) => {
      event.stopImmediatePropagation();
      if (event.key === 'Escape') {
        event.preventDefault();
        onCloseRef.current();
      }
    };
    window.addEventListener('keydown', onWindowKey, true);
    return () => window.removeEventListener('keydown', onWindowKey, true);
  }, [open]);

  // Keep focus inside the dialog when its background, labels or text are clicked.
  const keepFocus = (event: ReactMouseEvent) => {
    const target = event.target as HTMLElement;
    if (target.closest('input, select, textarea, button, summary, a, [tabindex]:not([tabindex="-1"])')) return;
    event.preventDefault();
    cardRef.current?.focus({ preventScroll: true });
  };

  const sharedContext = useContext(SharedLibraryContext);
  const shared = props.managedSequenceSite ? null : sharedContext;
  const exchange = shared?.library;
  const exchangeRef = useRef(exchange);
  exchangeRef.current = exchange;
  const structure = useOptionalStructure();
  const declaredOps = useMemo(() => listDeclaredOperations(structure?.lib ?? null), [structure?.lib]);
  const operationNames = useMemo(() => new Map(declaredOps.map(op => [op.id, op.name])), [declaredOps]);
  const namesRef = useRef(operationNames);
  namesRef.current = operationNames;
  const [sharedInteractionId, setSharedInteractionId] = useState('');
  const [sharedConditionId, setSharedConditionId] = useState('');
  useEffect(() => {
    const currentExchange = exchangeRef.current;
    const current = definition && currentExchange ? linkedDefinition(currentExchange, definition) : definition;
    const linked = current && resolveOperation(current, namesRef.current);
    const usage = definition && currentExchange ? linkedUsage(currentExchange, definition) : undefined;
    setSharedInteractionId(typeof usage?.interactionId === 'string' ? usage.interactionId : '');
    setSharedConditionId(typeof usage?.conditionId === 'string' ? usage.conditionId : '');
    setBase(linked);
    setDraft(linked ? draftFromDefinition(linked) : null);
    setError(null);
  }, [definition]);
  const declaredSignals = useMemo(() => listDeclaredSignals(structure?.lib ?? null), [structure?.lib]);
  const libraryIds = useMemo(() => Object.keys(library).sort(), [library]);
  if (!definition || !draft || !base) return null;

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setDraft((prev) => (prev ? { ...prev, [key]: value } : prev));
  const id = draft.id.trim();
  const otherExisting = id && id !== definition.id && library[id] ? library[id] : null;
  const uses = id ? (usages.get(id) ?? 0) : 0;
  const sharedWith = id === definition.id ? Math.max(0, uses - 1) : uses;
  const inherited = base.smd?.inheritedGuards ?? [];
  const paTarget = draft.expression.trim() || draft.reference.trim();

  const loadExisting = () => {
    if (!otherExisting) return;
    // Inherited / enclosing PA guards belong to this transition, not to the definition being loaded.
    const loaded: InteractionDefinition =
      diagram === 'smd'
        ? {
            ...otherExisting,
            smd: { ...otherExisting.smd, inheritedGuards: base.smd?.inheritedGuards, inheritedSources: base.smd?.inheritedSources },
          }
        : otherExisting;
    const resolved = resolveOperation(loaded, operationNames);
    setBase(resolved);
    setDraft(draftFromDefinition(resolved));
    setError(null);
  };

  const fillFromSignature = () => {
    const sig = parseSignature(draft.signature);
    if (!sig) return setError('Unrecognized operation signature, e.g. Order.process(item, qty): bool（操作簽章格式無法辨識）');
    setError(null);
    setDraft({
      ...draft, operation: sig.operation,
      ...(!props.sequenceScope ? { args: sig.arguments.join(', '), returnValue: sig.returnValue ?? '' } : {}),
    });
  };

  const signatureFromParts = () => {
    if (!draft.operation.trim()) return;
    set(
      'signature',
      formatSignature({ owner: draft.callee.trim() || undefined, operation: draft.operation.trim(), arguments: list(draft.args), returnValue: opt(draft.returnValue) }),
    );
  };

  function loadSharedInteraction(id: string) {
    setSharedInteractionId(id);
    if (!id) return;
    const row = shared?.library.interactions.find(item => item.id === id);
    if (!row || !base || !draft) return;
    const current = definitionFromDraft(base, draft, diagram);
    const next = {
      ...row,
      id: current.id,
      caller: current.caller,
      callee: current.callee,
      guard: current.guard,
      pre: current.pre,
      post: current.post,
      extra: { ...(row.extra as InteractionDefinition['extra']), ...current.extra },
      smd: {
        ...(row.smd as InteractionDefinition['smd']),
        triggers: current.smd?.triggers,
        inheritedGuards: current.smd?.inheritedGuards,
        inheritedSources: current.smd?.inheritedSources,
      },
    } as InteractionDefinition;
    const resolved = resolveOperation(next, operationNames);
    setBase(resolved);
    setDraft(draftFromDefinition(resolved));
  }

  function loadSharedCondition(id: string) {
    setSharedConditionId(id);
    const row = shared?.library.conditions.find(item => item.id === id);
    if (!row || !draft) return;
    const triggers = (row.triggers as unknown[]).filter((item): item is string => typeof item === 'string');
    const fields = draftFromDefinition({ id: draft.id, guard: row.guard as string | undefined, smd: { triggers } });
    setDraft({ ...draft, guard: fields.guard, triggers: fields.triggers });
  }

  function syncStructureBinding(next: InteractionDefinition) {
    if (!next.operationRefId || !structure?.current?.()) return;
    const opItem = declaredOps.find((o) => o.id === next.operationRefId);
    if (!opItem) return;
    const ws = diagram === 'smd' ? 'state-machine' : diagram === 'sd' ? 'sequence' : 'activity';
    const interId = next.id || elementLabel;
    const useId = `use-${ws}-${interId}`.replace(/[^A-Za-z0-9_-]/g, '_');
    try {
      structure.update((lib) =>
        B.bindInteraction(
          lib,
          {
            workspace: ws,
            interactionId: interId,
            operation: next.operation ?? opItem.name,
            arguments: next.arguments ?? [],
            ...(next.returnValue !== undefined ? { returnValue: next.returnValue } : {}),
            ...(next.guard ? { guard: next.guard } : {}),
          },
          {
            id: useId,
            receiverTypeId: next.receiverTypeId || opItem.ownerId,
            roleId: next.receiverRoleId || '',
            operationId: opItem.id,
          },
        ),
      );
    } catch {
      // Leave local interaction edit intact if shared binding constraints reject this receiver/role.
    }
  }

  function saveShared() {
    if (!shared || !base || !draft) return;
    try {
      const next = definitionFromDraft(base, draft, diagram);
      const problem = validateDefinition(next, diagram, idRequired);
      if (problem) throw new Error(problem);
      const selectedCondition = sharedConditionId
        ? shared.library.conditions.find(item => item.id === sharedConditionId)
        : undefined;
      const condTriggers = Array.isArray(selectedCondition?.triggers)
        ? selectedCondition.triggers.filter((item): item is string => typeof item === 'string')
        : [];
      const nextTriggers = next.smd?.triggers ?? [];
      const condMatches = selectedCondition
        && (selectedCondition.guard ?? undefined) === (next.guard ?? undefined)
        && JSON.stringify(condTriggers) === JSON.stringify(nextTriggers);
      const effectiveConditionId = condMatches ? sharedConditionId : undefined;
      const published = publishInteraction(shared.library, next, diagram, elementLabel,
        sharedInteractionId || undefined, effectiveConditionId,
        { updateInteraction: Boolean(sharedInteractionId) });
      const attributes = next.extra?.attributes as Record<string, unknown> | undefined;
      const extra = diagram === 'smd'
        ? { ...next.extra, attributes: { ...attributes, librarySiteId: published.siteId } }
        : { ...next.extra, librarySiteId: published.siteId };
      props.onSave({ ...next, extra });
      syncStructureBinding(next);
      shared.onChange(published.library);
      props.onClose();
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    }
  }

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const next = definitionFromDraft(base, draft, diagram);
    const problem = validateDefinition(next, diagram, idRequired);
    if (problem) return setError(problem);
    try {
      props.onSave(next);
      if (!messageUse) syncStructureBinding(next);
      props.onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const participantSelect = (key: 'caller' | 'callee', disabled: boolean) =>
    participants ? (
      <select value={draft[key]} disabled={disabled} onChange={(e) => set(key, e.target.value)}>
        <option value="">(none)（無）</option>
        {participants.map((p) => (
          <option key={p.id} value={p.id}>
            {p.label && p.label !== p.id ? `${p.label} (${p.id})` : p.id}
          </option>
        ))}
        {draft[key] && !participants.some((p) => p.id === draft[key]) && <option value={draft[key]}>{draft[key]}</option>}
      </select>
    ) : (
      <input value={draft[key]} disabled={disabled} onChange={(e) => set(key, e.target.value)} />
    );

  const sort = draft.messageSort;
  const callerField = (
    <Field label="Caller / Sender（呼叫者）">{participantSelect('caller', diagram === 'sd' && sort === 'found')}</Field>
  );
  const calleeField = (
    <Field label="Callee / Receiver（被呼叫者）">
      {participantSelect('callee', diagram === 'sd' && (sort === 'lost' || sort === 'self'))}
    </Field>
  );
  const nameField = (
    <Field label={diagram === 'sd' ? 'Name / Message label（名稱）' : diagram === 'ad' ? 'Name / Action label（名稱）' : 'Interaction Name / Effect（名稱）'}>
      <input value={draft.name} onChange={(e) => set('name', e.target.value)} autoFocus />
    </Field>
  );
  const guardField = (
    <Field label="Guard（守衛條件）">
      <input disabled={props.actionUsage?.hasEntry === false} value={draft.guard} onChange={(e) => set('guard', e.target.value)} placeholder="e.g. ready && i < 3" />
    </Field>
  );
  const prePost = (
    <>
      <Field label="Precode（前置程式碼）">
        <input value={draft.pre} onChange={(e) => set('pre', e.target.value)} placeholder="e.g. i = 0" />
      </Field>
      <Field label="Postcode（後置程式碼）">
        <input value={draft.post} onChange={(e) => set('post', e.target.value)} placeholder="e.g. i++" />
      </Field>
    </>
  );
  const selectStructureBinding = (encoded: string) => {
    if (!encoded) {
      setDraft((prev) => (prev ? { ...prev, operationRefId: '', signalRefId: '', receiverTypeId: '', receiverRoleId: '' } : prev));
      return;
    }
    if (encoded.startsWith('op:')) {
      const opId = encoded.slice(3);
      const opItem = declaredOps.find((o) => o.id === opId);
      if (!opItem) return;
      setDraft((prev) =>
        prev
          ? {
              ...prev,
              operationRefId: opItem.id,
              signalRefId: '',
              receiverTypeId: opItem.ownerId,
              operation: opItem.name,
              signature: opItem.signature,
            }
          : prev,
      );
      return;
    }
    if (encoded.startsWith('sig:')) {
      const sigId = encoded.slice(4);
      const sigItem = declaredSignals.find((s) => s.id === sigId);
      if (!sigItem) return;
      setDraft((prev) =>
        prev
          ? {
              ...prev,
              signalRefId: sigItem.id,
              operationRefId: '',
              receiverTypeId: sigItem.ownerId ?? '',
              operation: prev.operation || sigItem.name,
              triggers: diagram === 'smd' && !prev.triggers.trim() ? sigItem.name : prev.triggers,
            }
          : prev,
      );
    }
  };
  const selectedStructureBinding = draft.operationRefId
    ? `op:${draft.operationRefId}`
    : draft.signalRefId
      ? `sig:${draft.signalRefId}`
      : '';
  const actuals = (
    <>
      <Field label={sort === 'signal' ? 'Payload, comma-separated' : props.sequenceScope ? 'Actual arguments（實參） / Arguments, comma-separated' : 'Arguments, comma-separated（參數，逗號分隔）'}>
        <input value={draft.args} onChange={(e) => set('args', e.target.value)} />
      </Field>
      <Field label={props.sequenceScope ? 'Result destination（結果目的地）' : 'Return value'}>
        <input value={draft.returnValue} onChange={(e) => set('returnValue', e.target.value)} />
      </Field>
    </>
  );
  const operation = (
    <>
      {(declaredOps.length > 0 || declaredSignals.length > 0) && (
        <Field label="BDD Structure Declaration（綁定結構庫 Operation / Signal）">
          <select value={selectedStructureBinding} onChange={(e) => selectStructureBinding(e.target.value)}>
            <option value="">(unlinked — custom text / 自行輸入)</option>
            {declaredOps.map((opItem) => (
              <option key={`op:${opItem.id}`} value={`op:${opItem.id}`}>
                Operation: {opItem.signature} ({opItem.id})
              </option>
            ))}
            {declaredSignals.map((sigItem) => (
              <option key={`sig:${sigItem.id}`} value={`sig:${sigItem.id}`}>
                «signal» {sigItem.name} ({sigItem.id})
              </option>
            ))}
          </select>
          {(draft.operationRefId || draft.signalRefId) && (
            <div className="ie-note">
              已綁定 BDD 宣告 ID（{draft.operationRefId || draft.signalRefId}）。
              {props.sequenceScope ? '個別訊息可在「僅此訊息」設定實參與結果。' : '下方的實參與回傳值僅屬於此呼叫點。'}
            </div>
          )}
        </Field>
      )}
      <Field label="Operation Signature（操作簽章）">
        <div className="ie-inline">
          <input
            value={draft.signature}
            onChange={(e) => set('signature', e.target.value)}
            placeholder="e.g. Order.process(In: order; Out: result): bool"
          />
          <button type="button" onClick={fillFromSignature} title={props.sequenceScope ? 'Read operation name from the signature' : 'Fill operation / arguments / return from the signature'}>
            Split ↓（拆解）
          </button>
        </div>
      </Field>
      <div className="ie-grid3">
        {diagram === 'sd' && (sort === 'signal' || sort === 'asynchronous') && (
          <Field label={sort === 'signal' ? 'Signal ID' : 'Operation ID'}>
            {sort === 'signal'
              ? <input value={draft.signalRefId} onChange={e => set('signalRefId', e.target.value)} />
              : <input value={draft.operationRefId} onChange={e => set('operationRefId', e.target.value)} />}
          </Field>
        )}
        <Field label={sort === 'signal' ? 'Signal' : 'Operation'}>
          <input value={draft.operation} onChange={(e) => set('operation', e.target.value)} />
        </Field>
        {actuals}
      </div>
      {!props.sequenceScope && <button type="button" className="ie-link" onClick={signatureFromParts} disabled={!draft.operation.trim()}>
        ↑ Build signature from operation / arguments / return（產生簽章）
      </button>}
    </>
  );
  const behavior = (
    <>
      <Field label="Behavior Reference（PA 參照）">
        <div className="ie-inline">
          <input value={draft.reference} onChange={(e) => set('reference', e.target.value)} placeholder="e.g. ref ProcessOrder" />
          {paTarget && props.onOpenProcessAlgebra && (
            <button type="button" onClick={() => props.onOpenProcessAlgebra!(paTarget)}>
              Open PA（開啟 PA）
            </button>
          )}
        </div>
      </Field>
      <Field label="Behavior Expression（行內 PA 運算式）">
        <textarea rows={2} value={draft.expression} onChange={(e) => set('expression', e.target.value)} />
      </Field>
      <Field label="Behavior Specification（行為說明）">
        <textarea rows={2} value={draft.specification} onChange={(e) => set('specification', e.target.value)} />
      </Field>
    </>
  );

  // The fields this diagram displays, then the rest of the common definition.
  let own: ReactNode;
  let common: ReactNode;
  if (diagram === 'smd') {
    own = (
      <>
        <Field label="Triggers, comma-separated（觸發事件，逗號分隔）">
          <input value={draft.triggers} onChange={(e) => set('triggers', e.target.value)} placeholder="e.g. signal[start], after[5s]" />
        </Field>
        {guardField}
        {inherited.length > 0 && (
          <div className="ie-readonly">
            <strong>Inherited / Enclosing PA Guards — read-only（唯讀保留）:</strong>
            <div>{inherited.join(' && ')}</div>
            {(base.smd?.inheritedSources ?? []).length > 0 && <small>Sources（來源）: {base.smd!.inheritedSources!.join(', ')}</small>}
          </div>
        )}
        {nameField}
        <Field label="SMD-specific Name（狀態機優先顯示名稱）">
          <input value={draft.smdName} onChange={(e) => set('smdName', e.target.value)} />
        </Field>
        {prePost}
        {operation}
        {behavior}
        <Field label="Transition Kind / Attribute">
          <input value={draft.transitionKind} onChange={(e) => set('transitionKind', e.target.value)} placeholder="e.g. external / local" />
        </Field>
      </>
    );
    common = (
      <>
        {callerField}
        {calleeField}
      </>
    );
  } else if (diagram === 'sd') {
    own = (
      <>
        <Field label="UML Message Sort（訊息種類）">
          <select value={sort} onChange={(e) => set('messageSort', e.target.value as MessageSort | 'signal')}>
            {MESSAGE_SORT_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </Field>
        {callerField}
        {calleeField}
        {nameField}
        {guardField}
        {props.sequenceScope && (messageUse ? <div className="ie-grid3">{actuals}</div> : operation)}
      </>
    );
    common = (
      <>
        {!props.sequenceScope && operation}
        {prePost}
        {behavior}
        <Field label="State machine triggers（狀態機觸發事件）">
          <input value={draft.triggers} onChange={(e) => set('triggers', e.target.value)} />
        </Field>
      </>
    );
  } else {
    own = (
      <>
        {nameField}
        {base.ad?.kind && (
          <div className="ie-readonly">
            <strong>Node kind（節點種類）:</strong> {base.ad.kind}
          </div>
        )}
        <div className="ie-grid3">
          <Field label="Object type（物件型別）">
            <input value={draft.adType} onChange={(e) => set('adType', e.target.value)} />
          </Field>
          <Field label="Object state（物件狀態）">
            <input value={draft.adState} onChange={(e) => set('adState', e.target.value)} />
          </Field>
          <Field label="Keyword（關鍵字）">
            <input value={draft.adKeyword} onChange={(e) => set('adKeyword', e.target.value)} />
          </Field>
        </div>
      </>
    );
    common = (
      <>
        {callerField}
        {calleeField}
        {operation}
        {guardField}
        {prePost}
        {behavior}
      </>
    );
  }

  return (
    <div className="ie-backdrop" role="dialog" aria-modal="true" aria-label="Edit Interaction" ref={backdropRef} onMouseDown={keepFocus}>
      <form className="ie-card" onSubmit={submit} ref={cardRef} tabIndex={-1}>
        <div className="ie-header">
          <h2>
            Edit Interaction（編輯互動） <span className="ie-sub">{elementLabel} · {DIAGRAM_NAMES[diagram]}</span>
          </h2>
          <button type="button" onClick={props.onClose} aria-label="Close">
            ✕
          </button>
        </div>

        <div className="ie-body">
          <fieldset>
            <legend>{messageUse ? 'Message use（單次使用）' : 'Interaction definition（互動定義）'}</legend>
            {props.sequenceScope?.change && (
              <Field label="Edit scope（編輯範圍）">
                <select value={props.sequenceScope.value} onChange={event =>
                  props.sequenceScope?.change?.(event.target.value === 'use' ? 'use' : 'definition')}>
                  <option value="use">This message only（僅此訊息）</option>
                  <option value="definition">Shared definition（共用定義）</option>
                </select>
              </Field>
            )}
            <Field label={idRequired ? 'Interaction ID' : 'Interaction ID — leave empty to edit only this element（留空＝不共用，只改此元素）'}>
              <input value={draft.id} disabled={messageUse} onChange={(e) => set('id', e.target.value)} list={datalistId} />
            </Field>
            <datalist id={datalistId}>
              {libraryIds.map((libId) => (
                <option key={libId} value={libId}>
                  {library[libId].name ?? ''}
                </option>
              ))}
            </datalist>
            {!messageUse && (otherExisting ? (
              <div className="ie-note">
                "{id}" is an existing shared interaction used by {usages.get(id) ?? 0} element(s); saving overwrites its definition with this form.
                （「{id}」已是共用互動，儲存會以此表單覆寫它的定義）
                <button type="button" className="ie-link" onClick={loadExisting}>
                  Load the existing definition of "{id}"（載入現有定義）
                </button>
              </div>
            ) : (
              id && sharedWith > 0 && <div className="ie-note">
                {props.sequenceScope ? `另有 ${sharedWith} 個訊息使用此定義。各訊息的個別設定優先。`
                  : `Shared with ${sharedWith} other element(s); they are updated when you save.`}
              </div>
            ))}
          </fieldset>

          <fieldset>
            <legend>Fields shown in this diagram（此圖顯示的欄位）— {DIAGRAM_NAMES[diagram]}</legend>
            {own}
          </fieldset>

          {!messageUse && (
            <>
              {props.actionUsage && (
                <div className="ie-note">
                  Name, operation and behavior are shared. Arguments and return value apply to this action only.
                  {props.actionUsage.hasEntry ? ' Guard applies to its incoming flow.' : ' Edit guards on individual flows.'}
                </div>
              )}
              <details className="ie-common" open={props.actionUsage ? true : undefined}>
                <summary>
                  {props.actionUsage
                    ? 'Action parameters and behavior（動作參數與行為）'
                    : 'Common fields used by other diagrams（其他圖使用的共用欄位）'}
                </summary>
                {common}
              </details>
            </>
          )}
        </div>

        {error && (
          <div className="ie-error" role="alert">
            {error}
          </div>
        )}
        <div className="ie-footer">
          {props.onDelete && (
            <button
              type="button"
              className="ie-danger"
              onClick={() => {
                try {
                  props.onDelete!();
                  props.onClose();
                } catch (err) {
                  setError(err instanceof Error ? err.message : String(err));
                }
              }}
            >
              Delete element（刪除元素）
            </button>
          )}
          <span className="ie-spacer" />
          <button type="button" onClick={props.onClose}>
            Cancel（取消）
          </button>
          {shared && <>
            <select aria-label="Shared interaction" value={sharedInteractionId}
              onChange={event => loadSharedInteraction(event.target.value)}>
              <option value="">New shared interaction</option>
              {shared.library.interactions.map(row => <option key={row.id} value={row.id}>{row.name || row.id}</option>)}
            </select>
            <select aria-label="Shared condition" value={sharedConditionId}
              onChange={event => loadSharedCondition(event.target.value)}>
              <option value="">Use local condition</option>
              {shared.library.conditions.map(row => <option key={row.id} value={row.id}>{row.name || row.id}</option>)}
            </select>
            <button type="button" onClick={saveShared}>Save to Shared Library</button>
          </>}
          <button type="submit" className="ie-primary">
            Save interaction（儲存互動）
          </button>
        </div>
      </form>
    </div>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="ie-field">
      <span>{label}</span>
      {children}
    </label>
  );
}
