import type { Diagnostic, SourceSpan } from "../shared/types";
import type {
  CombinedFragmentNode,
  CombinedFragmentOperator,
  CommonExpressionNode,
  SequenceNode,
  WeakSequenceNode,
} from "./ast";
import type { ParserDialect } from "./lexer";
import { ExpressionSyntax, recordedChainPrecedence } from "./expression-syntax";
import { syntaxDiagnostic } from "./syntax-diagnostics";
import { TOKEN_TYPES as T, type Token, type TokenType } from "./token-types";

const CHAIN_OPERATORS = [T.continuationChain, T.alt, T.par] as const;
const PRETTY_PRECEDENCE = [CHAIN_OPERATORS];

export function mergeSpans(first: SourceSpan, last: SourceSpan): SourceSpan {
  return { start: first.start, end: last.end };
}

export abstract class ExpressionParser<Node extends { kind: string; span: SourceSpan }> extends ExpressionSyntax {
  protected readonly diagnostics: Diagnostic[];
  protected currentEquationName?: string;
  private depth = 0;

  constructor(source: string, dialect: ParserDialect) {
    super(source, dialect);
    this.diagnostics = this.lexicalDiagnostics;
  }

  protected abstract common(node: CommonExpressionNode<Node>): Node;
  protected abstract parseSpecialPrimary(): Node | null | undefined;
  protected abstract parseSpecialGroup(open: Token): Node | null | undefined;

  protected isIdentifier(token: Token): boolean {
    return token.type === T.identifier;
  }

  protected canStartPrimary(token = this.peek()): boolean {
    return this.isIdentifier(token) ||
      token.type === T.leftParen || token.type === T.ref ||
      token.type === T.fork || token.type === T.join || token.type === T.pseudo ||
      token.type === T.entry || token.type === T.do || token.type === T.exit ||
      token.type === T.continuationSymbol || token.type === T.terminal ||
      token.type === T.numberLiteral;
  }

  protected guardBranches(branches: Node[], _guards: string[], _operator: Token): Node[] | null {
    return branches;
  }

  protected parseExpression(): Node | null {
    if (this.dialect === "activity" && this.depth >= 200) {
      return this.report("PARSE_EXPRESSION_DEPTH", "Expression is nested too deeply.");
    }
    this.depth++;
    const precedence = this.dialect === "program" ? recordedChainPrecedence : PRETTY_PRECEDENCE;
    const expression = this.parseChain(precedence, 0);
    this.depth--;
    return expression;
  }

  private parseChain(precedence: ReadonlyArray<readonly TokenType[]>, level: number): Node | null {
    const operators = precedence[level];
    if (!operators) return this.parseSequence();
    let guards: string[] | undefined;
    const chain = this.readChain({
      family: token => operators.includes(token.type) ? token.type : undefined,
      operand: operator => operator && !this.canStartPrimary()
        ? this.reportMissingOperand(operator)
        : this.parseChain(precedence, level + 1),
      beforeOperand: (operator, { operands, operators: previousOperators }) => {
        if (operator.type !== T.alt) return true;
        const first = previousOperators.length === 0;
        const hasGuard = this.check(T.leftBracket);
        if (!first && this.dialect !== "program" && (guards || hasGuard)) {
          this.report("PARSE_GUARDED_ALTERNATIVE_ARITY", "Group a guarded alternative with parentheses before adding another 'alt' branch.", operator);
          return false;
        }
        if (!hasGuard) {
          guards?.push("");
          return true;
        }
        const parts = this.readConditions("alt", "list");
        if (!parts) return false;
        if (parts.length !== (first ? 2 : 1)) {
          this.report("PARSE_GUARDED_ALTERNATIVE_ARITY", first
            ? "A guarded alternative requires exactly two guards."
            : "Each subsequent 'alt' accepts one guard.", operator);
          return false;
        }
        guards ??= first ? [] : Array<string>(operands.length).fill("");
        guards.push(...parts);
        return true;
      },
      mixed: () => this.report("PARSE_MIXED_CHAIN_OPERATORS", "Mixed chain operators require parentheses."),
    });
    if (!chain) return null;
    const { operands: branches, operators: [operator] } = chain;
    if (!operator) return branches[0];

    const span = mergeSpans(branches[0].span, branches[branches.length - 1].span);
    if (operator.type === T.continuationChain) {
      return this.common({ kind: "ContinuationChain", elements: branches, span });
    }
    if (operator.type === T.par) return this.common({ kind: "Parallel", branches, span });
    const guarded = guards ? this.guardBranches(branches, guards, operator) : branches;
    return guarded && this.common({ kind: "Alternative", branches: guarded, ...(guards && { guards }), span });
  }

