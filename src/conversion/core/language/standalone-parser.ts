import type { Diagnostic, SourceSpan } from "../shared/types";
import type {
  AlternativeNode, AtomicExpressionNode, CombinedFragmentNode, CombinedFragmentOperator,
  CommonExpressionNode, ContinuationChainNode, ForkNode, ParallelNode, ParenthesizedNode, SequenceNode,
} from "./ast";
import { ExpressionParser, mergeSpans } from "./expression-parser";
import { TOKEN_TYPES as T, type Token } from "./token-types";

export type StandaloneExpression =
  | AtomicExpressionNode
  | SequenceNode<StandaloneExpression>
  | ParenthesizedNode<StandaloneExpression>
  | ContinuationChainNode<StandaloneExpression>
  | AlternativeNode<StandaloneExpression>
  | ParallelNode<StandaloneExpression>
  | ForkNode<StandaloneExpression>
  | CombinedFragmentNode<StandaloneExpression>
  | { kind: "ActivityGroup"; attrs: ActivityAttribute[]; body: StandaloneExpression; span: SourceSpan }
  | { kind: "Raise"; name: string; span: SourceSpan };

export type ActivityAttribute =
  | { kind: "expansion"; mode: string; name: string }
  | { kind: "activityFinal" }
  | { kind: "swimlanes" | "inlane" | "notinlane"; group: string; names: string[]; object?: true }
  | { kind: "interrupt" | "accept" | "catch"; handlers: Array<{ event: string; body: StandaloneExpression }> };

const SEQUENCE_FRAGMENTS = [
  "opt", "neg", "critical", "break", "assert", "ignore", "consider", "loop",
] as const satisfies readonly CombinedFragmentOperator[];
const SEQUENCE_RESERVED = new Set([
  "C", "alt", "par", ...SEQUENCE_FRAGMENTS, "seq", "strict",
  "ref", "raise", "fork", "join", "pseudo", "entry", "exit", "do",
]);
const ACTIVITY_UNSUPPORTED = new Set([
  ...SEQUENCE_FRAGMENTS, "seq", "pseudo", "entry", "exit", "do", "defer", "invariant",
]);
ACTIVITY_UNSUPPORTED.delete("loop");

abstract class StandaloneParser extends ExpressionParser<StandaloneExpression> {
  parse(): { ast: StandaloneExpression | null; diagnostics: Diagnostic[] } {
    // A lexical error can consume part of an expression. Report its original
    // location instead of treating the remaining tokens as a complete input.
    if (this.diagnostics.length) return { ast: null, diagnostics: this.diagnostics };
    const expression = this.parseExpression();
    if (expression && !this.check(T.eof) && !this.diagnostics.length) {
      this.report("PARSE_UNEXPECTED_TOKEN_AFTER_EXPRESSION", `Unexpected ${this.describe(this.peek())} after the expression.`);
    }
    return { ast: this.diagnostics.length ? null : expression, diagnostics: this.diagnostics };
  }

  protected common(node: CommonExpressionNode<StandaloneExpression>): StandaloneExpression {
    return node;
  }

  protected canStartPrimary(token = this.peek()): boolean {
    return token.type !== T.eof && token.type !== T.rightParen && token.type !== T.rightBracket &&
      token.type !== T.comma && token.type !== T.colon;
  }
}

class ActivityParser extends StandaloneParser {
  constructor(source: string, projection = false) {
    super(source, "activity");
    this.allowBareOperands = projection;
  }

  protected isIdentifier(token: Token): boolean {
    return /^[A-Za-z_]\w*$/.test(token.lexeme);
  }

  protected parseSpecialPrimary(): StandaloneExpression | null | undefined {
    const start = this.peek();
    if (this.matchLexeme("raise")) {
      if (!this.expect(T.leftBracket, "PARSE_EXPECTED_LEFT_BRACKET", "Expected '[' after 'raise'.")) return null;
      const name = this.readQuotedName();
      if (name === null || !this.expect(T.rightBracket, "PARSE_EXPECTED_RIGHT_BRACKET", "Expected ']' after the exception name.")) {
        return null;
      }
      return { kind: "Raise", name, span: mergeSpans(start.span, this.previous().span) };
    }
    if (ACTIVITY_UNSUPPORTED.has(start.lexeme)) return this.unsupported(start);
    if (start.type === T.alt || start.type === T.par) {
      return this.report("PARSE_EXPECTED_EXPRESSION", `'${start.lexeme}' needs a process on its left.`);
    }
  }

  protected parseSpecialGroup(open: Token): StandaloneExpression | null | undefined {
    if (this.match(T.leftBracket)) return this.parseGroup(open);
    if (this.matchLexeme("loop")) return this.parseFragment(open, "loop");
  }

  private parseGroup(open: Token): StandaloneExpression | null {
    const attrs: ActivityAttribute[] = [];
    if (!this.check(T.rightBracket)) {
      do {
        const attr = this.parseAttribute();
        if (!attr) return null;
        attrs.push(attr);
      } while (this.match(T.comma));
    }
    if (!this.expect(T.rightBracket, "PARSE_EXPECTED_RIGHT_BRACKET", "Expected ']' after the activity attributes.") ||
        !this.expect(T.colon, "PARSE_EXPECTED_COLON", "Expected ':' after the activity attribute list.")) return null;
    const body = this.parseExpression();
    if (!body) return null;
    const end = this.closeParen("Expected ')' to close the attributed group.", body.span);
    return { kind: "ActivityGroup", attrs, body, span: mergeSpans(open.span, end) };
  }

