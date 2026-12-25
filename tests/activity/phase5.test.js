import { it, expect } from 'vitest';
import station from '../../examples/group-c-libraries/LibraryExample.json';
import { projectInput, proposeReferences } from '../../src/activity/sharedSync';
import { generateActivityProjection } from '../../src/activity/semanticIntegration';
import { loadActivityLib } from './loadActivityLib';
const uml=loadActivityLib('uml-bridge.js');
const generate=(lib,id)=>generateActivityProjection(projectInput(lib,id),'smart',uml);
it('isolates editor changes, publishes only process references and rejects stale writes',()=>{
  const lib=structuredClone(station);
  lib.processes.push({id:'P3',name:'Ship',expression:'iShip . C',references:[]});
  const {input}=generate(lib,'P1');
  const {context}=projectInput(lib,'P1');
  expect(()=>proposeReferences(input,context,lib)).toThrow(/No process/);
  Object.assign(input.nodes.find(n=>n.ref),{ref:'Ship',targetProcessId:'P3'});
  const result=proposeReferences(input,context,lib);
  expect(result.processes[0].expression).toBe('ref Ship');
  expect(result.interactions).toEqual(lib.interactions);
  expect(lib.processes[0].expression).toBe('ref Acquire');
  expect(()=>proposeReferences(input,context,result)).toThrow(/changed/);
});
it('detects missing processes and keeps occurrence values private',()=>{
  expect(()=>projectInput(station,'unknown')).toThrow();
  const {input}=generate(station,'P2');
  input.nodes.find(n=>n.usageId==='S1').invocation.arguments=['new'];
  expect(input.nodes.find(n=>n.usageId==='S3').invocation.arguments).toBeUndefined();
});

import { saveProcessRecord } from '../../src/shared/libraries/process';
import { saveActivity,restoreActivity,freshActivity } from '../../src/activity/semanticPersistence';
// Synthetic second scope using the documented Group C scope field.
function scoped(){
  const lib=structuredClone(station);
  lib.processes.unshift({id:'P4',scope:'Other',name:'Acquire',expression:'iOther . C',references:[]});
  return lib;
}
it('resolves duplicate names in separate scopes and follows a rename by ID',()=>{
  const lib=scoped();
  const next=saveProcessRecord(lib,{...lib.processes[2],name:'Sample'});
  expect(next.processes[0].name).toBe('Acquire');
  const {input,projection}=generate(next,'P1');
  const m=loadActivityLib('model.js');
  const json=JSON.parse(JSON.stringify(saveActivity(m.serialize(m.prepare(input).doc),projection)));
  const restored=freshActivity(restoreActivity(json,uml),'structured',uml);
  expect(restored.nodes.find(n=>n.ref)).toMatchObject({ref:'Sample',targetProcessId:'P2',referenceId:'PR1'});
});
it('rejects ambiguous or deleted targets and cross-scope collisions',()=>{
  const lib=scoped();
  lib.processes[1].references[0].targetProcessId='P4';
  expect(()=>generate(lib,'P1')).toThrow();
  delete lib.processes[0].scope;
  expect(()=>generate(lib,'P1')).toThrow();
  lib.processes.shift();
  expect(()=>generate(lib,'P1')).toThrow();
});
it('keeps separate reference identities for two calls',()=>{
  const lib=saveProcessRecord(scoped(),{...station.processes[0],expression:'ref Acquire >> ref Acquire'});
  const calls=generate(lib,'P1').input.nodes.filter(n=>n.ref);
  expect(calls.map(n=>n.targetProcessId)).toEqual(['P2','P2']);
  expect(new Set(calls.map(n=>n.referenceId)).size).toBe(2);
});

import { dataGraph } from '../../src/activity/semanticData';
function mapped(){
  const p=structuredClone(require('./phase3Cases.cjs').calls);
  const {input}=generateActivityProjection(p,'smart',uml);
  const n=input.nodes.find(n=>n.invocation?.kind==='operation');
  n.invocation.argumentPins=[n.pins.find(p=>p.dir==='in').id];
  n.invocation.resultPin=n.pins.find(p=>p.dir==='out').id;
  return {input,n};
}
it('retains value-to-pin bindings after display rename',()=>{
  const {input,n}=mapped();
  n.pins[0].name='renamed';
  expect(dataGraph(input).nodes.find(x=>x.id===n.id).invocation).toEqual(n.invocation);
});
it.each(['input','output','removed'])('rejects invalid %s bindings',kind=>{
  const {input,n}=mapped();
  if(kind==='input') n.invocation.argumentPins=[n.invocation.resultPin];
  if(kind==='output') n.invocation.resultPin=n.invocation.argumentPins[0];
  if(kind==='removed') n.pins=[];
  expect(()=>dataGraph(input)).toThrow(/typed/);
});
it('rejects a missing specialized target in a synthetic interaction',()=>{
  const lib=structuredClone(station);
  lib.interactions=[{id:'I1',receiverTypeId:'OP1',ad:{kind:'createObject',outputs:['sensor : Sensor']}}];
  expect(()=>generate(lib,'P2')).toThrow(/specialized/);
});

it('blocks recursive proposals before committing to the project',()=>{
  const {input}=generate(station,'P1');
  Object.assign(input.nodes.find(n=>n.ref),{ref:'Main',targetProcessId:'P1'});
  expect(()=>proposeReferences(input,projectInput(station,'P1').context,station)).toThrow(/Recursive/);
  expect(station.processes[0].expression).toBe('ref Acquire');
});

import { checkLibraryGraph } from '../../src/activity/libraryBindings';
it('checks explicit operation pins against ordered BDD parameters without binding by operation name',()=>{
  const library=structuredClone(station);
  const {input}=generate(library,'P2');
  const n=input.nodes.find(n=>n.usageId==='S1');
  n.pins=[{id:'in',dir:'in',type:'Sensor'},{id:'out',dir:'out',type:'Boolean'}];
  Object.assign(n.invocation,{argumentPins:['in'],arguments:['device'],resultPin:'out'});
  const check=()=>checkLibraryGraph(input,{library,processId:'P2'});
  expect(check).not.toThrow();
  const parameter=(id,order,direction,typeId)=>({id,order,direction,typeId,ownerId:'OP1',recordFamily:'features',kind:'parameter'});
  library.structure.push(parameter('ret',1,'return','BOOL'),parameter('device',0,'in','B2'));
  expect(check).not.toThrow();
  n.pins[1].type='Sensor';
  expect(check).toThrow(/return pin/);
  n.pins[1].type='BOOL';
  n.pins[0].type='Boolean';
  expect(check).toThrow(/argument pin/);
});
