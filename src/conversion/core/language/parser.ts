import { orderedLoopBounds } from "../../../shared/loopBounds.js";
import type { Diagnostic, SourceSpan } from "../shared/types";
import type {
  AlternativeNode,
  AugmentedInteractionNode,
  ContinuationChainNode,
  EquationNode,
  ExpressionNode,
  ForkNode,
  InterruptRegionNode,
  ParallelNode,
  ParenthesizedNode,
  ProgramNode,
  PseudostateNode,
  ReferenceNode,
  RegionAttribute,
  RegionNode,
  SequenceNode,
  WeakSequenceNode,
  CombinedFragmentNode,
} from "./ast";
import { lex } from "./lexer";
import { syntaxDiagnostic } from "./syntax-diagnostics";
import {
  TOKEN_TYPES,
  type Token,
  type TokenType,
} from "./token-types";

export interface ParseResult {
  ast: ProgramNode | null;
  diagnostics: Diagnostic[];
}

function mergeSpans(first: SourceSpan, last: SourceSpan): SourceSpan {
  return { start: first.start, end: last.end };
}

class Parser {
  private index = 0;
  private readonly diagnostics: Diagnostic[];
  private currentEquationName: string | undefined;

  constructor(
    private readonly tokens: Token[],
    lexicalDiagnostics: Diagnostic[],
    private readonly source: string,
  ) {
    this.diagnostics = [...lexicalDiagnostics];
  }

  parse(): ParseResult {
    const equations: EquationNode[] = [];
    this.skipNewlines();

    while (!this.check(TOKEN_TYPES.eof)) {
      const equation = this.parseEquation();
      if (equation) {
        equations.push(equation);
      }

      if (!this.check(TOKEN_TYPES.newline) && !this.check(TOKEN_TYPES.eof)) {
        this.report(
          "PARSE_UNEXPECTED_TOKEN_AFTER_EXPRESSION",
          `Unexpected token ${JSON.stringify(this.peek().lexeme)} after the equation expression. Expected a new line or end of input.`,
          this.peek(),
        );
        this.synchronizeToNextLine();
      }
      this.skipNewlines();
      this.currentEquationName = undefined;
    }

    const eofSpan = this.peek().span;
    const program: ProgramNode = {
      kind: "Program",
      equations,
      span:
        equations.length > 0
          ? mergeSpans(equations[0].span, equations[equations.length - 1].span)
          : eofSpan,
    };

    return {
      ast: this.diagnostics.length === 0 ? program : null,
      diagnostics: this.diagnostics,
    };
  }

  private parseEquation(): EquationNode | null {
    if (!this.check(TOKEN_TYPES.identifier)) {
      this.report(
        "PARSE_EXPECTED_EQUATION_NAME",
        `Expected an equation name, but found ${this.describe(this.peek())}.`,
        this.peek(),
      );
      this.synchronizeToNextLine();
      return null;
    }

    const nameToken = this.advance();
    this.currentEquationName = nameToken.lexeme;

    if (!this.match(TOKEN_TYPES.equals)) {
      this.report(
        "PARSE_EXPECTED_EQUALS",
        `Equation ${JSON.stringify(nameToken.lexeme)} is missing '=' after its name.`,
        this.peek(),
      );
      this.synchronizeToNextLine();
      return null;
    }

    if (!this.canStartPrimary(this.peek().type)) {
      this.report(
        "PARSE_EXPECTED_EXPRESSION",
        `Equation ${JSON.stringify(nameToken.lexeme)} requires a process expression after '='.`,
        this.peek(),
      );
      this.synchronizeToNextLine();
      return null;
    }

    const expression = this.parseContinuationChain();
    if (!expression) {
      this.synchronizeToNextLine();
      return null;
    }

    return {
      kind: "Equation",
      name: nameToken.lexeme,
      nameSpan: nameToken.span,
      expression,
      span: mergeSpans(nameToken.span, expression.span),
    };
  }

  private parseContinuationChain(): ExpressionNode | null {
    const first = this.parseAlternative();
    if (!first) return null;

    const elements: ExpressionNode[] = [first];
    while (this.match(TOKEN_TYPES.continuationChain)) {
      const operator = this.previous();
      if (!this.canStartPrimary(this.peek().type)) {
        this.reportMissingOperand(operator);
        break;
      }
      const right = this.parseAlternative();
      if (!right) break;
      elements.push(right);
    }

    if (elements.length === 1) return first;
    const node: ContinuationChainNode = {
      kind: "ContinuationChain",
      elements,
      span: mergeSpans(first.span, elements[elements.length - 1].span),
    };
    return node;
  }