  private parseSequence(): Node | null {
    const first = this.parseWeakSequence();
    if (!first) return null;
    const elements = [first];
    const connectors: NonNullable<SequenceNode["connectors"]> = [];
    let operand = first;
    while (this.check(T.dot) || this.check(T.strict)) {
      if (this.dialect !== "program" && operand.kind !== "Interaction" && operand.kind !== "WeakSequence") {
        return this.report("PARSE_EXPECTED_PREFIX_INTERACTION", "Expected an interaction before the prefix operator.");
      }
      const operator = this.advance();
      if (!this.canStartPrimary()) return this.reportMissingOperand(operator);
      const next = this.parseWeakSequence();
      if (!next) return null;
      connectors.push(operator.type === T.dot ? "." : "strict");
      elements.push(next);
      operand = next;
    }
    if (this.dialect !== "program" && (operand.kind === "Interaction" || operand.kind === "WeakSequence")) {
      return this.report("PARSE_EXPECTED_PREFIX_CONNECTOR", "Expected '.' or 'strict' after the interaction.");
    }
    if (!connectors.length) return first;
    return this.common({ kind: "Sequence", elements, connectors, span: mergeSpans(first.span, operand.span) });
  }

  private parseWeakSequence(): Node | null {
    const first = this.parsePrimary();
    if (!first || !this.check(T.seq)) return first;
    if (this.dialect === "activity") {
      return this.report("PARSE_UNSUPPORTED_WEAK_SEQUENCE", "Weak sequencing 'seq' is not part of activity diagrams.");
    }
    const isInteraction = (node: Node): node is Node & WeakSequenceNode["interactions"][number] =>
      node.kind === "Interaction" || node.kind === "AugmentedInteraction";
    if (!isInteraction(first)) {
      return this.report("PARSE_EXPECTED_WEAK_INTERACTION", "Weak sequencing 'seq' accepts interactions on both sides.");
    }

    const interactions: WeakSequenceNode["interactions"] = [first];
    while (this.match(T.seq)) {
      if (!this.canStartPrimary()) return this.reportMissingOperand(this.previous());
      const interaction = this.parsePrimary();
      if (!interaction) return null;
      if (!isInteraction(interaction)) {
        return this.report("PARSE_EXPECTED_WEAK_INTERACTION", "Weak sequencing 'seq' requires an interaction.", interaction);
      }
      interactions.push(interaction);
    }

    return this.common({
      kind: "WeakSequence",
      interactions,
      span: mergeSpans(first.span, interactions[interactions.length - 1].span),
    });
  }

