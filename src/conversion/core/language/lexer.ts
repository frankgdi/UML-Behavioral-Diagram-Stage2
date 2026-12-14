import type { SourcePosition, SourceSpan } from "../shared/types";
import { syntaxDiagnostic } from "./syntax-diagnostics";
import {
  TOKEN_TYPES,
  type LexResult,
  type Token,
  type TokenType,
} from "./token-types";

const KEYWORDS: Readonly<Record<string, TokenType>> = {
  alt: TOKEN_TYPES.alt,
  par: TOKEN_TYPES.par,
  seq: TOKEN_TYPES.seq,
  strict: TOKEN_TYPES.strict,
  ref: TOKEN_TYPES.ref,
  fork: TOKEN_TYPES.fork,
  join: TOKEN_TYPES.join,
  pseudo: TOKEN_TYPES.pseudo,
  neg: TOKEN_TYPES.neg,
  assert: TOKEN_TYPES.assert,
  interrupt: TOKEN_TYPES.interrupt,
  defer: TOKEN_TYPES.defer,
  invariant: TOKEN_TYPES.invariant,
  guard: TOKEN_TYPES.guard,
  pre: TOKEN_TYPES.pre,
  post: TOKEN_TYPES.post,
  name: TOKEN_TYPES.name,
  behavior: TOKEN_TYPES.behavior,
  smd: TOKEN_TYPES.smd,
};

export function lex(source: string): LexResult {
  // Same identifier alphabet as the native SD parser, including non-BMP letters.
  const identifier = /[\p{L}_][\p{L}\p{N}_]*/uy;
  const tokens: Token[] = [];
  const diagnostics: LexResult["diagnostics"] = [];
  let offset = 0;
  let line = 1;
  let column = 1;

  const position = (): SourcePosition => ({ offset, line, column });
  const spanFrom = (start: SourcePosition): SourceSpan => ({
    start,
    end: position(),
  });
  const pushToken = (
    type: TokenType,
    lexeme: string,
    start: SourcePosition,
  ) => {
    tokens.push({ type, lexeme, span: spanFrom(start) });
  };

  while (offset < source.length) {
    const character = source[offset];

    if (character === " " || character === "\t" || character === "\f") {
      offset += 1;
      column += 1;
      continue;
    }

    if (character === "\r" || character === "\n") {
      const start = position();
      const isCrLf = character === "\r" && source[offset + 1] === "\n";
      const lexeme = isCrLf ? "\r\n" : character;
      offset += isCrLf ? 2 : 1;
      line += 1;
      column = 1;
      pushToken(TOKEN_TYPES.newline, lexeme, start);
      continue;
    }

    identifier.lastIndex = offset;
    const word = identifier.exec(source);
    if (word) {
      const start = position();
      const lexeme = word[0];
      offset += lexeme.length;
      column += lexeme.length;
      const tokenType = Object.hasOwn(KEYWORDS, lexeme)
        ? KEYWORDS[lexeme]
        : TOKEN_TYPES.identifier;
      pushToken(tokenType, lexeme, start);
      continue;
    }

    if (/[0-9]/.test(character)) {
      const start = position();
      const startOffset = offset;
      while (offset < source.length && /[0-9]/.test(source[offset])) {
        offset += 1;
        column += 1;
      }
      pushToken(
        TOKEN_TYPES.numberLiteral,
        source.slice(startOffset, offset),
        start,
      );
      continue;
    }

    if (character === '"' || character === "'") {
      const start = position();
      const startOffset = offset;
      offset += 1;
      column += 1;
      let escaped = false;
      let closed = false;
      while (offset < source.length) {
        const current = source[offset];
        if (current === "\r" || current === "\n") break;
        offset += 1;
        column += 1;
        if (current === character && !escaped) {
          closed = true;
          break;
        }
        escaped = current === "\\" && !escaped;
        if (current !== "\\") escaped = false;
      }
      const lexeme = source.slice(startOffset, offset);
      if (!closed) {
        diagnostics.push(
          syntaxDiagnostic(
            "LEX_UNTERMINATED_STRING",
            "Unterminated string literal.",
            spanFrom(start),
          ),
        );
      } else {
        pushToken(character === "'" ? TOKEN_TYPES.conditionSymbol : TOKEN_TYPES.stringLiteral, lexeme, start);
      }
      continue;
    }

    if (source.startsWith(">>", offset)) {
      const start = position();
      offset += 2;
      column += 2;
      pushToken(TOKEN_TYPES.continuationChain, ">>", start);
      continue;
    }

    if (character === "◉" || character === "©") {
      const start = position();
      offset += 1;
      column += 1;
      pushToken(
        character === "◉" ? TOKEN_TYPES.terminal : TOKEN_TYPES.continuationSymbol,
        character,
        start,
      );
      continue;
    }

    const punctuation: Partial<Record<string, TokenType>> = {
      "=": TOKEN_TYPES.equals,
      ".": TOKEN_TYPES.dot,
      ":": TOKEN_TYPES.colon,
      ",": TOKEN_TYPES.comma,
      "(": TOKEN_TYPES.leftParen,
      ")": TOKEN_TYPES.rightParen,
      "[": TOKEN_TYPES.leftBracket,
      "]": TOKEN_TYPES.rightBracket,
      "{": TOKEN_TYPES.conditionSymbol,
      "}": TOKEN_TYPES.conditionSymbol,
      ";": TOKEN_TYPES.conditionSymbol,
    };
    const punctuationType = punctuation[character];
    if (punctuationType) {
      const start = position();
      offset += 1;
      column += 1;
      pushToken(punctuationType, character, start);
      continue;
    }

    if (/^[!<>+\-*/&|%]$/.test(character)) {
      const start = position();
      const startOffset = offset;
      while (
        offset < source.length &&
        /^[!<>+\-*/&|%=]$/.test(source[offset])
      ) {
        offset += 1;
        column += 1;
      }
      pushToken(
        TOKEN_TYPES.conditionSymbol,
        source.slice(startOffset, offset),
        start,
      );
      continue;
    }

    const start = position();
    offset += 1;
    column += 1;
    diagnostics.push(
      syntaxDiagnostic(
        "LEX_UNEXPECTED_CHARACTER",
        `Unexpected character ${JSON.stringify(character)}.`,
        spanFrom(start),
      ),
    );
  }

  const eofPosition = position();
  tokens.push({
    type: TOKEN_TYPES.eof,
    lexeme: "",
    span: { start: eofPosition, end: eofPosition },
  });

  return { tokens, diagnostics };
}
