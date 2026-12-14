/**
 * Shared Stage 2 Behavioral Diagram integration contract.
 * Provides unified diagram-kind routing, Process Algebra metadata fields,
 * and automatic JSON schema detection for the global Smart Open workflow.
 */

export type DiagramKind = 'state-machine' | 'sequence' | 'activity' | 'block-definition' | 'interaction-overview';

export const DIAGRAM_FORMATS = {
  'state-machine': 'state-machine-diagram',
  sequence: 'sequence-diagram',
  activity: 'activity-diagram-layout',
  'interaction-overview': 'interaction-overview-diagram',
  'block-definition': 'block-definition-diagram',
} as const;

export interface ProcessAlgebraMeta {
  name?: string;
  savedAt?: string;
  source?: string;
  context?: Record<string, unknown>;
  sourceStale?: boolean;
}

export interface DiagramProcessAlgebra {
  name: string;
  source: string;
  context: Record<string, unknown>;
}

export interface DiagramWorkspaceHandle {
  importJsonText: (text: string, filename: string) => Promise<void> | void;
  fitToView: () => void;
  getProcessAlgebra?: () => DiagramProcessAlgebra | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Automatically identifies which behavioral diagram workspace owns a parsed JSON payload.
 * Priority:
 *  1. Explicit `format` header (`state-machine-diagram`, `sequence-diagram`, `activity-diagram-layout`)
 *  2. Schema feature detection across all Stage 1 / external / Pretty formats.
 */
export function detectDiagramKind(parsed: unknown): DiagramKind | null {
  if (!isRecord(parsed)) return null;

  if (parsed.kind === "dsd-child-view-v1" && isRecord(parsed.spec)) return "sequence";

  // 1. Explicit unified format header
  if (typeof parsed.format === 'string') {
    const fmt = parsed.format.toLowerCase();
    if (fmt === DIAGRAM_FORMATS['interaction-overview']) return 'interaction-overview';
    if (fmt === DIAGRAM_FORMATS['block-definition']) return 'block-definition';
    if (fmt === DIAGRAM_FORMATS['state-machine'] || fmt.includes('state-machine')) {
      return 'state-machine';
    }
    if (fmt === DIAGRAM_FORMATS.sequence || fmt.includes('sequence')) {
      return 'sequence';
    }
    if (fmt === DIAGRAM_FORMATS.activity || fmt.includes('activity')) {
      return 'activity';
    }
  }

  // 2. Group N Pretty State Machine (*.smd.json) or M&N saved/external state machine
  if (parsed.schemaVersion === '0.1.0-draft') {
    return 'state-machine';
  }
  if (parsed.schemaVersion === '1.0' || parsed.schemaVersion === '1.1') {
    if (Array.isArray(parsed.nodes) && Array.isArray(parsed.edges)) {
      return 'state-machine';
    }
  }

  // 3. Sequence Diagram: Pretty Sequence (algebra + model.participants) or RawDiagram / LayoutModel
  if (
    typeof parsed.algebra === 'string' &&
    isRecord(parsed.model) &&
    Array.isArray(parsed.model.participants)
  ) {
    return 'sequence';
  }
  if (Array.isArray(parsed.lifelines) && Array.isArray(parsed.messages)) {
    return 'sequence';
  }

  // 4. Activity Diagram: Q&T saved/external JSON, alternative lane/activity keys, or PrettyAD Diagram Model
  const hasActivityLanes =
    Array.isArray(parsed.lanes) ||
    Array.isArray(parsed.swimlanes) ||
    Array.isArray(parsed.partitions);
  const activityNodes = Array.isArray(parsed.nodes)
    ? parsed.nodes
    : Array.isArray(parsed.activities)
      ? parsed.activities
      : null;
  const activityEdges = Array.isArray(parsed.edges)
    ? parsed.edges
    : Array.isArray(parsed.flows)
      ? parsed.flows
      : Array.isArray(parsed.transitions)
        ? parsed.transitions
        : null;

  if (hasActivityLanes && activityNodes) {
    return 'activity';
  }
  if (activityNodes && activityNodes.length > 0 && activityNodes.some((n) => isRecord(n) && (typeof n.lane === 'string' || typeof n.swimlane === 'string' || typeof n.partition === 'string'))) {
    return 'activity';
  }
  // PrettyAD Diagram Model: nodes carry `kind` (e.g., action/decision/initial/activityFinal) and edges carry `source`/`target`
  if (
    activityNodes &&
    activityEdges &&
    activityNodes.some((n) => isRecord(n) && typeof n.kind === 'string' && n.umlKind === undefined)
  ) {
    return 'activity';
  }
  // Activity logical graph using `from`/`to` edge keys instead of `source`/`target`
  if (
    activityNodes &&
    activityEdges &&
    activityEdges.length > 0 &&
    activityEdges.some((e) => isRecord(e) && typeof e.from === 'string' && typeof e.to === 'string')
  ) {
    return 'activity';
  }

  // 5. Fallback: State Machine external graph (nodes + edges with source/target, optional regions)
  if (Array.isArray(parsed.nodes) && Array.isArray(parsed.edges)) {
    return 'state-machine';
  }

  return null;
}