  private parsePrimary(): Node | null {
    const start = this.peek();
    if (start.lexeme === "C" || start.type === T.continuationSymbol) {
      this.advance();
      return this.common({ kind: "Continuation", marker: start.lexeme === "C" ? "C" : "©", span: start.span });
    }
    if ((start.type === T.numberLiteral && start.lexeme === "0") || start.type === T.terminal) {
      this.advance();
      return this.common({ kind: "Terminal", marker: start.lexeme === "0" ? "0" : "◉", span: start.span });
    }
    if (this.match(T.ref)) {
      const target = this.readIdentifier("PARSE_EXPECTED_REFERENCE_TARGET", "Expected an equation name after 'ref'.");
      return target && this.common({
        kind: "Reference",
        target: target.lexeme,
        targetSpan: target.span,
        span: mergeSpans(start.span, target.span),
      });
    }
    if (this.dialect !== "sequence") {
      if (this.match(T.fork)) return this.parseFork(start);
      if (this.match(T.join)) {
        let condition: string | undefined;
        if (this.dialect === "activity" && this.check(T.leftBracket)) {
          const guards = this.readConditions("join", "optional");
          if (!guards) return null;
          [condition] = guards;
        }
        return this.common({
          kind: "Join",
          ...(condition !== undefined && { condition }),
          span: mergeSpans(start.span, this.previous().span),
        });
      }
    }
    if (this.match(T.leftParen)) {
      const special = this.parseSpecialGroup(start);
      if (special !== undefined) return special;
      const expression = this.parseExpression();
      if (!expression) return null;
      const end = this.closeParen("Expected ')' to close the parenthesized expression.", expression.span);
      return this.common({ kind: "Parenthesized", expression, span: mergeSpans(start.span, end) });
    }
    const special = this.parseSpecialPrimary();
    if (special !== undefined) return special;
    if (this.isIdentifier(start)) {
      this.advance();
      return this.common({ kind: "Interaction", name: start.lexeme, span: start.span });
    }
    return this.report(
      "PARSE_EXPECTED_EXPRESSION",
      `Expected an interaction, reference, continuation, fork, join, or parenthesized expression, but found ${this.describe(start)}.`,
    );
  }

  private parseFork(start: Token): Node | null {
    if (!this.expect(T.leftParen, "PARSE_EXPECTED_LEFT_PAREN", "Expected '(' after 'fork'.")) return null;
    const branches: Node[] = [];
    do {
      if (!this.canStartPrimary()) {
        return this.report("PARSE_EXPECTED_FORK_BRANCH", "Expected a process expression as a fork branch.");
      }
      const branch = this.parseExpression();
      if (!branch) return null;
      branches.push(branch);
    } while (this.match(T.comma));
    if (branches.length < 2) {
      return this.report("PARSE_EXPECTED_FORK_SEPARATOR", "A fork requires at least two branches separated by ','.");
    }
    const end = this.closeParen("Expected ')' to close the fork branch list.", branches[branches.length - 1].span);
    return this.common({ kind: "Fork", branches, span: mergeSpans(start.span, end) });
  }

  protected parseFragment(open: Token, operator: CombinedFragmentOperator): Node | null {
    let bounds: CombinedFragmentNode["bounds"];
    let guard: string | undefined;
    let interactions: string[] | undefined;
    if (operator === "loop" && this.match(T.leftParen)) {
      const start = this.peek();
      const first = this.readBound();
      if (first === null) return null;
      if (this.match(T.comma)) {
        const max = this.readBound();
        if (max === null) return null;
        if (first === "*" || (max !== "*" && Number(first) > Number(max))) {
          return this.report("PARSE_INVALID_LOOP_BOUNDS", "The loop's minimum must be finite and cannot exceed its maximum.", start);
        }
        bounds = { min: first, max };
      } else bounds = { max: first };
      if (!this.expect(T.rightParen, "PARSE_EXPECTED_RIGHT_PAREN", "Expected ')' to close the loop bounds.")) return null;
    }
    if (operator === "opt" || operator === "break" || operator === "assert" ||
        (operator === "loop" && this.check(T.leftBracket))) {
      const mode = this.dialect === "program" ? "text" : this.dialect === "activity" ? "optional" : "list";
      const parts = this.readConditions(operator, mode);
      if (!parts) return null;
      if (parts.length !== 1) {
        return this.report("PARSE_EXPECTED_SINGLE_GUARD", `'${operator}' requires one condition.`);
      }
      [guard] = parts;
    }
    if (operator === "ignore" || operator === "consider") {
      if (!this.expect(T.leftBracket, "PARSE_EXPECTED_LEFT_BRACKET", `Expected '[' after '${operator}'.`)) return null;
      interactions = [];
      do {
        const interaction = this.readIdentifier("PARSE_EXPECTED_FILTER_INTERACTION", "Expected an interaction name in the fragment filter.");
        if (!interaction) return null;
        interactions.push(interaction.lexeme);
      } while (this.match(T.comma));
      if (!this.expect(T.rightBracket, "PARSE_EXPECTED_RIGHT_BRACKET", "Expected ']' after the fragment filter.")) return null;
    }
    if (!this.expect(T.colon, "PARSE_EXPECTED_COLON", `Expected ':' after '${operator}'.`)) return null;
    const expression = this.parseExpression();
    if (!expression) return null;
    const end = this.closeParen(`Expected ')' to close the ${operator} fragment.`, expression.span);
    return this.common({
      kind: "CombinedFragment",
      operator,
      ...(guard !== undefined ? { guard } : {}),
      ...(bounds ? { bounds } : {}),
      ...(interactions ? { interactions } : {}),
      ...(operator === "neg" || operator === "assert"
        ? { traceClassification: operator === "neg" ? "negative" : "asserted" }
        : {}),
      expression,
      span: mergeSpans(open.span, end),
    });
  }

