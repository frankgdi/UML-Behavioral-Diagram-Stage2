import type {
  AugmentedInteractionMetadata,
  Diagnostic,
  DiagramType,
  RegionAttributeData,
} from "../shared/types";

/**
 * Consumer-facing semantic model required by the converter.
 *
 * Member B owns semantic analysis and should provide an adapter from the
 * Common Semantic IR to this contract. `unknown` reference states deliberately
 * let the converter preserve syntax before that provider is available.
 */
export type ReferenceResolution = "resolved" | "unresolved" | "unknown";

export type ExtensionPayload =
  | { construct: "weak_sequence"; interactions: ProcessNode[] }
  | {
      construct: "region";
      attributes: Array<
        | { kind: "name"; value: string }
        | { kind: "defer"; events: string[] }
        | { kind: "invariant"; condition: string }
      >;
      expression: ProcessNode;
    }
  | { construct: "pseudostate"; pseudostateType: string; branches: ProcessNode[] }
  | {
      construct: "combined_fragment";
      operator: string;
      guard?: string;
      interactions?: string[];
      bounds?: string;
      traceClassification?: "negative" | "asserted";
      expression: ProcessNode;
    }
  | {
      construct: "interrupt_region";
      handlers: Array<{ trigger: string; expression: ProcessNode }>;
      body: ProcessNode;
    };

export type ProcessNode =
  | {
      kind: "interaction";
      name: string;
      metadata?: AugmentedInteractionMetadata;
    }
  | {
      kind: "continuation";
      marker?: "C" | "©";
      resolution: ReferenceResolution;
    }
  | { kind: "terminal"; marker: "0" | "◉" }
  | {
      kind: "reference";
      target: string;
      resolution: ReferenceResolution;
    }
  | { kind: "sequence"; elements: ProcessNode[] }
  | { kind: "continuation_chain"; elements: ProcessNode[] }
  | { kind: "alternative"; branches: ProcessNode[] }
  | { kind: "parallel"; branches: ProcessNode[] }
  | {
      kind: "region";
      attributes: RegionAttributeData[];
      expression: ProcessNode;
    }
  | { kind: "fork"; branches: ProcessNode[] }
  | { kind: "join" }
  | {
      /**
       * Extension point for constructs that need a target-specific rule.
       * Keep the source label so unsupported behavior can be reported rather
       * than dropped.
       */
      kind: "extension";
      construct: string;
      sourceForm: DiagramType;
      payload?: ExtensionPayload;
    };

export interface SemanticEquation {
  name: string;
  expression: ProcessNode;
}

export interface ConversionDocument {
  equations: SemanticEquation[];
  /** Completeness result supplied by Member B; omitted means unknown. */
  completeness?: "complete" | "incomplete" | "unknown";
  /** Diagnostics from Member B's semantic analysis, passed through as-is. */
  diagnostics?: Diagnostic[];
}
