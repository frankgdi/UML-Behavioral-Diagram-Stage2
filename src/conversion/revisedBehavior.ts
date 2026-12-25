import type { PseudostateKind } from '../types/graph';
import type { Behavior, FragmentOperator } from './behavior';
import { parseProgram } from './core/language/parser';
import type { CheckOptions } from './processCompatibility';
import { splitProcessEquations } from './processDocument';
import { parseProcess, type ProcessNode } from './processLanguage';

const pseudostateMap: Record<string, PseudostateKind> = {
  initial: 'initial',
  choice: 'choice',
  junction: 'junction',
  fork: 'fork',
  join: 'join',
  shallowH: 'shallowHistory',
  deepH: 'deepHistory',
  entryP: 'entryPoint',
  exitP: 'exitPoint',
  terminate: 'terminate',
};

const fragmentOps = new Set<FragmentOperator>([
  'neg', 'critical', 'opt', 'break', 'assert', 'ignore', 'consider', 'loop',
]);

function normalizeGuard(raw?: string): string | undefined {
  if (raw === undefined) return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed === '-') return undefined;
  return trimmed;
}

function unquote(text: string): string {
  try {
    const parsed = JSON.parse(text);
    return typeof parsed === 'string' ? parsed : text;
  } catch {
    return text;
  }
}

function collectRefs(node: ProcessNode, out: Set<string>): void {
  if (node.kind === 'ref' && node.reference) out.add(node.reference.text);
  for (const child of node.children) collectRefs(child, out);
  for (const attr of node.attributes ?? []) {
    for (const attrBody of attr.bodies) collectRefs(attrBody, out);
  }
}

function parseAugmentedMetadata(source: string, node: ProcessNode) {
  const slice = source.slice(node.span.start.offset, node.span.end.offset);
  const parsed = parseProgram(`__A = ${slice}`);
  const expr = parsed.ast?.equations[0]?.expression;
  if (expr?.kind === 'AugmentedInteraction') return expr.metadata;
  return undefined;
}

