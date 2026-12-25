import { parseProcess, type ProcessNode, type ProcessDiagnostic, type LocatedText } from './processLanguage';

export type ProcessTarget = 'SD' | 'SMD' | 'AD' | 'IOD';
export type DefinitionKind = 'interaction' | 'SD' | 'SMD' | 'AD' | 'IOD';
export interface ProcessDefinition { kind: DefinitionKind; source: string; origin?: string }
export interface CheckOptions {
  /** Preserve the earlier equation precedence when checking a recorded diagram source. */
  allowRecordedPrecedence?: boolean;
  definitions?: Readonly<Record<string, ProcessDefinition>>;
  interactions?: Readonly<Record<string, unknown>>;
  /** Inline SD boundaries supplied by the IOD model, in source offsets. */
  inlineInteractions?: ReadonlyArray<{ start: number; end: number }>;
  sourceMap?: ReadonlyArray<{ start: number; end: number; elementId: string }>;
}
export interface CompatibilityDiagnostic extends ProcessDiagnostic {
  source: string;
  origin?: string;
  /** A warning does not affect `compatible`. An omitted severity is an error. */
  severity?: 'warning';
  /** The named equation that produced the diagnostic, when it is not the entry equation. */
  equation?: string;
}
export interface ProcessCheck {
  source: string;
  target: ProcessTarget;
  validSyntax: boolean;
  compatible: boolean;
  diagnostics: CompatibilityDiagnostic[];
  ast: ProcessNode | null;
}