  private parseAlternative(): ExpressionNode | null {
    const first = this.parseParallel();
    if (!first) return null;

    const branches: ExpressionNode[] = [first];
    let guarded = false;
    while (this.match(TOKEN_TYPES.alt)) {
      const operator = this.previous();
      const hasGuardList = this.check(TOKEN_TYPES.leftBracket);
      if (guarded || (hasGuardList && branches.length !== 1)) {
        this.report("PARSE_GUARDED_ALTERNATIVE_ARITY", "Group a guarded alternative with parentheses before adding another 'alt' branch.", operator);
        return null;
      }
      const guards = hasGuardList ? this.parseBracketParts("alt", true) : null;
      if (hasGuardList && !guards) return null;
      if (guards && guards.length !== 2) {
        this.report("PARSE_GUARDED_ALTERNATIVE_ARITY", "A guarded alternative requires exactly two guards.", operator);
        return null;
      }
      const right = this.parseOperandAfter(operator);
      if (!right) break;
      if (guards) {
        const leftGuarded = this.withEntryGuard(first, guards[0]);
        const rightGuarded = this.withEntryGuard(right, guards[1]);
        if (!leftGuarded || !rightGuarded) {
          this.report("PARSE_UNSUPPORTED_GUARDED_BRANCH", "Each guarded branch must start with an interaction.", operator);
          return null;
        }
        branches[0] = leftGuarded;
        branches.push(rightGuarded);
        guarded = true;
      } else {
        branches.push(right);
      }
    }

    if (branches.length === 1) return first;
    const node: AlternativeNode = {
      kind: "Alternative",
      branches,
      span: mergeSpans(first.span, branches[branches.length - 1].span),
    };
    return node;
  }

  // Normalize PrettyAD's binary guard list to the shared interaction form.
  private withEntryGuard(node: ExpressionNode, guard: string): ExpressionNode | null {
    switch (node.kind) {
      case "Interaction":
        return {
          ...node,
          kind: "AugmentedInteraction",
          metadata: { condition: { guard }, wrapper: null, behavior: { specification: node.name } },
        };
      case "AugmentedInteraction": {
        const previous = node.metadata.condition?.guard;
        return {
          ...node,
          metadata: {
            ...node.metadata,
            condition: { guard: previous ? `(${guard}) && (${previous})` : guard },
          },
        };
      }
      case "Parenthesized":
      case "Region": {
        const expression = this.withEntryGuard(node.expression, guard);
        return expression && { ...node, expression };
      }
      case "Sequence":
      case "ContinuationChain": {
        const [first, ...rest] = node.elements;
        const entry = this.withEntryGuard(first, guard);
        return entry && { ...node, elements: [entry, ...rest] };
      }
      default:
        return null;
    }
  }

  private parseParallel(): ExpressionNode | null {
    const first = this.parseSequence();
    if (!first) return null;

    const branches: ExpressionNode[] = [first];
    while (this.match(TOKEN_TYPES.par)) {
      const operator = this.previous();
      if (!this.canStartPrimary(this.peek().type)) {
        this.reportMissingOperand(operator);
        break;
      }
      const right = this.parseSequence();
      if (!right) break;
      branches.push(right);
    }

    if (branches.length === 1) return first;
    const node: ParallelNode = {
      kind: "Parallel",
      branches,
      span: mergeSpans(first.span, branches[branches.length - 1].span),
    };
    return node;
  }

  private parseSequence(): ExpressionNode | null {
    const first = this.parseWeakSequence();
    if (!first) return null;

    const elements: ExpressionNode[] = [first];
    while (this.match(TOKEN_TYPES.dot) || this.match(TOKEN_TYPES.strict)) {
      const operator = this.previous();
      if (!this.canStartPrimary(this.peek().type)) {
        this.reportMissingOperand(operator);
        break;
      }
      const right = this.parseWeakSequence();
      if (!right) break;
      elements.push(right);
    }

    if (elements.length === 1) return first;
    const node: SequenceNode = {
      kind: "Sequence",
      elements,
      span: mergeSpans(first.span, elements[elements.length - 1].span),
    };
    return node;
  }

