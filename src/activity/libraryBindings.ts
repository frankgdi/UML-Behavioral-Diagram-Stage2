import { readLibrary, libraryIssues, type RecordData } from '../shared/libraries/model';
import { parseProcess, type ProcessNode } from '../conversion/processLanguage';
import { saveProcessRecord } from '../shared/libraries/process';
import { linkedDefinition } from '../shared/libraries/interaction';
import type { ActivityEditorInput } from './semanticIntegration';

type Context = Record<string, unknown>;
export function bindLibrary(input: ActivityEditorInput, context: Context, source: string) {
  if (context.library === undefined) return;
  const lib = readLibrary(context.library);
  const issues = libraryIssues(lib);
  if (issues.length) throw Error(issues.join(', '));
  const process = lib.processes.find(p => p.id === context.processId);
  if (context.processId !== undefined && process?.expression !== source) throw Error('Invalid library process');
  const occurrences: ProcessNode[] = [];
  function visit(n:ProcessNode) {
    if (n.kind==='interaction') occurrences.push(n);
    n.children.forEach(visit);
    n.attributes?.forEach(a=>a.bodies.forEach(visit));
  }
  if (process) {
    const {ast} = parseProcess(source);
    if (!ast) throw Error('Invalid library expression');
    visit(ast);
    occurrences.sort((a,b)=>a.operator.span.start.offset-b.operator.span.start.offset);
    const calls = input.nodes.filter(n => n.ref);
    const refs = [...process.references as RecordData[]].sort((a,b)=>Number(a.start)-Number(b.start));
    if (calls.length !== refs.length) throw Error('Missing process reference');
    refs.forEach((ref,i)=>{
      if (calls[i].ref !== ref.token || source.slice(Number(ref.start), Number(ref.end)) !== ref.token ||
          !lib.processes.some(p => p.id === ref.targetProcessId && p.name===ref.token && (p.scope ?? '')===(process.scope ?? ''))) throw Error('Invalid process reference');
      calls[i].targetProcessId = ref.targetProcessId;
      calls[i].referenceId = ref.id;
    });
  }
  for (const usage of lib.usages) {
    for (const site of usage.sites as RecordData[]) {
      const native = process && site.processId === process.id;
      if (!native && (site.diagram !== 'AD' || site.processId !== undefined)) continue;
      const node = native ? input.nodes.filter(n => n.interaction === site.token)[Number(site.ordinal)]
        : input.nodes.find(n => n.id === site.element);
      const span = occurrences.filter(n=>n.operator.text===site.token)[Number(site.ordinal)]?.operator.span;
      if (!node || node.libraryBinding || site.localId && site.localId!==node.interaction ||
          native && (!Number.isInteger(site.ordinal) || !span || site.start!==span.start.offset || site.end!==span.end.offset ||
          source.slice(Number(site.start), Number(site.end)) !== site.token)) throw Error('Invalid library site ' + site.id);
      node.usageId = site.id;
      const role = (site.bindings as Context | undefined)?.roleId;
      if (role && (node.invocation as Context)?.kind==='operation') (node.invocation as Context).receiverRoleId = role;
      node.libraryBinding = { libraryId: lib.libraryId, usageId: usage.id, siteId: site.id,
        interactionId: usage.interactionId, conditionId: usage.conditionId, bindings: site.bindings ?? null };
    }
  }
  for (const edge of input.edges) {
    const h = edge.handler as Context | undefined;
    if (!h) continue;
    const target = h.kind === 'region' ? lib.conditions.find(c => c.id === h.conditionId)
      : h.kind === 'catch' ? lib.structure.find(c => c.id === edge.name && c.recordFamily === 'definitions')
      : lib.interactions.find(i => i.id === h.event);
    if (!target) throw Error('Invalid library handler ' + edge.id);
    h.libraryId = lib.libraryId;
    h.targetId = target.id;
  }
}

// Adapt Group C's shared occurrence records before the native builder creates pins.
export function libraryContext(context: Context): Context {
  if (context.library === undefined || context.processId === undefined) return context;
  const lib = readLibrary(context.library);
  const interactions: Context = {...context.interactions as Context};
  const definitions: Context = Object.create(null);
  const owner = lib.processes.find(p=>p.id===context.processId);
  if (!owner) throw Error('Unknown library process');
  for (const p of lib.processes) {
    if ((p.scope ?? '')!==(owner.scope ?? '')) continue;
    if (!p.name || Object.hasOwn(definitions,p.name)) throw Error('Ambiguous library process');
    definitions[p.name] = {kind:'AD',source:p.expression};
  }
  const seen = new Map<string,string>();
  for (const usage of lib.usages) for (const site of usage.sites as RecordData[]) {
    if (site.processId !== context.processId || typeof site.token !== 'string') continue;
    const id = site.token;
    const d = linkedDefinition(lib,{id,extra:{librarySiteId:site.id}});
    const op = lib.structure.find(t=>t.id===d.operationRefId && t.kind==='operation');
    if (d.operationRefId && !op) throw Error('Invalid library operation');
    const definition = { ...d.ad, label:d.name ?? id, receiverTypeId:op ? op.ownerId : d.receiverTypeId, arguments:d.arguments, returnValue:d.returnValue,
      ...(op ? {kind:'operationCall', operation:d.operation ?? op.name, signature:d.signature,
        operationRefId:op.id, receiverRoleId:d.receiverRoleId}
        : d.behavior?.reference ? {kind:'call',reference:d.behavior.reference} : {}),
      ...(interactions[id] as Context) };
    if (seen.has(id) && seen.get(id)!==usage.interactionId) throw Error('Conflicting definitions for '+id);
    seen.set(id,String(usage.interactionId));
    interactions[id] = definition;
  }
  return {...context,definitions,interactions};
}

