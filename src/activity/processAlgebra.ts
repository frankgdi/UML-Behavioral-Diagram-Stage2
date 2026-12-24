import { lex } from "../conversion/core/language/lexer";
import { parseExpression, type StandaloneExpression } from "../conversion/core/language/standalone-parser";
import { TOKEN_TYPES } from "../conversion/core/language/token-types";

type ActivityAst =
  | { type: "prefix"; id: string; next: ActivityAst }
  | { type: "sequence" | "alt" | "par"; branches: ActivityAst[]; guards: string[] }
  | { type: "weak"; branches: ActivityAst[] }
  | { type: "fork"; branches: ActivityAst[] }
  | { type: "join"; cond: string }
  | { type: "loop"; min: number | null; max: number | null; cond: string; body: ActivityAst }
  | { type: "ref" | "raise"; name: string }
  | { type: "group"; attrs: ActivityAstAttribute[]; body: ActivityAst }
  | { type: "continue" | "terminate"; symbol: string };

type ActivityAstAttribute =
  | { kind: "expansion"; mode: string; name: string }
  | { kind: "activityFinal" }
  | { kind: "swimlanes" | "inlane" | "notinlane"; group: string; names: string[]; object?: true }
  | { kind: "interrupt" | "accept" | "catch"; handlers: Array<{ event: string; body: ActivityAst }> };

function toActivityAst(node: StandaloneExpression): ActivityAst {
  switch (node.kind) {
    case "Interaction": return { type: "prefix", id: node.name, next: { type: "continue", symbol: "C" } };
    case "Continuation": return { type: "continue", symbol: node.marker ?? "C" };
    case "Terminal": return { type: "terminate", symbol: node.marker };
    case "Reference": return { type: "ref", name: node.target };
    case "Raise": return { type: "raise", name: node.name };
    case "Parenthesized": return toActivityAst(node.expression);
    case "Sequence": {
      let next = toActivityAst(node.elements[node.elements.length - 1]);
      for (let i = node.elements.length - 2; i >= 0; i--) {
        const head = node.elements[i];
        if (head.kind !== "Interaction") { next = { type: "sequence", branches: [toActivityAst(head), next], guards: [] }; continue; }
        // PrettyAD draws both '.' and 'strict' as the same ordered action.
        next = { type: "prefix", id: head.name, next };
      }
      return next;
    }
    case "ContinuationChain":
      return { type: "sequence", branches: node.elements.map(toActivityAst), guards: [] };
    case "Alternative":
      return { type: "alt", branches: node.branches.map(toActivityAst), guards: node.guards ?? [] };
    case "Parallel":
      return { type: "par", branches: node.branches.map(toActivityAst), guards: [] };
    case "WeakSequence": return { type: "weak", branches: node.interactions.map(i => ({ type: "prefix", id: i.name, next: { type: "continue", symbol: "C" } })) };
    case "Fork": return { type: "fork", branches: node.branches.map(toActivityAst) };
    case "Join": return { type: "join", cond: node.condition ?? "" };
    case "CombinedFragment":
      return {
        type: "loop",
        min: node.bounds?.min === undefined ? null : Number(node.bounds.min),
        max: node.bounds ? Number(node.bounds.max) : null,
        cond: node.guard ?? "",
        body: toActivityAst(node.expression),
      };
    case "ActivityGroup":
      return {
        type: "group",
        attrs: node.attrs.map(attr => "handlers" in attr
          ? { kind: attr.kind, handlers: attr.handlers.map(({ event, body }) => ({ event, body: toActivityAst(body) })) }
          : attr),
        body: toActivityAst(node.body),
      };
  }
}

const processAlgebraSyntax = {
  parse(source: string, projection = false) {
    const { ast, diagnostics } = parseExpression(source, "activity", projection);
    return { ast: ast && toActivityAst(ast), diagnostics };
  },
  tokenize(source: string) {
    return lex(source, "activity").tokens
      .filter(token => token.type !== TOKEN_TYPES.eof)
      .map(token => ({ value: token.lexeme, pos: token.span.start.offset }));
  },
};

interface ActivityParserHost {
  PrettyAD?: { processAlgebraSyntax?: typeof processAlgebraSyntax };
}

// Register the Vite module before the classic PrettyAD script exposes its API.
export function installActivityParser(host: ActivityParserHost): void {
  (host.PrettyAD ??= {}).processAlgebraSyntax = processAlgebraSyntax;
}