  private parseWeakSequence(): ExpressionNode | null {
    const first = this.parsePrimary();
    if (!first || !this.check(TOKEN_TYPES.seq)) return first;

    if (
      first.kind !== "Interaction" &&
      first.kind !== "AugmentedInteraction"
    ) {
      this.report(
        "PARSE_EXPECTED_WEAK_INTERACTION",
        "Weak sequencing 'seq' accepts interactions on both sides.",
        this.peek(),
      );
      return null;
    }

    const interactions = [first];
    while (this.match(TOKEN_TYPES.seq)) {
      const operator = this.previous();
      if (!this.canStartInteraction(this.peek())) {
        if (
          (this.peek().type === TOKEN_TYPES.identifier &&
            this.peek().lexeme === "C") ||
          this.peek().type === TOKEN_TYPES.continuationSymbol ||
          this.peek().type === TOKEN_TYPES.terminal ||
          this.peek().type === TOKEN_TYPES.numberLiteral
        ) {
          this.report(
            "PARSE_EXPECTED_WEAK_INTERACTION",
            "Weak sequencing 'seq' requires an interaction.",
            this.peek(),
          );
        } else {
          this.reportMissingOperand(operator);
        }
        return null;
      }
      const interaction = this.parsePrimary();
      if (
        !interaction ||
        (interaction.kind !== "Interaction" &&
          interaction.kind !== "AugmentedInteraction")
      ) {
        this.report(
          "PARSE_EXPECTED_WEAK_INTERACTION",
          "Weak sequencing 'seq' requires an interaction.",
          this.previous(),
        );
        return null;
      }
      interactions.push(interaction);
    }

    const node: WeakSequenceNode = {
      kind: "WeakSequence",
      interactions,
      span: mergeSpans(first.span, interactions[interactions.length - 1].span),
    };
    return node;
  }

  private parseOperandAfter(operator: Token): ExpressionNode | null {
    if (!this.canStartPrimary(this.peek().type)) {
      this.reportMissingOperand(operator);
      return null;
    }
    return this.parseParallel();
  }

  private parsePrimary(): ExpressionNode | null {
    if (this.match(TOKEN_TYPES.identifier)) {
      const token = this.previous();
      if (token.lexeme === "C") {
        return { kind: "Continuation", marker: "C", span: token.span };
      }
      return { kind: "Interaction", name: token.lexeme, span: token.span };
    }

    if (this.match(TOKEN_TYPES.continuationSymbol)) {
      const token = this.previous();
      return { kind: "Continuation", marker: "©", span: token.span };
    }

    if (
      this.check(TOKEN_TYPES.numberLiteral) &&
      this.peek().lexeme === "0"
    ) {
      const token = this.advance();
      return { kind: "Terminal", marker: "0", span: token.span };
    }

    if (this.match(TOKEN_TYPES.terminal)) {
      const token = this.previous();
      return { kind: "Terminal", marker: "◉", span: token.span };
    }

    if (this.match(TOKEN_TYPES.ref)) {
      const refToken = this.previous();
      if (!this.match(TOKEN_TYPES.identifier)) {
        this.report(
          "PARSE_EXPECTED_REFERENCE_TARGET",
          "Expected an equation name after 'ref'.",
          this.peek(),
        );
        return null;
      }
      const targetToken = this.previous();
      const node: ReferenceNode = {
        kind: "Reference",
        target: targetToken.lexeme,
        targetSpan: targetToken.span,
        span: mergeSpans(refToken.span, targetToken.span),
      };
      return node;
    }

    if (this.match(TOKEN_TYPES.fork)) {
      const forkToken = this.previous();
      if (!this.match(TOKEN_TYPES.leftParen)) {
        this.report(
          "PARSE_EXPECTED_LEFT_PAREN",
          "Expected '(' after 'fork'.",
          this.peek(),
        );
        return null;
      }

      const branches: ExpressionNode[] = [];
      if (!this.canStartPrimary(this.peek().type)) {
        this.report(
          "PARSE_EXPECTED_FORK_BRANCH",
          "Expected a process expression as the first fork branch.",
          this.peek(),
        );
        return null;
      }

      const firstBranch = this.parseContinuationChain();
      if (!firstBranch) return null;
      branches.push(firstBranch);

      if (!this.match(TOKEN_TYPES.comma)) {
        this.report(
          "PARSE_EXPECTED_FORK_SEPARATOR",
          "A fork requires at least two branches separated by ','.",
          this.peek(),
        );
        return null;
      }

      do {
        if (!this.canStartPrimary(this.peek().type)) {
          this.report(
            "PARSE_EXPECTED_FORK_BRANCH",
            "Expected a process expression after ','.",
            this.peek(),
          );
          return null;
        }
        const branch = this.parseContinuationChain();
        if (!branch) return null;
        branches.push(branch);
      } while (this.match(TOKEN_TYPES.comma));

      let endSpan = branches[branches.length - 1].span;
      if (this.match(TOKEN_TYPES.rightParen)) {
        endSpan = this.previous().span;
      } else {
        this.report(
          "PARSE_EXPECTED_RIGHT_PAREN",
          "Expected ')' to close the fork branch list.",
          this.peek(),
        );
      }

      const node: ForkNode = {
        kind: "Fork",
        branches,
        span: mergeSpans(forkToken.span, endSpan),
      };
      return node;
    }

    if (this.match(TOKEN_TYPES.join)) {
      return { kind: "Join", span: this.previous().span };
    }

    if (this.match(TOKEN_TYPES.pseudo)) {
      return this.parsePseudostate(this.previous());
    }

    if (this.match(TOKEN_TYPES.leftParen)) {
      const leftParen = this.previous();

      if (this.isAugmentedInteractionStart(this.peek())) {
        return this.parseAugmentedInteraction(leftParen);
      }

      if (this.match(TOKEN_TYPES.leftBracket)) {
        return this.parseRegion(leftParen);
      }

      // Only reserve fragment names in header position: legacy interactions
      // such as "loop . C" and equation names must remain valid.
      const op = this.peek().lexeme;
      const next = this.tokens[this.index + 1]?.type;
      if (op === "neg" || op === "assert" ||
          ((op === "opt" || op === "break" || op === "loop" || op === "critical" ||
            op === "ignore" || op === "consider") &&
           (next === TOKEN_TYPES.colon || next === TOKEN_TYPES.leftBracket || next === TOKEN_TYPES.leftParen))) {
        this.advance();
        return this.parseCombinedFragment(leftParen, op);
      }

      if (this.match(TOKEN_TYPES.interrupt)) {
        return this.parseInterruptRegion(leftParen);
      }

      if (!this.canStartPrimary(this.peek().type)) {
        this.report(
          "PARSE_EXPECTED_EXPRESSION",
          "Expected a process expression after '('.",
          this.peek(),
        );
        return null;
      }

      const expression = this.parseContinuationChain();
      if (!expression) return null;

      let endSpan = expression.span;
      if (this.match(TOKEN_TYPES.rightParen)) {
        endSpan = this.previous().span;
      } else {
        this.report(
          "PARSE_EXPECTED_RIGHT_PAREN",
          "Expected ')' to close the parenthesized expression.",
          this.peek(),
        );
      }

      const node: ParenthesizedNode = {
        kind: "Parenthesized",
        expression,
        span: mergeSpans(leftParen.span, endSpan),
      };
      return node;
    }

    this.report(
      "PARSE_EXPECTED_EXPRESSION",
      `Expected an interaction, reference, continuation, fork, join, or parenthesized expression, but found ${this.describe(this.peek())}.`,
      this.peek(),
    );
    return null;
  }

