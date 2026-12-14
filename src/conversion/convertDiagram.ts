import { DIAGRAM_FORMATS, type DiagramKind, type DiagramProcessAlgebra } from '../shared/diagramContract';
import { convertSource } from './core/application/workflow';
import type { DiagramType } from './core/shared/types';
import { readBehavior } from './behavior';
import { flowDocument } from './flowDocuments';
import { sequenceDocument } from './sequenceDocument';

export type ConvertibleDiagramKind = Exclude<DiagramKind, 'block-definition' | 'interaction-overview'>;
const types: Record<ConvertibleDiagramKind, DiagramType> = { 'state-machine': 'SMD', sequence: 'SD', activity: 'AD' };

export function isConvertible(kind: DiagramKind): kind is ConvertibleDiagramKind {
  return Object.hasOwn(types, kind);
}

export interface DiagramConversion {
  kind: ConvertibleDiagramKind;
  name: string;
  file: string;
}

export function convertDiagram(project: DiagramProcessAlgebra, from: ConvertibleDiagramKind, to: ConvertibleDiagramKind): DiagramConversion {
  if (from === to) throw new Error('Choose a different target diagram type.');
  if (Array.isArray(project.context.objectFlows) && project.context.objectFlows.length) {
    throw new Error('Object flows are outside the supported cross-diagram conversion scope.');
  }
  // The native Pretty editors allow one bare expression. The shared converter expects named equations.
  const source = project.source.trim();
  const equations = /^\p{L}[\p{L}\p{N}_]*\s*=|^_[\p{L}\p{N}_]*\s*=/u.test(source)
    ? source : `Process = ${source}`;
  const result = convertSource(equations, types[from], types[to]);
  if (result.status !== 'success' || !result.reparsed || !result.output) {
    const messages = result.diagnostics.filter((diagnostic) => diagnostic.severity !== 'information')
      .map(({ code, message }) => `${code}: ${message}`);
    throw new Error(messages.join(' ') || 'The selected conversion is unsupported.');
  }
  const { name, body, definitions } = readBehavior(result.output);
  const converted = { ...project, name: project.name || name, source: result.output };
  const document = to === 'sequence'
    ? sequenceDocument(converted, body, definitions)
    : flowDocument(converted, body, definitions, to);
  return { kind: to, name: converted.name, file: JSON.stringify({ ...document, format: DIAGRAM_FORMATS[to] }) };
}

