import { DIAGRAM_FORMATS, type DiagramKind, type DiagramProcessAlgebra } from '../shared/diagramContract';
import { analyzeSource, convertSource } from './core/application/workflow';
import type { DiagramType } from './core/shared/types';
import { readBehavior, type Behavior } from './behavior';
import { readRevisedBehavior } from './revisedBehavior';
import { projectSmdRecords } from './smdRecords';
import { flowDocument } from './flowDocuments';
import { sequenceDocument } from './sequenceDocument';
import { record, validateConversionContext } from './source';
import { checkProcessDocument, diagramCheckOptions, expandRecordedReferences } from './processDocument';
import { formatProcessDiagnostic, type CheckOptions } from './processCompatibility';
import type { ActivityProjection } from '../activity/semanticIntegration';

const types = { 'state-machine': 'SMD', sequence: 'SD', activity: 'AD' } as const satisfies Partial<Record<DiagramKind, DiagramType>>;
export type ConvertibleDiagramKind = keyof typeof types;

export function isConvertible(kind: DiagramKind): kind is ConvertibleDiagramKind {
  return Object.hasOwn(types, kind);
}

export interface DiagramConversion {
  kind: ConvertibleDiagramKind;
  name: string;
  file: string;
  /** Transient handoff for the direct AD preview. Layout/project files remain separate. */
  activityProjection?: ActivityProjection;
}

// Reject a missing definition even if the target builder returned the rest of the diagram.
function requireSequenceReferenceDefinitions(document: ReturnType<typeof sequenceDocument>) {
  const catalog = ('interactionDefinitions' in document ? document.interactionDefinitions : undefined) ?? {};
  for (const diagram of [document, ...Object.values(catalog)]) {
    for (const reference of diagram.references ?? []) {
      const target = reference.targetDiagramId;
      if (typeof target === 'string' && !Object.hasOwn(catalog, target)) {
        throw new Error(`Named reference "${target}" cannot be rendered because the Sequence builder did not produce its definition.`);
      }
    }
  }
  return document;
}

type PreviewSyntax = Pick<CheckOptions, 'allowRecordedPrecedence'>;

function buildDiagram(project: DiagramProcessAlgebra, from: ConvertibleDiagramKind, to: ConvertibleDiagramKind, allowSame: boolean, syntax?: PreviewSyntax): DiagramConversion {
  const sourceType = types[from];
  const targetType = types[to];
  try {
    if (from === to && !allowSame) throw new Error('Choose a different target diagram type.');
    const checkOptions = allowSame ? { ...diagramCheckOptions(project), ...syntax } : undefined;
    if (checkOptions) {
      const checked = checkProcessDocument(project.source, targetType, checkOptions);
      // Recorded documents may use the earlier program grammar, whose operator
      // precedence predates the revised language. Its converter validates that
      // grammar and its target rules before building any output.
      if (!checked.compatible) throw new Error(checked.diagnostics.map(formatProcessDiagnostic).join(' '));
    }
    if (!(allowSame && from === 'state-machine' && to === 'state-machine') && record(project.context.smdRecords).mode === 'authoredPaths')
      throw new Error('Editor-authored SMD paths describe a transition relation, not an executable process. Cross-diagram translation requires behavioral PA.');
    validateConversionContext(project);
    // The native Pretty editors allow one bare expression. The shared converter expects named equations.
    const source = project.source.trim();
    let equations = source;
    if (!/^\p{L}[\p{L}\p{N}_]*\s*=|^_[\p{L}\p{N}_]*\s*=/u.test(source)) {
      let entry = 'Process';
      while (checkOptions?.definitions && Object.hasOwn(checkOptions.definitions, entry)) entry += '_';
      equations = `${entry} = ${source}`;
    }
    const expanded = checkOptions ? expandRecordedReferences(equations, checkOptions) : equations;
    if (allowSame && from === 'state-machine' && to === 'state-machine') {
      let parsed: { name: string; body: Behavior; definitions: Map<string, Behavior> };
      const analysis = analyzeSource(expanded);
      if (analysis.ast) {
        try {
          parsed = readBehavior(analysis.ast);
        } catch {
          parsed = readRevisedBehavior(expanded, 'SMD', checkOptions);
        }
      } else {
        parsed = readRevisedBehavior(expanded, 'SMD', checkOptions);
      }
      const { name, body, definitions } = parsed;
      const converted = { ...project, name: project.name || name };
      const document = projectSmdRecords(converted, body) ?? flowDocument(converted, body, definitions, 'state-machine', true);
      return { kind: to, name: converted.name, file: JSON.stringify({ ...document, format: DIAGRAM_FORMATS[to] }) };
    }
    const result = convertSource(expanded, sourceType, targetType);
    let parsed: { name: string; body: Behavior; definitions: Map<string, Behavior> };
    let outputSource: string;
    if (result.status !== 'success' || !result.targetAst || result.output === null) {
      if (allowSame) {
        parsed = readRevisedBehavior(expanded, targetType, checkOptions);
        outputSource = expanded;
      } else {
        const errors = result.diagnostics.filter((diagnostic) => diagnostic.severity !== 'information');
        const messages = errors
          .map(({ code, message, equationName }) => `${code}${equationName ? ` (${equationName})` : ''}: ${message}`);
        throw new Error(messages.join(' ') || 'The selected conversion is unsupported.');
      }
    } else {
      try {
        parsed = readBehavior(result.targetAst);
        outputSource = result.output;
      } catch (legacyError) {
        if (!allowSame) throw legacyError;
        parsed = readRevisedBehavior(expanded, targetType, checkOptions);
        outputSource = expanded;
      }
    }
    const { name, body, definitions } = parsed;
    const converted = { ...project, name: project.name || name, source: outputSource };
    const document = to === 'sequence'
      ? requireSequenceReferenceDefinitions(sequenceDocument(converted, body, definitions))
      : flowDocument(converted, body, definitions, to);
    return { kind: to, name: converted.name, file: JSON.stringify({ ...document, format: DIAGRAM_FORMATS[to] }) };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`${sourceType} → ${targetType}: ${message}`, { cause: error });
  }
}

export function convertDiagram(project: DiagramProcessAlgebra, from: ConvertibleDiagramKind, to: ConvertibleDiagramKind): DiagramConversion { return buildDiagram(project, from, to, false); }

export function generateProcessDiagram(project: DiagramProcessAlgebra, target: ConvertibleDiagramKind, syntax?: PreviewSyntax): DiagramConversion {
  return buildDiagram(project, target, target, true, syntax);
}