  private parseAugmentedInteraction(
    leftParen: Token,
  ): AugmentedInteractionNode | null {
    let condition: AugmentedInteractionNode["metadata"]["condition"] = null;
    if (this.matchLexeme("-")) {
      // Explicitly absent condition.
    } else if (this.match(TOKEN_TYPES.guard)) {
      const guard = this.parseBracketText("guard");
      if (guard === null) return null;
      condition = { guard };
    } else {
      this.report(
        "PARSE_EXPECTED_INTERACTION_CONDITION",
        "Expected '-' or guard[condition] as the augmented-interaction condition.",
        this.peek(),
      );
      return null;
    }

    if (!this.match(TOKEN_TYPES.comma)) {
      this.report(
        "PARSE_EXPECTED_INTERACTION_SEPARATOR",
        "Expected ',' after the augmented-interaction condition.",
        this.peek(),
      );
      return null;
    }

    let wrapper: AugmentedInteractionNode["metadata"]["wrapper"] = null;
    if (this.matchLexeme("-")) {
      // Explicitly absent wrapper.
    } else {
      const parsedWrapper: NonNullable<
        AugmentedInteractionNode["metadata"]["wrapper"]
      > = {};
      if (this.match(TOKEN_TYPES.pre)) {
        const pre = this.parseCodeString("pre");
        if (pre === null) return null;
        parsedWrapper.pre = pre;
      }
      if (this.match(TOKEN_TYPES.post)) {
        const post = this.parseCodeString("post");
        if (post === null) return null;
        parsedWrapper.post = post;
      }
      if (parsedWrapper.pre === undefined && parsedWrapper.post === undefined) {
        this.report(
          "PARSE_EXPECTED_INTERACTION_WRAPPER",
          "Expected '-', pre[code], post[code], or both wrapper fields.",
          this.peek(),
        );
        return null;
      }
      wrapper = parsedWrapper;
    }

    if (!this.match(TOKEN_TYPES.comma)) {
      this.report(
        "PARSE_EXPECTED_INTERACTION_SEPARATOR",
        "Expected ',' after the augmented-interaction wrapper.",
        this.peek(),
      );
      return null;
    }

    const behavior: AugmentedInteractionNode["metadata"]["behavior"] = {};
    if (this.match(TOKEN_TYPES.name)) {
      if (!this.match(TOKEN_TYPES.leftBracket)) {
        this.report(
          "PARSE_EXPECTED_LEFT_BRACKET",
          "Expected '[' after 'name'.",
          this.peek(),
        );
        return null;
      }
      if (
        !this.match(TOKEN_TYPES.identifier) &&
        !this.match(TOKEN_TYPES.stringLiteral)
      ) {
        this.report(
          "PARSE_EXPECTED_INTERACTION_NAME",
          "Expected an interaction name in name[...].",
          this.peek(),
        );
        return null;
      }
      behavior.name = this.tokenText(this.previous());
      if (this.match(TOKEN_TYPES.comma)) {
        if (!this.match(TOKEN_TYPES.smd) || !this.match(TOKEN_TYPES.colon)) {
          this.report(
            "PARSE_EXPECTED_SMD_NAME",
            "Expected 'smd: name' after the interaction name.",
            this.peek(),
          );
          return null;
        }
        if (
          !this.match(TOKEN_TYPES.identifier) &&
          !this.match(TOKEN_TYPES.stringLiteral)
        ) {
          this.report(
            "PARSE_EXPECTED_SMD_NAME",
            "Expected a state-machine display name after 'smd:'.",
            this.peek(),
          );
          return null;
        }
        behavior.smdName = this.tokenText(this.previous());
      }
      if (!this.match(TOKEN_TYPES.rightBracket)) {
        this.report(
          "PARSE_EXPECTED_RIGHT_BRACKET",
          "Expected ']' after the interaction name.",
          this.peek(),
        );
        return null;
      }
      if (this.match(TOKEN_TYPES.comma)) {
        if (!this.match(TOKEN_TYPES.behavior)) {
          this.report(
            "PARSE_EXPECTED_BEHAVIOR",
            "Expected behavior[...] after the name field.",
            this.peek(),
          );
          return null;
        }
        const specification = this.parseBracketText("behavior");
        if (specification === null) return null;
        behavior.specification = specification;
        const reference = /^ref\s+([A-Za-z_][A-Za-z0-9_]*)$/.exec(
          specification,
        );
        if (reference) behavior.reference = reference[1];
      }
    } else if (this.match(TOKEN_TYPES.behavior)) {
      const specification = this.parseBracketText("behavior");
      if (specification === null) return null;
      behavior.specification = specification;
      const reference = /^ref\s+([A-Za-z_][A-Za-z0-9_]*)$/.exec(
        specification,
      );
      if (reference) behavior.reference = reference[1];
    } else {
      this.report(
        "PARSE_EXPECTED_BEHAVIOR",
        "Expected name[...] or behavior[...] in the augmented-interaction behavior field.",
        this.peek(),
      );
      return null;
    }

    const end = this.closeParen(
      "Expected ')' to close the augmented interaction.",
      this.previous().span,
    );
    const displayName =
      behavior.name ?? behavior.smdName ?? behavior.specification ?? "interaction";
    return {
      kind: "AugmentedInteraction",
      name: displayName,
      metadata: { condition, wrapper, behavior },
      span: mergeSpans(leftParen.span, end),
    };
  }