function compileNode(node: ProcessNode, bodySource: string): Behavior {
  switch (node.kind) {
    case 'interaction': {
      if (node.details?.length) {
        const metadata = parseAugmentedMetadata(bodySource, node);
        if (metadata) {
          return metadata.behavior.reference
            ? { kind: 'reference', target: metadata.behavior.reference, metadata }
            : { kind: 'action', name: node.operator.text, metadata };
        }
      }
      return { kind: 'action', name: node.operator.text };
    }
    case 'marker':
      return node.operator.text === '0' || node.operator.text === '◉'
        ? { kind: 'terminate' }
        : { kind: 'continue' };
    case 'ref':
      return { kind: 'reference', target: node.reference!.text };
    case 'group':
      return compileNode(node.children[0], bodySource);
    case 'strict': {
      const items: Behavior[] = [];
      for (let i = 0; i < node.children.length; i++) {
        const current = node.children[i];
        const next = node.children[i + 1];
        if (current.kind === 'fork' && next?.kind === 'join') {
          items.push({ kind: 'parallel', items: current.children.map((c) => compileNode(c, bodySource)) });
          i++;
        } else {
          items.push(compileNode(current, bodySource));
        }
      }
      return items.length === 1 ? items[0] : { kind: 'sequence', items };
    }
    case 'seq':
      return { kind: 'weakSequence', items: node.children.map((c) => compileNode(c, bodySource)) };
    case 'alt': {
      const items = node.children.map((c) => compileNode(c, bodySource));
      const guards = node.guards?.map((g) => normalizeGuard(g.text));
      return { kind: 'alternative', items, ...(guards ? { guards } : {}) };
    }
    case 'par':
    case 'fork':
      return { kind: 'parallel', items: node.children.map((c) => compileNode(c, bodySource)) };
    case 'join':
      return { kind: 'continue' };
    case 'neg':
    case 'critical':
    case 'opt':
    case 'break':
    case 'assert':
    case 'ignore':
    case 'consider':
    case 'loop': {
      const operator = node.kind as FragmentOperator;
      let guard: string | undefined;
      let loopBounds: { min?: string; max?: string } | undefined;
      let filter: string[] | undefined;

      if (operator === 'loop') {
        const boundItems: string[] = [];
        for (const detail of node.details ?? []) {
          const prevChar = bodySource.slice(0, detail.span.start.offset).trimEnd().slice(-1);
          if (prevChar === '(' || prevChar === ',') {
            boundItems.push(detail.text.trim());
          } else if (prevChar === '[') {
            guard = normalizeGuard(detail.text);
          }
        }
        if (boundItems.length === 1) {
          loopBounds = { max: boundItems[0] };
        } else if (boundItems.length >= 2) {
          loopBounds = { min: boundItems[0], max: boundItems[1] };
        }
      } else if (operator === 'opt' || operator === 'break' || operator === 'assert') {
        guard = normalizeGuard(node.details?.[0]?.text);
      } else if (operator === 'ignore' || operator === 'consider') {
        filter = (node.details ?? []).map((d) => d.text);
      }

      const body = compileNode(node.children[0], bodySource);
      return {
        kind: 'fragment',
        operator,
        ...(guard ? { guard } : {}),
        ...(loopBounds ? { loopBounds } : {}),
        ...(filter?.length ? { filter } : {}),
        body,
      };
    }
    case 'region': {
      let name: string | undefined;
      let defer: string[] | undefined;
      let invariant: string | undefined;
      let regionKind: 'composite' | 'structured' | 'expansion' | 'interruptible' | undefined;
      let expansionMode: 'iterative' | 'parallel' | 'stream' | undefined;
      const interruptHandlers: Array<{ trigger: string; body: Behavior }> = [];

      for (const attr of node.attributes ?? []) {
        if (attr.text.startsWith('"') && attr.text.endsWith('"')) {
          name = unquote(attr.text);
        } else if (attr.text === 'defer') {
          defer = attr.values.map((v) => v.text);
        } else if (attr.text === 'invariant') {
          invariant = attr.values[0]?.text;
        } else if (attr.text === 'expansion') {
          regionKind = 'expansion';
          if (attr.mode === 'iterative' || attr.mode === 'parallel' || attr.mode === 'stream') {
            expansionMode = attr.mode;
          }
        } else if (attr.text === 'interrupt' || attr.text === 'accept' || attr.text === 'catch') {
          if (attr.text === 'interrupt') regionKind = 'interruptible';
          for (let i = 0; i < attr.values.length; i++) {
            const trigger = attr.text === 'catch' ? unquote(attr.values[i].text) : attr.values[i].text;
            const handlerBody = attr.bodies[i] ? compileNode(attr.bodies[i], bodySource) : { kind: 'continue' as const };
            interruptHandlers.push({ trigger, body: handlerBody });
          }
        }
      }

      if (!name && regionKind === 'expansion' && expansionMode) {
        name = `«${expansionMode}»`;
      }

      return {
        kind: 'region',
        ...(name ? { name } : {}),
        ...(defer?.length ? { defer } : {}),
        ...(invariant ? { invariant } : {}),
        ...(regionKind ? { regionKind } : {}),
        ...(expansionMode ? { expansionMode } : {}),
        ...(interruptHandlers.length ? { interruptHandlers } : {}),
        body: compileNode(node.children[0], bodySource),
      };
    }
    case 'pseudo': {
      const key = node.details?.[0]?.text ?? '';
      const pseudostateKind = pseudostateMap[key];
      if (!pseudostateKind) throw new Error(`Unsupported pseudostate: ${key}`);
      return {
        kind: 'pseudostate',
        pseudostateKind,
        branches: node.children.map((c) => compileNode(c, bodySource)),
      };
    }
    case 'entry':
    case 'do':
    case 'exit':
      return {
        kind: 'stateContent',
        phase: node.kind,
        expression: compileNode(node.children[0], bodySource),
        owner: compileNode(node.children[1], bodySource),
      };
    case 'raise': {
      const label = node.details?.[0] ? unquote(node.details[0].text) : 'raise';
      return { kind: 'action', name: label };
    }
    default: {
      if (fragmentOps.has(node.kind as FragmentOperator)) {
        return compileNode({ ...node, kind: node.kind }, bodySource);
      }
      throw new Error(`Unsupported revised process syntax construct: ${node.kind}`);
    }
  }
}