  private parseAttribute(): ActivityAttribute | null {
    const start = this.advance();
    const kind = start.lexeme;
    if (kind === "expansion") {
      if (!this.expect(T.leftBracket, "PARSE_EXPECTED_LEFT_BRACKET", "Expected expansion mode.")) return null;
      const mode = this.advance().lexeme;
      if (!["parallel", "iterative", "stream"].includes(mode)) return this.report("PARSE_EXPANSION_MODE", "Unknown expansion mode.", start);
      const name = this.match(T.comma) ? this.readQuotedName() : "";
      if (name === null || !this.expect(T.rightBracket, "PARSE_EXPECTED_RIGHT_BRACKET", "Expected ']'.")) return null;
      return { kind, mode, name };
    }
    if (kind === "activityFinal") return { kind };
    if (kind === "swimlanes" || kind === "inlane" || kind === "notinlane") return this.parseLaneAttribute(kind, start);
    if (kind === "interrupt" || kind === "accept" || kind === "catch") return this.parseHandlerAttribute(kind, start);
    if (ACTIVITY_UNSUPPORTED.has(kind) || start.type === T.stringLiteral) return this.unsupported(start);
    return this.report("PARSE_UNKNOWN_ACTIVITY_ATTRIBUTE", `Unknown activity-diagram attribute ${this.describe(start)}.`, start);
  }

  private parseLaneAttribute(kind: "swimlanes" | "inlane" | "notinlane", start: Token): ActivityAttribute | null {
    if (!this.expect(T.leftBracket, "PARSE_EXPECTED_LEFT_BRACKET", `Expected '[' after '${kind}'.`)) return null;
    let group = "";
    let first = kind === "swimlanes" && this.peek().lexeme === "object" ? undefined : this.readQuotedName();
    if (first === null) return null;
    if (first !== undefined && this.match(T.colon)) {
      group = first;
      first = kind === "swimlanes" && this.peek().lexeme === "object" ? undefined : this.readQuotedName();
      if (first === null) return null;
    }
    if (first === undefined) {
      this.advance();
      if (!this.expect(T.rightBracket, "PARSE_EXPECTED_RIGHT_BRACKET", "Expected ']' after 'object'.")) return null;
      return { kind, group, names: [], object: true };
    }

    const names = [first];
    while (this.match(T.comma)) {
      const name = this.readQuotedName();
      if (name === null) return null;
      names.push(name);
    }
    if (!this.expect(T.rightBracket, "PARSE_EXPECTED_RIGHT_BRACKET", `Expected ']' to close '${kind}'.`)) return null;
    if (new Set(names).size !== names.length) {
      return this.report("PARSE_DUPLICATE_PARTITION", `'${kind}' lists the same partition twice.`, start);
    }
    return { kind, group, names };
  }

  private parseHandlerAttribute(kind: "interrupt" | "accept" | "catch", start: Token): ActivityAttribute | null {
    if (!this.expect(T.leftBracket, "PARSE_EXPECTED_LEFT_BRACKET", `Expected '[' after '${kind}'.`)) return null;
    const handlers: Array<{ event: string; body: StandaloneExpression }> = [];
    do {
      const event = kind === "catch" ? this.readQuotedName() :
        this.readIdentifier("PARSE_EXPECTED_EVENT", "Expected an interaction name for the event.")?.lexeme;
      if (event == null || !this.expect(T.colon, "PARSE_EXPECTED_COLON", `Expected ':' after the '${kind}' event.`)) return null;
      const body = this.parseExpression();
      if (!body) return null;
      handlers.push({ event, body });
    } while (this.match(T.comma));
    if (!this.expect(T.rightBracket, "PARSE_EXPECTED_RIGHT_BRACKET", `Expected ']' to close '${kind}'.`)) return null;
    if (kind === "catch" && new Set(handlers.map(({ event }) => event)).size !== handlers.length) {
      return this.report("PARSE_DUPLICATE_EXCEPTION", "'catch' lists the same exception twice.", start);
    }
    return { kind, handlers };
  }

  private readQuotedName(): string | null {
    if (!this.check(T.stringLiteral)) return this.report("PARSE_EXPECTED_QUOTED_NAME", "Expected a double-quoted name.");
    const token = this.advance();
    let value: string;
    try {
      value = JSON.parse(token.lexeme);
    } catch {
      return this.report("PARSE_INVALID_QUOTED_NAME", "Invalid quoted name.", token);
    }
    if (!value.trim()) return this.report("PARSE_EMPTY_QUOTED_NAME", "A quoted name must not be empty.", token);
    return value;
  }

  private unsupported(token: Token): null {
    return this.report("PARSE_UNSUPPORTED_ACTIVITY_SYNTAX", `${this.describe(token)} is not part of activity diagrams.`, token);
  }
}

class SequenceParser extends StandaloneParser {
  constructor(source: string) {
    super(source, "sequence");
  }

  protected isIdentifier(token: Token): boolean {
    return /^[\p{L}_]/u.test(token.lexeme) && !SEQUENCE_RESERVED.has(token.lexeme);
  }

  protected parseSpecialPrimary(): undefined {
    return undefined;
  }

  protected parseSpecialGroup(open: Token): StandaloneExpression | null | undefined {
    const operator = SEQUENCE_FRAGMENTS.find(fragment => fragment === this.peek().lexeme);
    if (operator) {
      this.advance();
      return this.parseFragment(open, operator);
    }
    if (this.check(T.leftBracket)) {
      return this.report("PARSE_UNSUPPORTED_SEQUENCE_ATTRIBUTES", "Diagram attributes are not defined for sequence diagrams.");
    }
  }
}

export function parseExpression(source: string, dialect: "activity" | "sequence", projection = false) {
  const parser = dialect === "activity" ? new ActivityParser(source, projection) : new SequenceParser(source);
  return parser.parse();
}