  private parseCodeString(owner: "pre" | "post"): string | null {
    if (!this.match(TOKEN_TYPES.leftBracket)) {
      this.report(
        "PARSE_EXPECTED_LEFT_BRACKET",
        `Expected '[' after '${owner}'.`,
        this.peek(),
      );
      return null;
    }
    if (!this.match(TOKEN_TYPES.stringLiteral)) {
      this.report(
        "PARSE_EXPECTED_CODE_STRING",
        `Expected a quoted code string in ${owner}[...].`,
        this.peek(),
      );
      return null;
    }
    const value = this.tokenText(this.previous());
    if (!this.match(TOKEN_TYPES.rightBracket)) {
      this.report(
        "PARSE_EXPECTED_RIGHT_BRACKET",
        `Expected ']' after the ${owner} code string.`,
        this.peek(),
      );
      return null;
    }
    return value;
  }

  private tokenText(token: Token): string {
    if (token.type !== TOKEN_TYPES.stringLiteral) return token.lexeme;
    try {
      return JSON.parse(token.lexeme) as string;
    } catch {
      return token.lexeme.slice(1, -1);
    }
  }

  private isAugmentedInteractionStart(token: Token): boolean {
    return token.type === TOKEN_TYPES.guard || token.lexeme === "-";
  }

  private canStartInteraction(token: Token): boolean {
    return (
      (token.type === TOKEN_TYPES.identifier && token.lexeme !== "C") ||
      (token.type === TOKEN_TYPES.leftParen &&
        this.isAugmentedInteractionStart(this.tokens[this.index + 1]))
    );
  }