/**
 * Compile revised process algebra syntax (from `processLanguage.ts`) directly
 * into the shared `Behavior` IR, resolving local equations and `options.definitions`.
 */
export function readRevisedBehavior(
  source: string,
  _target: 'SD' | 'SMD' | 'AD',
  options?: CheckOptions,
): { name: string; body: Behavior; definitions: Map<string, Behavior> } {
  const localEquations = splitProcessEquations(source);
  let defaultEntry = 'Process';
  while (options?.definitions && Object.hasOwn(options.definitions, defaultEntry)) defaultEntry += '_';
  const equations = localEquations.length
    ? localEquations
    : [{ name: defaultEntry, body: source.trim(), start: 0 }];

  const equationSources = new Map<string, string>();
  const localNames = new Set<string>();
  for (const eq of equations) {
    equationSources.set(eq.name, eq.body);
    localNames.add(eq.name);
  }
  if (options?.definitions) {
    for (const [defName, def] of Object.entries(options.definitions)) {
      if (!equationSources.has(defName)) {
        equationSources.set(defName, def.source);
      }
    }
  }

  // Parse reachable equations and detect reference cycles.
  const parsedAsts = new Map<string, { body: string; ast: ProcessNode }>();
  const refEdges = new Map<string, Set<string>>();

  function parseEquation(name: string): { body: string; ast: ProcessNode } {
    const existing = parsedAsts.get(name);
    if (existing) return existing;
    const body = equationSources.get(name);
    if (body === undefined) {
      throw new Error(`Undefined process reference "${name}".`);
    }
    const parsed = parseProcess(body, options?.allowRecordedPrecedence);
    if (!parsed.ast) {
      const msg = parsed.diagnostics.map((d) => d.message).join(' ');
      throw new Error(`Cannot parse equation "${name}": ${msg}`);
    }
    const entry = { body, ast: parsed.ast };
    parsedAsts.set(name, entry);
    const refs = new Set<string>();
    collectRefs(parsed.ast, refs);
    refEdges.set(name, refs);
    return entry;
  }

  const referencedByOther = new Set<string>();
  for (const eq of equations) {
    const { ast } = parseEquation(eq.name);
    const refs = new Set<string>();
    collectRefs(ast, refs);
    for (const ref of refs) {
      if (localNames.has(ref) && ref !== eq.name) referencedByOther.add(ref);
    }
  }

  const entryEquation = equations.find((eq) => !referencedByOther.has(eq.name)) ?? equations[0];

  // DFS cycle detection on equations reachable from entryEquation.
  const visiting: string[] = [];
  const visited = new Set<string>();
  const cycles: string[][] = [];
  const reachable = new Set<string>();

  function dfs(name: string): void {
    if (!equationSources.has(name)) return;
    if (visiting.includes(name)) {
      const start = visiting.indexOf(name);
      cycles.push([...visiting.slice(start), name]);
      return;
    }
    if (visited.has(name)) return;
    visiting.push(name);
    reachable.add(name);
    const { ast } = parseEquation(name);
    const refs = new Set<string>();
    collectRefs(ast, refs);
    for (const ref of refs) {
      if (equationSources.has(ref)) dfs(ref);
    }
    visiting.pop();
    visited.add(name);
  }

  dfs(entryEquation.name);
  if (cycles.length) {
    const formatted = cycles.map((cycle) => cycle.join(' → ')).join(', ');
    throw new Error(`Recursive references (${formatted}) cannot be expanded into a finite diagram.`);
  }

  const definitions = new Map<string, Behavior>();
  for (const name of reachable) {
    const { body, ast } = parseEquation(name);
    definitions.set(name, compileNode(ast, body));
  }

  return {
    name: entryEquation.name,
    body: definitions.get(entryEquation.name)!,
    definitions,
  };
}