// Structure features carry owner, order and direction. Only validate explicit
// pin assignments against a published parameter list. A signature string
// or the absence of a list cannot establish an operation's formal parameters.
function checkOperationPins(structure: RecordData[], call: Context, pins: Context[]) {
  const formals = structure.filter(f => f.recordFamily === 'features' && f.kind === 'parameter'
    && f.ownerId === call.operationRefId && f.state !== 'proposed');
  if (!formals.length || (!call.argumentPins && !call.resultPin)) return;
  formals.sort((a,b) => Number(a.order) - Number(b.order));
  const args = formals.filter(f => f.direction === 'in' || f.direction === 'inout');
  const results = formals.filter(f => f.direction === 'return');
  const matches = (id: unknown, formal?: RecordData) => {
    const pin = pins.find(p => p.id === id);
    const type = structure.find(d => d.recordFamily === 'definitions' && d.id === formal?.typeId);
    return !!pin && !!type && (pin.type === type.id || (type.name && pin.type === type.name &&
      structure.filter(d => d.recordFamily === 'definitions' && d.name === type.name).length === 1));
  };
  if (Array.isArray(call.argumentPins) && (args.length !== call.argumentPins.length ||
      call.argumentPins.some((id,i) => !matches(id,args[i])))) throw Error('Invalid operation argument pin mapping');
  if (call.resultPin && (results.length !== 1 || !matches(call.resultPin,results[0])))
    throw Error('Invalid operation return pin mapping');
}

export function checkLibraryGraph(input: ActivityEditorInput, context: Context) {
  if (context.library === undefined) return;
  const lib = readLibrary(context.library);
  const issues = libraryIssues(lib);
  if (issues.length) throw Error(issues.join(', '));
  for (const region of (input.regions ?? []) as Context[]) {
    const conditional = region.conditional as {clauses:Context[]} | undefined;
    for (const clause of conditional?.clauses ?? []) {
      if (clause.conditionId !== undefined && !lib.conditions.some(c=>c.id===clause.conditionId))
        throw Error('Invalid clause condition');
    }
  }
  const owner = lib.processes.find(p=>p.id===context.processId);
  for (const node of input.nodes) {
    const port = node.boundary as Context | undefined;
    if (port?.elementTypeId !== undefined && !lib.structure.some(t=>t.id===port.elementTypeId &&
        t.recordFamily==='definitions')) throw Error('Invalid expansion element type');
    if (port?.elementTypeId && !lib.structure.some(t=>t.id===port.elementTypeId &&
        (t.name===port.elementType || t.id===port.elementType))) throw Error('Invalid collection element type mismatch');
    if (port?.collectionId !== undefined) {
      const feature = lib.structure.find(t=>t.id===port.collectionId);
      if (!feature || feature.recordFamily!=='features' || !feature.typeId || feature.typeId!==port.elementTypeId)
        throw Error('Invalid typed collection feature');
    }
    if (node.referenceId && !node.targetProcessId) throw Error('Missing process target');
    if (node.targetProcessId && !lib.processes.some(p=>p.id===node.targetProcessId && p.name===node.ref && (p.scope ?? '')===(owner?.scope ?? '')))
      throw Error('Invalid process target');
    const binding = node.libraryBinding as Context | undefined;
    if (!binding) continue;
    const usage = lib.usages.find(u=>u.id===binding.usageId);
    if (!usage || binding.libraryId!==lib.libraryId || usage.interactionId!==binding.interactionId ||
        !lib.interactions.some(i=>i.id===usage.interactionId) || binding.siteId!==node.usageId ||
        !(usage.sites as RecordData[]).some(s=>s.id===node.usageId)) throw Error('Invalid occurrence');
    const a = node.invocation as Context | undefined;
    const special=node.specialAction as Context|undefined;
    if (special) {
      const target=lib.structure.find(t=>t.id===special.target);
      if (!target || (['createObject','destroyObject'].includes(String(special.kind)) &&
          target.recordFamily!=='definitions')) throw Error('Invalid specialized action target');
    }
    if (a?.kind==='operation') checkOperationPins(lib.structure,a,(node.pins ?? []) as Context[]);
    if (a?.kind==='operation' && a.receiverRoleId && !lib.structure.some(role=>
        role.id===a.receiverRoleId && role.typeId===a.receiverTypeId)) throw Error('Invalid receiver role');
    if (a?.kind==='operation' && !lib.structure.some(o=>o.kind==='operation' &&
        o.id===a.operationRefId && o.ownerId===a.receiverTypeId)) throw Error('Invalid operation owner');
  }
}

// Only rewrite formal ref tokens. Preserve unrelated records and shift usage spans.
export function exportProcessBindings(input: ActivityEditorInput, context: Context) {
  checkLibraryGraph(input,context);
  const library = readLibrary(context.library);
  const process = library.processes.find(p=>p.id===context.processId);
  if (!process) throw Error('Missing process');
  let expression = String(process.expression);
  for (const ref of [...process.references as RecordData[]].sort((a,b)=>Number(b.start)-Number(a.start))) {
    const node = input.nodes.find(n=>n.referenceId===ref.id);
    const start = Number(ref.start), end = Number(ref.end);
    if (!node?.ref || expression.slice(start,end)!==ref.token) throw Error('Stale reference');
    expression = expression.slice(0,start)+node.ref+expression.slice(end);
    ref.targetProcessId = node.targetProcessId;
    const delta = node.ref.length-(end-start);
    for (const u of library.usages) for (const site of u.sites as RecordData[]) {
      if (site.processId===process.id && Number(site.start)>=end) {
        site.start = Number(site.start)+delta;
        site.end = Number(site.end)+delta;
      }
    }
  }
  return saveProcessRecord(library,{...process,expression});
}