  private parsePseudostate(pseudoToken: Token): PseudostateNode | null {
    if (!this.match(TOKEN_TYPES.leftParen)) {
      this.report("PARSE_EXPECTED_LEFT_PAREN", "Expected '(' after 'pseudo'.", this.peek());
      return null;
    }
    if (
      !this.match(TOKEN_TYPES.identifier) &&
      !this.match(TOKEN_TYPES.fork) &&
      !this.match(TOKEN_TYPES.join)
    ) {
      this.report(
        "PARSE_EXPECTED_PSEUDOSTATE_TYPE",
        "Expected a pseudostate type after 'pseudo('.",
        this.peek(),
      );
      return null;
    }
    const typeToken = this.previous();
    if (!this.match(TOKEN_TYPES.colon)) {
      this.report("PARSE_EXPECTED_COLON", "Expected ':' after the pseudostate type.", this.peek());
      return null;
    }

    const branches: ExpressionNode[] = [];
    do {
      if (!this.canStartPrimary(this.peek().type)) {
        this.report("PARSE_EXPECTED_EXPRESSION", "Expected a pseudostate branch expression.", this.peek());
        return null;
      }
      const branch = this.parseContinuationChain();
      if (!branch) return null;
      branches.push(branch);
    } while (this.match(TOKEN_TYPES.comma));

    const end = this.closeParen("Expected ')' to close the pseudostate.", branches[branches.length - 1].span);
    return {
      kind: "Pseudostate",
      pseudostateType: typeToken.lexeme,
      branches,
      span: mergeSpans(pseudoToken.span, end),
    };
  }

  private parseRegion(leftParen: Token): RegionNode | null {
    const attributes: RegionAttribute[] = [];
    if (!this.check(TOKEN_TYPES.rightBracket)) {
      do {
        const attribute = this.parseRegionAttribute();
        if (!attribute) return null;
        attributes.push(attribute);
      } while (this.match(TOKEN_TYPES.comma));
    }
    if (!this.match(TOKEN_TYPES.rightBracket)) {
      this.report("PARSE_EXPECTED_RIGHT_BRACKET", "Expected ']' after region attributes.", this.peek());
      return null;
    }
    if (!this.match(TOKEN_TYPES.colon)) {
      this.report("PARSE_EXPECTED_COLON", "Expected ':' after the region attribute list.", this.peek());
      return null;
    }
    const expression = this.parseContinuationChain();
    if (!expression) return null;
    const end = this.closeParen("Expected ')' to close the region.", expression.span);
    return {
      kind: "Region",
      attributes,
      expression,
      span: mergeSpans(leftParen.span, end),
    };
  }

  private parseRegionAttribute(): RegionAttribute | null {
    if (this.match(TOKEN_TYPES.stringLiteral)) {
      const token = this.previous();
      let value = token.lexeme.slice(1, -1);
      try {
        value = JSON.parse(token.lexeme) as string;
      } catch {
        // The lexer already guarantees closing quotes; retain the literal body.
      }
      return { kind: "name", value, span: token.span };
    }
    if (this.match(TOKEN_TYPES.defer)) {
      const start = this.previous();
      if (!this.match(TOKEN_TYPES.leftBracket)) {
        this.report("PARSE_EXPECTED_LEFT_BRACKET", "Expected '[' after 'defer'.", this.peek());
        return null;
      }
      const events: string[] = [];
      do {
        if (!this.match(TOKEN_TYPES.identifier)) {
          this.report("PARSE_EXPECTED_EVENT", "Expected an event name in defer[...].", this.peek());
          return null;
        }
        events.push(this.previous().lexeme);
      } while (this.match(TOKEN_TYPES.comma));
      if (!this.match(TOKEN_TYPES.rightBracket)) {
        this.report("PARSE_EXPECTED_RIGHT_BRACKET", "Expected ']' after deferred events.", this.peek());
        return null;
      }
      return { kind: "defer", events, span: mergeSpans(start.span, this.previous().span) };
    }
    if (this.match(TOKEN_TYPES.invariant)) {
      const start = this.previous();
      const condition = this.parseBracketText("invariant");
      if (condition === null) return null;
      return { kind: "invariant", condition, span: mergeSpans(start.span, this.previous().span) };
    }
    this.report("PARSE_EXPECTED_REGION_ATTRIBUTE", "Expected a quoted region name, defer[...], or invariant[...].", this.peek());
    return null;
  }

