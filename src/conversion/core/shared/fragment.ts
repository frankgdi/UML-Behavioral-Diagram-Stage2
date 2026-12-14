export interface FragmentHeader {
  operator: string;
  guard?: string;
  interactions?: string[];
  bounds?: string;
  traceClassification?: "negative" | "asserted";
}

export interface FragmentPayload<T> extends FragmentHeader {
  construct: "combined_fragment";
  expression: T;
}

// Keep syntax-only fields out of both adapters. Filters belong to the result,
// not the input AST or another consumer of that AST.
export function fragmentPayload<T>(node: FragmentHeader, expression: T): FragmentPayload<T> {
  return {
    construct: "combined_fragment",
    operator: node.operator,
    ...(node.guard !== undefined ? { guard: node.guard } : {}),
    ...(node.interactions !== undefined ? { interactions: [...node.interactions] } : {}),
    ...(node.bounds !== undefined ? { bounds: node.bounds } : {}),
    ...(node.traceClassification !== undefined ? { traceClassification: node.traceClassification } : {}),
    expression,
  };
}
