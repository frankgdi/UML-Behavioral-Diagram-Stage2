import type {
  AugmentedInteractionMetadata,
  Diagnostic,
  DiagramType,
  SourceSpan,
  RegionAttributeData,
  ValidationStatus,
} from "../shared/types";

export type SemanticResolution = "resolved" | "unresolved";

export type CompletenessStatus = "complete" | "incomplete";

export type SemanticValidationStatus = Extract<
  ValidationStatus,
  "valid_complete" | "valid_incomplete"
>;

export type SemanticExtensionPayload =
  | { construct: "weak_sequence"; interactions: SemanticExpr[] }
  | {
      construct: "region";
      attributes: Array<
        | { kind: "name"; value: string }
        | { kind: "defer"; events: string[] }
        | { kind: "invariant"; condition: string }
      >;
      expression: SemanticExpr;
    }
  | {
      construct: "pseudostate";
      pseudostateType: string;
      branches: SemanticExpr[];
    }
  | {
      construct: "combined_fragment";
      operator: string;
      guard?: string;
      interactions?: string[];
      bounds?: string;
      traceClassification?: "negative" | "asserted";
      expression: SemanticExpr;
    }
  | {
      construct: "interrupt_region";
      handlers: Array<{ trigger: string; expression: SemanticExpr }>;
      body: SemanticExpr;
    };

export type SemanticExpr =
  | {
      kind: "interaction";
      name: string;
      metadata?: AugmentedInteractionMetadata;
      span?: SourceSpan;
    }
  | {
      kind: "continuation";
      marker?: "C" | "©";
      resolution: SemanticResolution;
      span?: SourceSpan;
    }
  | { kind: "terminal"; marker: "0" | "◉"; span?: SourceSpan }
  | {
      kind: "reference";
      target: string;
      resolution: SemanticResolution;
      targetEquation?: string;
      span?: SourceSpan;
    }
  | { kind: "sequence"; elements: SemanticExpr[]; span?: SourceSpan }
  | { kind: "continuation_chain"; elements: SemanticExpr[]; span?: SourceSpan }
  | { kind: "alternative"; branches: SemanticExpr[]; span?: SourceSpan }
  | { kind: "parallel"; branches: SemanticExpr[]; span?: SourceSpan }
  | {
      kind: "region";
      attributes: RegionAttributeData[];
      expression: SemanticExpr;
      span?: SourceSpan;
    }
  | { kind: "fork"; branches: SemanticExpr[]; span?: SourceSpan }
  | { kind: "join"; span?: SourceSpan }
  | {
      kind: "extension";
      construct: string;
      sourceForm: DiagramType;
      payload?: SemanticExtensionPayload;
      span?: SourceSpan;
    };

export interface SemanticEquation {
  name: string;
  nameSpan?: SourceSpan;
  span?: SourceSpan;
  expression: SemanticExpr;
  isEntry: boolean;
}

export interface ReferenceEntry {
  target: string;
  fromEquation: string;
  defined: boolean;
  span?: SourceSpan;
}

export interface ReferenceTable {
  definitions: Record<string, SemanticEquation>;
  references: ReferenceEntry[];
  unresolvedTargets: string[];
}

export interface RecursionInfo {
  recursiveEquations: string[];
  cycles: string[][];
}

export interface SemanticProgram {
  equations: SemanticEquation[];
  entryEquation?: string;
  referenceTable: ReferenceTable;
  recursion: RecursionInfo;
  completeness: CompletenessStatus;
  status: SemanticValidationStatus;
  diagnostics: Diagnostic[];
}