  private parseCombinedFragment(
    leftParen: Token,
    operator: CombinedFragmentNode["operator"],
  ): CombinedFragmentNode | null {
    let bounds: string | undefined;
    let guard: string | undefined;
    let interactions: string[] | undefined;
    if (operator === "loop" && this.match(TOKEN_TYPES.leftParen)) {
      const bound = () => {
        if (this.check(TOKEN_TYPES.numberLiteral) || this.peek().lexeme === "*") return this.advance().lexeme;
        return null;
      };
      const first = bound();
      const pair = this.match(TOKEN_TYPES.comma);
      const last = pair ? bound() : first;
      if (first === null || last === null || (pair && !orderedLoopBounds(first, last)) || !this.match(TOKEN_TYPES.rightParen)) {
        this.report("PARSE_INVALID_LOOP_BOUNDS", "Expected loop(max) or loop(min,max) with ordered bounds.", this.peek());
        return null;
      }
      bounds = (pair ? first : "0") + "," + last;
    }
    if (operator === "ignore" || operator === "consider") {
      if (!this.match(TOKEN_TYPES.leftBracket)) {
        this.report("PARSE_EXPECTED_LEFT_BRACKET", "Expected a list of interactions.", this.peek());
        return null;
      }
      interactions = [];
      do {
        if (!this.check(TOKEN_TYPES.identifier) || this.peek().lexeme === "C") {
          this.report("PARSE_EXPECTED_INTERACTION", "Expected an interaction name.", this.peek());
          return null;
        }
        interactions.push(this.advance().lexeme);
      } while (this.match(TOKEN_TYPES.comma));
      if (!this.match(TOKEN_TYPES.rightBracket)) {
        this.report("PARSE_EXPECTED_RIGHT_BRACKET", "Expected ']' after the interaction list.", this.peek());
        return null;
      }
    } else if (operator === "assert" || operator === "opt" || operator === "break" ||
               (operator === "loop" && this.check(TOKEN_TYPES.leftBracket))) {
      const start = this.peek().span.end.offset;
      const parts = this.parseBracketParts(operator, true);
      if (!parts) return null;
      if (parts.length !== 1) {
        this.report("PARSE_EXPECTED_CONDITION", "Expected exactly one fragment condition.", this.previous());
        return null;
      }
      // Do not insert spaces inside operators, nested calls or quoted strings.
      guard = this.source.slice(start, this.previous().span.start.offset).trim();
    }
    if (!this.match(TOKEN_TYPES.colon)) {
      this.report("PARSE_EXPECTED_COLON", `Expected ':' after '${operator}'.`, this.peek());
      return null;
    }
    const expression = this.parseContinuationChain();
    if (!expression) return null;
    const end = this.closeParen(`Expected ')' to close the ${operator} fragment.`, expression.span);
    return {
      kind: "CombinedFragment",
      operator,
      ...(guard !== undefined ? { guard } : {}),
      ...(bounds !== undefined ? { bounds } : {}),
      ...(interactions !== undefined ? { interactions } : {}),
      ...(operator === "neg" ? { traceClassification: "negative" as const } :
        operator === "assert" ? { traceClassification: "asserted" as const } : {}),
      expression,
      span: mergeSpans(leftParen.span, end),
    };
  }

  private parseInterruptRegion(leftParen: Token): InterruptRegionNode | null {
    if (!this.match(TOKEN_TYPES.leftBracket)) {
      this.report("PARSE_EXPECTED_LEFT_BRACKET", "Expected '[' after 'interrupt'.", this.peek());
      return null;
    }
    const handlers: InterruptRegionNode["handlers"] = [];
    do {
      if (!this.match(TOKEN_TYPES.identifier)) {
        this.report("PARSE_EXPECTED_EVENT", "Expected an interrupt trigger name.", this.peek());
        return null;
      }
      const trigger = this.previous();
      if (!this.match(TOKEN_TYPES.colon)) {
        this.report("PARSE_EXPECTED_COLON", "Expected ':' after the interrupt trigger.", this.peek());
        return null;
      }
      const expression = this.parseContinuationChain();
      if (!expression) return null;
      handlers.push({
        trigger: trigger.lexeme,
        expression,
        span: mergeSpans(trigger.span, expression.span),
      });
    } while (this.match(TOKEN_TYPES.comma));
    if (!this.match(TOKEN_TYPES.rightBracket)) {
      this.report("PARSE_EXPECTED_RIGHT_BRACKET", "Expected ']' after interrupt handlers.", this.peek());
      return null;
    }
    if (!this.match(TOKEN_TYPES.colon)) {
      this.report("PARSE_EXPECTED_COLON", "Expected ':' before the interruptible body.", this.peek());
      return null;
    }
    const body = this.parseContinuationChain();
    if (!body) return null;
    const end = this.closeParen("Expected ')' to close the interruptible region.", body.span);
    return {
      kind: "InterruptRegion",
      handlers,
      body,
      span: mergeSpans(leftParen.span, end),
    };
  }

