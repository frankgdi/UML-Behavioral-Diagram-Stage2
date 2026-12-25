import { checkProcess, type CheckOptions, type CompatibilityDiagnostic, type ProcessCheck, type ProcessTarget, type ProcessDefinition } from './processCompatibility';
import type { SourcePosition, SourceSpan } from './core/shared/types';
import { parseProcess, type ProcessNode } from './processLanguage';
import type { DiagramProcessAlgebra } from '../shared/diagramContract';
import { lex } from './core/language/lexer';

function position(source: string, offset: number): SourcePosition {
  const lines = source.slice(0, offset).split(/\r\n|\r|\n/);
  return { offset, line: lines.length, column: lines[lines.length - 1].length + 1 };
}
function shiftSpan(source: string, original: SourceSpan, offset: number): SourceSpan {
  return { start: position(source, original.start.offset + offset), end: position(source, original.end.offset + offset) };
}
function shiftNode(source: string, node: ProcessNode, offset: number): ProcessNode {
  const located = <T extends { span: SourceSpan }>(item: T): T => ({ ...item, span: shiftSpan(source, item.span, offset) });
  return {
    ...located(node), operator: located(node.operator),
    children: node.children.map(n => shiftNode(source, n, offset)),
    ...(node.operators ? { operators: node.operators.map(located) } : {}),
    ...(node.guards ? { guards: node.guards.map(located) } : {}),
    ...(node.details ? { details: node.details.map(located) } : {}),
    ...(node.reference ? { reference: located(node.reference) } : {}),
    ...(node.attributes ? { attributes: node.attributes.map(a => ({
      ...located(a), values: a.values.map(located), bodies: a.bodies.map(n => shiftNode(source, n, offset)),
    })) } : {}),
  };
}
function findEquationHeaders(source: string): Array<{ name: string; index: number; end: number }> {
  const headers: Array<{ name: string; index: number; end: number }> = [];
  let depth = 0;
  let inString = false;
  let escaped = false;
  let lineStart = true;
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      if (ch === '\n' || ch === '\r') lineStart = true;
      continue;
    }
    if (lineStart && depth === 0) {
      const m = /^[ \t]*([A-Za-z_][A-Za-z_0-9]*)[ \t]*=(?!=)[ \t]*/.exec(source.slice(i));
      if (m) {
        headers.push({ name: m[1], index: i, end: i + m[0].length });
        i += m[0].length - 1;
        lineStart = false;
        continue;
      }
    }
    if (ch === '"') { inString = true; lineStart = false; }
    else if (ch === '(' || ch === '[' || ch === '{') { depth++; lineStart = false; }
    else if (ch === ')' || ch === ']' || ch === '}') { if (depth > 0) depth--; lineStart = false; }
    else if (ch === '\n' || ch === '\r') lineStart = true;
    else lineStart = false;
  }
  return headers;
}
function collectAstReferences(node: ProcessNode, names: Set<string>): void {
  if (node.kind === 'ref' && node.reference) names.add(node.reference.text);
  for (const child of node.children) collectAstReferences(child, names);
  for (const attr of node.attributes ?? []) {
    for (const attrBody of attr.bodies) collectAstReferences(attrBody, names);
  }
}

/** Names referenced through `ref X` or `behavior[ref X]` in an equation body. */
function referencedNames(body: string, allowRecordedPrecedence?: boolean): Set<string> {
  const names = new Set<string>();
  const parsed = parseProcess(body, allowRecordedPrecedence);
  if (parsed.ast) {
    collectAstReferences(parsed.ast, names);
    return names;
  }
  const tokens = lex(body, 'activity').tokens;
  tokens.forEach((token, i) => {
    const next = tokens[i + 1];
    if (token.type === 'ref' && next?.type === 'identifier') names.add(next.lexeme);
  });
  return names;
}
/** Accept both a bare expression and the application's named equation documents.
 * The entry point follows the semantic analyzer: the first equation that no
 * other equation references, or the first equation when every one is referenced.
 * Equations not reachable from the entry equation are checked too. Their problems
 * are warnings, so an unused support definition never makes the document incompatible.
 */
/** Split a process algebra document into named equations, respecting quotes and nested delimiters. */
export function splitProcessEquations(source: string): Array<{ name: string; body: string; start: number }> {
  const headers = findEquationHeaders(source);
  return headers.map((header, i) => {
    const start = header.end;
    const end = headers[i + 1]?.index ?? source.length;
    return { name: header.name, body: source.slice(start, end).trimEnd(), start };
  });
}

