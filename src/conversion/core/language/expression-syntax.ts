import { lex, type ParserDialect } from "./lexer";
import { TOKEN_TYPES as T, type Token, type TokenType } from "./token-types";

export const recordedChainPrecedence: readonly (readonly TokenType[])[] = [
  [T.continuationChain], [T.alt], [T.par],
];

interface OperatorChain<Node> {
  family: string | undefined;
  operands: Node[];
  operators: Token[];
}

interface ChainRules<Node> {
  family(token: Token): string | undefined;
  operand(operator?: Token): Node | null;
  beforeOperand?(operator: Token, chain: OperatorChain<Node>): boolean;
  mixed?(operator: Token, chain: OperatorChain<Node>): null;
}

const closingDelimiters = new Map<TokenType, TokenType>([
  [T.leftParen, T.rightParen],
  [T.leftBracket, T.rightBracket],
  [T.leftBrace, T.rightBrace],
]);

export abstract class ExpressionSyntax {
  private readonly tokens: Token[];
  private index = 0;
  protected readonly lexicalDiagnostics;

  constructor(protected readonly source: string, protected readonly dialect: ParserDialect) {
    const { tokens, diagnostics } = lex(source, dialect);
    this.tokens = tokens;
    this.lexicalDiagnostics = diagnostics;
  }

  protected peek(offset = 0): Token {
    return this.tokens[Math.min(this.index + offset, this.tokens.length - 1)];
  }

  protected advance(): Token {
    const token = this.peek();
    if (token.type !== T.eof) this.index++;
    return token;
  }

  protected previous(): Token {
    return this.tokens[Math.max(0, this.index - 1)];
  }

  protected readChain<Node>(rules: ChainRules<Node>): OperatorChain<Node> | null {
    const first = rules.operand();
    if (!first) return null;
    const chain: OperatorChain<Node> = {
      family: rules.family(this.peek()), operands: [first], operators: [],
    };
    if (chain.family === undefined) return chain;

    let family: string | undefined = chain.family;
    while (family !== undefined) {
      if (family !== chain.family) return rules.mixed ? rules.mixed(this.peek(), chain) : chain;
      const operator = this.advance();
      if (rules.beforeOperand && !rules.beforeOperand(operator, chain)) return null;
      const operand = rules.operand(operator);
      if (!operand) return null;
      chain.operators.push(operator);
      chain.operands.push(operand);
      family = rules.family(this.peek());
    }
    return chain;
  }

  /** Read a condition up to its first top-level boundary, leaving that token unread. */
  protected readConditionTokens(
    boundary: (token: Token) => boolean,
    mismatch: (token: Token) => null,
  ): Token[] | null {
    const tokens: Token[] = [];
    const closing: TokenType[] = [];
    while (this.peek().type !== T.eof && this.peek().type !== T.newline) {
      const token = this.peek();
      if (!closing.length && boundary(token)) break;
      const delimiter = closingDelimiters.get(token.type);
      if (delimiter) closing.push(delimiter);
      if ((token.type === T.rightParen || token.type === T.rightBracket || token.type === T.rightBrace) &&
          closing.pop() !== token.type) return mismatch(token);
      tokens.push(this.advance());
    }
    return closing.length ? mismatch(this.peek()) : tokens;
  }
}