// Direct support is deliberately contextual for IOD. Conversion availability is
// explicit so a recognized construct never implies a renderer exists.
export const compatibilityRules: Record<string, readonly ProcessTarget[]> = {
  interaction: ['SD','SMD','AD','IOD'], marker: ['SD','SMD','AD','IOD'],
  ref: ['SD','SMD','AD','IOD'], group: ['SD','SMD','AD','IOD'],
  strict: ['SD','SMD','AD','IOD'], seq: ['SD'], alt: ['SD','SMD','AD','IOD'],
  par: ['SD','SMD','AD','IOD'], fork: ['SMD','AD','IOD'], join: ['SMD','AD','IOD'],
  entry: ['SMD'], exit: ['SMD'], do: ['SMD'], pseudo: ['SMD'],
  raise: ['AD'], neg: ['SD'], critical: ['SD'], opt: ['SD'], break: ['SD'],
  assert: ['SD'], ignore: ['SD'], consider: ['SD'], loop: ['SD','AD'],
  activityFinal: ['AD'], interrupt: ['AD'], accept: ['AD'], catch: ['AD'],
  swimlanes: ['AD'], inlane: ['AD'], notinlane: ['AD'], expansion: ['AD'],
  defer: ['SMD'], invariant: ['SMD'], name: ['SMD','AD','SD','IOD'],
};
export const conversionAvailability: Partial<Record<string, Partial<Record<ProcessTarget, ProcessTarget>>>> = {
  entry: { SD: 'SMD', AD: 'SMD', IOD: 'SMD' },
  exit: { SD: 'SMD', AD: 'SMD', IOD: 'SMD' },
  do: { SD: 'SMD', AD: 'SMD', IOD: 'SMD' },
  pseudo: { SD: 'SMD', AD: 'SMD', IOD: 'SMD' },
  seq: { SMD: 'SD', AD: 'SD', IOD: 'SD' },
  neg: { SMD: 'SD', AD: 'SD', IOD: 'SD' },
  critical: { SMD: 'SD', AD: 'SD', IOD: 'SD' },
  opt: { SMD: 'SD', AD: 'SD', IOD: 'SD' },
  break: { SMD: 'SD', AD: 'SD', IOD: 'SD' },
  assert: { SMD: 'SD', AD: 'SD', IOD: 'SD' },
  ignore: { SMD: 'SD', AD: 'SD', IOD: 'SD' },
  consider: { SMD: 'SD', AD: 'SD', IOD: 'SD' },
  raise: { SD: 'AD', SMD: 'AD', IOD: 'AD' },
};
const labels: Record<ProcessTarget, string> = {
  SD: 'Sequence Diagram', SMD: 'State Machine Diagram',
  AD: 'Activity Diagram', IOD: 'Interaction Overview Diagram',
};
export function checkProcess(source: string, target: ProcessTarget, options: CheckOptions = {}): ProcessCheck {
  const parsed = parseProcess(source, options.allowRecordedPrecedence);
  const diagnostics: CompatibilityDiagnostic[] = parsed.diagnostics.map(d => {
    const origin = options.sourceMap?.find(m => d.span.start.offset >= m.start && d.span.start.offset < m.end)?.elementId;
    return { ...d, source, ...(origin ? { origin } : {}) };
  });
  const validSyntax = !!parsed.ast;
  const report = (code: string, message: string, at: LocatedText, text: string, path: string[], origin?: string) => {
    const mapped = !path.length ? options.sourceMap?.find(m => at.span.start.offset >= m.start && at.span.start.offset < m.end)?.elementId : origin;
    diagnostics.push({ code, message, span: at.span, text: text.slice(at.span.start.offset, at.span.end.offset),
      source: text, ...(path.length ? { path: [...path] } : {}), ...(mapped ? { origin: mapped } : {}) });
  };
  const visit = (node: ProcessNode, role: ProcessTarget, text: string, path: string[], origin?: string) => {
    if (role === 'IOD' && options.inlineInteractions?.some(b => b.start === node.span.start.offset && b.end === node.span.end.offset)) role = 'SD';
    const kind = node.kind;
    const allowed = compatibilityRules[kind];
    if (allowed && !allowed.includes(role)) {
      const alternative = conversionAvailability[kind]?.[role];
      report('PROCESS_UNSUPPORTED', `${kind} is ${kind === 'entry' ? 'a state entry behavior' : 'a ' + kind + ' construct'}. Conversion to a ${labels[role]} is not implemented.${alternative ? ' Try displaying this expression as a ' + labels[alternative] + '.' : ''}`,
        node.operator, text, path, origin);
    }
    if (kind === 'ref' && node.reference) {
      const ref = node.reference;
      const def = options.definitions && Object.hasOwn(options.definitions, ref.text) ? options.definitions[ref.text] : undefined;
      if (!def) {
        report('PROCESS_UNDEFINED_REFERENCE', `No process named ${ref.text} was found. Check the spelling or supply its definition.`, ref, text, path, origin);
        return;
      }
      if (role === 'IOD' && def.kind !== 'interaction' && def.kind !== 'SD') {
        report('PROCESS_REFERENCE_TYPE', `IOD reference ${ref.text} must resolve to an interaction or Sequence Diagram, found ${def.kind}.`, ref, text, path, origin);
        return;
      }
      const key = role + ':' + ref.text;
      if (path.includes(key)) {
        report('PROCESS_RECURSIVE_REFERENCE', `Recursive reference to ${ref.text} cannot be displayed by the current checker.`, ref, text, path, origin);
        return;
      }
      const nested = parseProcess(def.source, options.allowRecordedPrecedence);
      const nextPath = [...path, key];
      if (!nested.ast) {
        for (const d of nested.diagnostics) diagnostics.push({ ...d, source: def.source, path: nextPath, origin: def.origin });
      } else visit(nested.ast, role === 'IOD' && (def.kind === 'SD' || def.kind === 'interaction') ? 'SD' : role,
        def.source, nextPath, def.origin);
      return;
    }
    if (kind === 'interaction' && options.interactions && !Object.hasOwn(options.interactions, node.operator.text)) {
      report('PROCESS_UNDEFINED_INTERACTION', `No interaction named ${node.operator.text} was found.`, node.operator, text, path, origin);
    }
    for (const attr of node.attributes ?? []) {
      const name = ['defer','invariant'].includes(attr.text) ? attr.text :
        compatibilityRules[attr.text] ? attr.text : 'name';
      if (!compatibilityRules[name].includes(role)) {
        report('PROCESS_UNSUPPORTED_ATTRIBUTE', `${attr.text} cannot be displayed as a ${labels[role]}.`, attr, text, path, origin);
      }
      for (const child of attr.bodies) visit(child, role, text, path, origin);
    }
    // An unreferenced interaction in an IOD is an inline interaction. Outer
    // control flow stays in IOD until an inline SD or reference boundary.
    const childRole = role === 'IOD' && ['neg','critical','opt','break','assert','ignore','consider','loop'].includes(kind) ? 'SD' : role;
    for (const child of node.children) visit(child, childRole, text, path, origin);
  };
  if (parsed.ast) visit(parsed.ast, target, source, []);
  return { source, target, validSyntax, compatible: validSyntax && !diagnostics.length, diagnostics, ast: parsed.ast };
}

export function formatProcessDiagnostic(d: CompatibilityDiagnostic): string {
  return `${d.severity === 'warning' ? 'Warning. ' : ''}Line ${d.span.start.line}, column ${d.span.start.column}${d.text ? ' — ' + d.text : ' (insertion point)'}. ${d.message}${d.path?.length ? ' Reference path: ' + d.path.join(' → ') + '.' : ''}`;
}