export function checkProcessDocument(source: string, target: ProcessTarget, options: CheckOptions = {}): ProcessCheck {
  const headers = findEquationHeaders(source);
  if (!headers.length) return checkProcess(source, target, options);
  const definitions: Record<string, ProcessDefinition> = Object.assign(Object.create(null), options.definitions);
  const equations = headers.map((header, i) => {
    const start = header.end;
    const end = headers[i + 1]?.index ?? source.length;
    const body = source.slice(start, end).trimEnd();
    const existing = options.definitions && Object.hasOwn(options.definitions, header.name) ? options.definitions[header.name] : undefined;
    definitions[header.name] = existing
      ? { ...existing, source: body }
      : { kind: target === 'IOD' ? 'SD' : target, source: body };
    return { name: header.name, body, start };
  });
  const defined = new Set(equations.map(e => e.name));
  const refsByEquation = new Map<string, Set<string>>();
  const referencedByOther = new Set<string>();
  for (const equation of equations) {
    const refs = new Set<string>();
    for (const name of referencedNames(equation.body, options.allowRecordedPrecedence)) {
      if (defined.has(name)) {
        refs.add(name);
        if (name !== equation.name) referencedByOther.add(name);
      }
    }
    refsByEquation.set(equation.name, refs);
  }
  const entry = equations.find(e => !referencedByOther.has(e.name)) ?? equations[0];
  const reachable = new Set<string>([entry.name]);
  const queue = [entry.name];
  while (queue.length) {
    const current = queue.shift()!;
    for (const next of refsByEquation.get(current) ?? []) {
      if (!reachable.has(next)) {
        reachable.add(next);
        queue.push(next);
      }
    }
  }
  const checkEquation = ({ body, start }: { body: string; start: number }, equationTarget: ProcessTarget = target) => {
    const maps = options.sourceMap?.map(m => ({ ...m, start: m.start - start, end: m.end - start }));
    const inlineInteractions = options.inlineInteractions?.map(b => ({ start: b.start - start, end: b.end - start }));
    const result = checkProcess(body, equationTarget, { ...options, definitions, sourceMap: maps, inlineInteractions });
    const diagnostics: CompatibilityDiagnostic[] = result.diagnostics.map(d => d.path?.length ? d : {
      ...d, source, span: shiftSpan(source, d.span, start),
    });
    return { result, diagnostics };
  };
  const { result, diagnostics } = checkEquation(entry);
  // Equations unreachable from entry are reported as warnings: they cannot be
  // displayed from the entry equation, but a valid support definition must not
  // fail the document. Diagnostics descending into equations defined in this
  // document are skipped so shared or chained equations are reported once at
  // their own location rather than duplicated through callers.
  const warnings = equations
    .filter(e => !reachable.has(e.name))
    .flatMap(e => {
      const def = definitions[e.name];
      const equationTarget: ProcessTarget =
        target === 'IOD' && (def.kind === 'SD' || def.kind === 'interaction') ? 'SD' : target;
      return checkEquation(e, equationTarget).diagnostics
        .filter(d => !d.path?.some(step => defined.has(step.slice(step.indexOf(':') + 1))))
        .map(d => ({
          ...d,
          severity: 'warning' as const,
          equation: e.name,
          message: `${d.message} Equation ${e.name} is not referenced from the entry equation ${entry.name}, so this is reported as a warning.`,
        }));
    });
  return { ...result, source, ast: result.ast ? shiftNode(source, result.ast, entry.start) : null,
    diagnostics: [...diagnostics, ...warnings] };
}

/** Adapt the optional catalog and source mapping supplied by a diagram model. */
export function diagramCheckOptions(project: DiagramProcessAlgebra): CheckOptions {
  const context = project.context;
  const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
  const definitions: Record<string, ProcessDefinition> = Object.create(null);
  if (object(context.definitions)) {
    for (const [name, value] of Object.entries(context.definitions)) {
      if (object(value) && typeof value.source === 'string' &&
          ['interaction','SD','SMD','AD','IOD'].includes(String(value.kind))) {
        definitions[name] = { kind: value.kind as ProcessDefinition['kind'], source: value.source,
          ...(typeof value.origin === 'string' ? { origin: value.origin } : {}) };
      }
    }
  }
  const sourceMap = Array.isArray(context.sourceMap) ? context.sourceMap.filter(
    (v): v is { start: number; end: number; elementId: string } =>
      object(v) && Number.isInteger(v.start) && Number.isInteger(v.end) &&
      Number(v.start) >= 0 && Number(v.end) >= Number(v.start) && typeof v.elementId === 'string',
  ) : undefined;
  // Authored path-set symbols are local usage declarations, not shared interaction
  // definitions. Accept only declared usage names in the syntax compatibility check.
  const smd = object(context.smdRecords) ? context.smdRecords : undefined;
  const interactions = smd?.mode === 'authoredPaths' && object(smd.usages)
    ? { ...(object(context.interactions) ? context.interactions : {}), ...smd.usages }
    : object(context.interactions) ? context.interactions : undefined;
  return { definitions, sourceMap, ...(interactions ? { interactions } : {}) };
}



/** Give the legacy AST normalizer the real reachable process definitions already
 * validated by the revised checker. Keep the original root equation first and
 * don't pull unrelated library definitions (which may be incomplete). */
export function expandRecordedReferences(source: string, options: CheckOptions): string {
  const headers = findEquationHeaders(source);
  const declared = new Set(headers.map(header => header.name));
  const pending = new Set<string>();
  for (let i = 0; i < headers.length; i++) {
    const body = source.slice(headers[i].end, headers[i + 1]?.index ?? source.length);
    for (const name of referencedNames(body, options.allowRecordedPrecedence)) pending.add(name);
  }
  const additions: string[] = [];
  for (const name of pending) {
    if (declared.has(name)) continue;
    const definition = options.definitions && Object.hasOwn(options.definitions, name) ? options.definitions[name] : undefined;
    if (!definition) continue;
    // The shared definition contract stores an expression, not an equation header.
    if (!/^[A-Za-z_][A-Za-z_0-9]*$/.test(name) || findEquationHeaders(definition.source).length) continue;
    additions.push(`${name} = ${definition.source}`);
    declared.add(name);
    for (const nested of referencedNames(definition.source, options.allowRecordedPrecedence)) pending.add(nested);
  }
  return [source, ...additions].join('\n');
}