  private parseBracketText(owner: string): string | null {
    return this.parseBracketParts(owner)?.[0] ?? null;
  }

  private parseBracketParts(owner: string, splitGuards = false): string[] | null {
    if (!this.match(TOKEN_TYPES.leftBracket)) {
      this.report("PARSE_EXPECTED_LEFT_BRACKET", `Expected '[' after '${owner}'.`, this.peek());
      return null;
    }
    const parts: string[][] = [[]];
    const delimiters: (TokenType | "}")[] = [];
    while (!this.check(TOKEN_TYPES.eof) && !this.check(TOKEN_TYPES.newline)) {
      const { type, lexeme } = this.peek();
      if (type === TOKEN_TYPES.rightBracket && !delimiters.length) break;
      if (splitGuards && type === TOKEN_TYPES.comma && !delimiters.length) {
        parts.push([]);
      } else {
        if (type === TOKEN_TYPES.leftParen) delimiters.push(TOKEN_TYPES.rightParen);
        if (type === TOKEN_TYPES.leftBracket) delimiters.push(TOKEN_TYPES.rightBracket);
        if (lexeme === "{") delimiters.push("}");
        if ((type === TOKEN_TYPES.rightParen || type === TOKEN_TYPES.rightBracket || lexeme === "}") &&
            delimiters.pop() !== (lexeme === "}" ? "}" : type)) {
          this.report("PARSE_MISMATCHED_CONDITION_DELIMITER", `Mismatched delimiter in ${owner}[...].`, this.peek());
          return null;
        }
        parts[parts.length - 1].push(lexeme);
      }
      this.advance();
    }
    if (parts.some((part) => part.length === 0)) {
      this.report("PARSE_EXPECTED_CONDITION", `Expected a condition in ${owner}[...].`, this.peek());
      return null;
    }
    if (!this.match(TOKEN_TYPES.rightBracket)) {
      this.report("PARSE_EXPECTED_RIGHT_BRACKET", `Expected ']' after the ${owner} condition.`, this.peek());
      return null;
    }
    return parts.map((part) => part.join(" "));
  }

  private closeParen(message: string, fallback: SourceSpan): SourceSpan {
    if (this.match(TOKEN_TYPES.rightParen)) return this.previous().span;
    this.report("PARSE_EXPECTED_RIGHT_PAREN", message, this.peek());
    return fallback;
  }

  private reportMissingOperand(operator: Token): void {
    this.report(
      "PARSE_MISSING_OPERAND",
      `An operand is missing after '${operator.lexeme}'. Expected an interaction, reference, continuation, fork, join, or parenthesized expression.`,
      this.peek(),
    );
  }

  private report(code: string, message: string, token: Token): void {
    this.diagnostics.push(
      syntaxDiagnostic(code, message, token.span, this.currentEquationName),
    );
  }

  private describe(token: Token): string {
    if (token.type === TOKEN_TYPES.eof) return "end of input";
    if (token.type === TOKEN_TYPES.newline) return "a new line";
    return JSON.stringify(token.lexeme);
  }

  private canStartPrimary(type: TokenType): boolean {
    return (
      type === TOKEN_TYPES.identifier ||
      type === TOKEN_TYPES.ref ||
      type === TOKEN_TYPES.fork ||
      type === TOKEN_TYPES.join ||
      type === TOKEN_TYPES.pseudo ||
      type === TOKEN_TYPES.continuationSymbol ||
      type === TOKEN_TYPES.terminal ||
      type === TOKEN_TYPES.numberLiteral ||
      type === TOKEN_TYPES.leftParen
    );
  }

  private synchronizeToNextLine(): void {
    while (!this.check(TOKEN_TYPES.newline) && !this.check(TOKEN_TYPES.eof)) {
      this.advance();
    }
  }

  private skipNewlines(): void {
    while (this.match(TOKEN_TYPES.newline)) {
      // Empty lines separate equations and carry no syntax meaning.
    }
  }

  private match(type: TokenType): boolean {
    if (!this.check(type)) return false;
    this.advance();
    return true;
  }

  private matchLexeme(lexeme: string): boolean {
    if (this.peek().lexeme !== lexeme) return false;
    this.advance();
    return true;
  }

  private check(type: TokenType): boolean {
    return this.peek().type === type;
  }

  private advance(): Token {
    if (!this.check(TOKEN_TYPES.eof)) this.index += 1;
    return this.previous();
  }

  private peek(): Token {
    return this.tokens[this.index];
  }

  private previous(): Token {
    return this.tokens[Math.max(0, this.index - 1)];
  }
}

export function parseProgram(source: string): ParseResult {
  const lexicalResult = lex(source);
  return new Parser(lexicalResult.tokens, lexicalResult.diagnostics, source).parse();
}
