import type {
  ExpressionNode,
  ProgramNode,
} from "../language/ast";
import type { ConversionDocument, ProcessNode } from "./conversion-model";

function toProcessNode(node: ExpressionNode): ProcessNode {
  switch (node.kind) {
    case "Interaction":
      return { kind: "interaction", name: node.name };
    case "AugmentedInteraction":
      return {
        kind: "interaction",
        name: node.name,
        metadata: node.metadata,
      };
    case "Continuation":
      return {
        kind: "continuation",
        marker: node.marker ?? "C",
        resolution: "unknown",
      };
    case "Terminal":
      return { kind: "terminal", marker: node.marker };
    case "Reference":
      return {
        kind: "reference",
        target: node.target,
        resolution: "unknown",
      };
    case "Sequence":
      return { kind: "sequence", elements: node.elements.map(toProcessNode) };
    case "WeakSequence":
      return {
        kind: "extension",
        construct: "weak_sequence",
        sourceForm: "SD",
        payload: {
          construct: "weak_sequence",
          interactions: node.interactions.map(toProcessNode),
        },
      };
    case "ContinuationChain":
      return {
        kind: "continuation_chain",
        elements: node.elements.map(toProcessNode),
      };
    case "Alternative":
      return { kind: "alternative", branches: node.branches.map(toProcessNode) };
    case "Parallel":
      return { kind: "parallel", branches: node.branches.map(toProcessNode) };
    case "Fork":
      return { kind: "fork", branches: node.branches.map(toProcessNode) };
    case "Join":
      return { kind: "join" };
    case "Region":
      return {
        kind: "region",
        attributes: node.attributes.map((attribute) => {
          switch (attribute.kind) {
            case "name": return { kind: "name" as const, value: attribute.value };
            case "defer": return { kind: "defer" as const, events: attribute.events };
            case "invariant": return { kind: "invariant" as const, condition: attribute.condition };
          }
        }),
        expression: toProcessNode(node.expression),
      };
    case "Pseudostate":
      return {
        kind: "extension",
        construct: "pseudostate",
        sourceForm: "SMD",
        payload: {
          construct: "pseudostate",
          pseudostateType: node.pseudostateType,
          branches: node.branches.map(toProcessNode),
        },
      };
    case "CombinedFragment":
      return {
        kind: "extension",
        construct: "combined_fragment",
        sourceForm: "SD",
        payload: {
          construct: "combined_fragment",
          operator: node.operator,
          ...(node.guard !== undefined ? { guard: node.guard } : {}),
          ...(node.interactions !== undefined ? { interactions: node.interactions } : {}),
          ...(node.bounds !== undefined ? { bounds: node.bounds } : {}),
          ...(node.traceClassification !== undefined
            ? { traceClassification: node.traceClassification }
            : {}),
          expression: toProcessNode(node.expression),
        },
      };
    case "InterruptRegion":
      return {
        kind: "extension",
        construct: "interrupt_region",
        sourceForm: "AD",
        payload: {
          construct: "interrupt_region",
          handlers: node.handlers.map((handler) => ({
            trigger: handler.trigger,
            expression: toProcessNode(handler.expression),
          })),
          body: toProcessNode(node.body),
        },
      };
    case "Parenthesized":
      return toProcessNode(node.expression);
  }
}

/** Temporary syntax adapter. Member B should replace it with semantic IR output. */
export function conversionDocumentFromSyntaxAst(
  ast: ProgramNode,
): ConversionDocument {
  return {
    completeness: "unknown",
    equations: ast.equations.map((equation) => ({
      name: equation.name,
      expression: toProcessNode(equation.expression),
    })),
  };
}