  private readBound(): string | null {
    if (this.check(T.numberLiteral) || (this.dialect === "sequence" && this.peek().lexeme === "*")) {
      return this.advance().lexeme;
    }
    return this.report("PARSE_EXPECTED_LOOP_BOUND", "Expected a non-negative integer loop bound.");
  }

  protected readConditions(owner: string, mode: "text" | "list" | "optional"): string[] | null {
    if (!this.expect(T.leftBracket, "PARSE_EXPECTED_LEFT_BRACKET", `Expected '[' after '${owner}'.`)) return null;
    const parts: string[] = [];
    do {
      const start = this.previous().span.end.offset;
      const tokens = this.readConditionTokens(
        token => token.type === T.rightBracket || (mode === "list" && token.type === T.comma),
        token => this.report("PARSE_MISMATCHED_CONDITION_DELIMITER", `Mismatched delimiter in ${owner}[...].`, token),
      );
      if (!tokens) return null;
      if (this.check(T.eof) || this.check(T.newline)) break;
      const part = this.dialect === "program"
        ? tokens.map(token => token.lexeme).join(" ")
        : this.source.slice(start, this.peek().span.start.offset).trim();
      if (!part && mode !== "optional") {
        return this.report("PARSE_EXPECTED_CONDITION", `Expected a condition in ${owner}[...].`);
      }
      parts.push(part);
      if (this.match(T.rightBracket)) return parts;
    } while (this.match(T.comma));
    return this.report("PARSE_EXPECTED_RIGHT_BRACKET", `Expected ']' after the ${owner} condition.`);
  }

  protected readIdentifier(code: string, message: string): Token | null {
    if (!this.isIdentifier(this.peek())) return this.report(code, message);
    return this.advance();
  }

  protected expect(type: TokenType, code: string, message: string): boolean {
    if (this.match(type)) return true;
    this.report(code, message);
    return false;
  }

  protected closeParen(message: string, fallback: SourceSpan): SourceSpan {
    if (this.match(T.rightParen)) return this.previous().span;
    this.report("PARSE_EXPECTED_RIGHT_PAREN", message);
    return fallback;
  }

  private reportMissingOperand(operator: Token): null {
    return this.report(
      "PARSE_MISSING_OPERAND",
      `An operand is missing after '${operator.lexeme}'. Expected an interaction, reference, continuation, fork, join, or parenthesized expression.`,
    );
  }

  protected report(code: string, message: string, located: { span: SourceSpan } = this.peek()): null {
    this.diagnostics.push(syntaxDiagnostic(code, message, located.span, this.currentEquationName));
    return null;
  }

  protected describe(token: Token): string {
    if (token.type === T.eof) return "end of input";
    if (token.type === T.newline) return "a new line";
    return JSON.stringify(token.lexeme);
  }

  protected match(type: TokenType): boolean {
    if (!this.check(type)) return false;
    this.advance();
    return true;
  }

  protected matchLexeme(lexeme: string): boolean {
    if (this.peek().lexeme !== lexeme) return false;
    this.advance();
    return true;
  }

  protected check(type: TokenType): boolean {
    return this.peek().type === type;
  }

}
