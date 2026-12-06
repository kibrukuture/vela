import { diagnostic, type Diagnostic, type Span } from "./diagnostics";

/** Broad category of a lexed token. */
export type TokenKind =
  | "identifier"
  | "keyword"
  | "number"
  | "string"
  | "punctuation"
  | "operator"
  | "eof";

/** A single lexed token. Lines and columns are 1-based. */
export interface Token {
  kind: TokenKind;
  lexeme: string;
  span: Span;
  /** Decoded value, currently only set for string literals. */
  value?: string;
}

/** Everything the lexer produced for one source file. */
export interface LexResult {
  tokens: Token[];
  diagnostics: Diagnostic[];
}

/** Reserved words of the language. */
export const KEYWORDS: ReadonlySet<string> = new Set([
  "let",
  "const",
  "fn",
  "interface",
  "enum",
  "import",
  "type",
  "return",
  "if",
  "else",
  "while",
  "for",
  "true",
  "false",
  "match",
  "number",
  "string",
  "bool",
  "void",
]);

const TWO_CHAR: Readonly<Record<string, TokenKind>> = {
  "->": "punctuation",
  "=>": "punctuation",
  "==": "operator",
  "!=": "operator",
  "<=": "operator",
  ">=": "operator",
  "&&": "operator",
  "||": "operator",
};

const ONE_CHAR: Readonly<Record<string, TokenKind>> = {
  "(": "punctuation",
  ")": "punctuation",
  "{": "punctuation",
  "}": "punctuation",
  "[": "punctuation",
  "]": "punctuation",
  ",": "punctuation",
  ";": "punctuation",
  ":": "punctuation",
  ".": "punctuation",
  "?": "punctuation",
  "+": "operator",
  "-": "operator",
  "*": "operator",
  "/": "operator",
  "%": "operator",
  "=": "operator",
  "<": "operator",
  ">": "operator",
  "!": "operator",
  "&": "operator",
  "|": "operator",
};

function isDigit(ch: string): boolean {
  return ch >= "0" && ch <= "9";
}

function isHexDigit(ch: string): boolean {
  return isDigit(ch) || (ch >= "a" && ch <= "f") || (ch >= "A" && ch <= "F");
}

function isIdentifierStart(ch: string): boolean {
  return (ch >= "a" && ch <= "z") || (ch >= "A" && ch <= "Z") || ch === "_";
}

function isIdentifierPart(ch: string): boolean {
  return isIdentifierStart(ch) || isDigit(ch);
}

/** Decodes the character following a backslash inside a string literal. */
function unescape(ch: string): string {
  switch (ch) {
    case "n":
      return "\n";
    case "t":
      return "\t";
    case "r":
      return "\r";
    case "0":
      return "\0";
    case "\\":
      return "\\";
    case '"':
      return '"';
    default:
      return ch;
  }
}

interface Mark {
  offset: number;
  line: number;
  column: number;
}

/** Hand-written lexer for Vela source. */
export class Lexer {
  private readonly source: string;
  private offset = 0;
  private line = 1;
  private column = 1;
  private readonly tokens: Token[] = [];
  private readonly diagnostics: Diagnostic[] = [];

  constructor(source: string) {
    this.source = source;
  }

  tokenize(): LexResult {
    while (true) {
      this.skipTrivia();
      if (this.atEnd()) break;
      const start = this.mark();
      const ch = this.peek();
      if (isIdentifierStart(ch)) {
        this.lexIdentifier(start);
      } else if (isDigit(ch)) {
        this.lexNumber(start);
      } else if (ch === '"') {
        this.lexString(start);
      } else {
        this.lexSymbol(start);
      }
    }
    const end = this.mark();
    this.tokens.push({
      kind: "eof",
      lexeme: "",
      span: { line: end.line, column: end.column, offset: end.offset, length: 0 },
    });
    return { tokens: this.tokens, diagnostics: this.diagnostics };
  }

  private mark(): Mark {
    return { offset: this.offset, line: this.line, column: this.column };
  }

  private spanFrom(start: Mark): Span {
    return {
      line: start.line,
      column: start.column,
      offset: start.offset,
      length: this.offset - start.offset,
    };
  }

  private atEnd(): boolean {
    return this.offset >= this.source.length;
  }

  private peek(ahead = 0): string {
    return this.source[this.offset + ahead] ?? "";
  }

  private advance(): string {
    const ch = this.source[this.offset] ?? "";
    if (ch === "") return "";
    this.offset += 1;
    if (ch === "\n") {
      this.line += 1;
      this.column = 1;
    } else {
      this.column += 1;
    }
    return ch;
  }

  private skipTrivia(): void {
    while (!this.atEnd()) {
      const ch = this.peek();
      if (ch === " " || ch === "\t" || ch === "\r" || ch === "\n") {
        this.advance();
        continue;
      }
      if (ch === "/" && this.peek(1) === "/") {
        while (!this.atEnd() && this.peek() !== "\n") this.advance();
        continue;
      }
      if (ch === "/" && this.peek(1) === "*") {
        const start = this.mark();
        this.advance();
        this.advance();
        let closed = false;
        while (!this.atEnd()) {
          if (this.peek() === "*" && this.peek(1) === "/") {
            this.advance();
            this.advance();
            closed = true;
            break;
          }
          this.advance();
        }
        if (!closed) {
          this.diagnostics.push(
            diagnostic("error", "unterminated block comment", this.spanFrom(start)),
          );
        }
        continue;
      }
      break;
    }
  }

  private lexIdentifier(start: Mark): void {
    while (isIdentifierPart(this.peek())) this.advance();
    const lexeme = this.source.slice(start.offset, this.offset);
    this.tokens.push({
      kind: KEYWORDS.has(lexeme) ? "keyword" : "identifier",
      lexeme,
      span: this.spanFrom(start),
    });
  }

  private lexNumber(start: Mark): void {
    // Hex literals such as 0xFF0000.
    if (
      this.peek() === "0" &&
      (this.peek(1) === "x" || this.peek(1) === "X") &&
      isHexDigit(this.peek(2))
    ) {
      this.advance();
      this.advance();
      while (isHexDigit(this.peek())) this.advance();
      this.tokens.push({
        kind: "number",
        lexeme: this.source.slice(start.offset, this.offset),
        span: this.spanFrom(start),
      });
      return;
    }
    while (isDigit(this.peek())) this.advance();
    if (this.peek() === "." && isDigit(this.peek(1))) {
      this.advance();
      while (isDigit(this.peek())) this.advance();
    }
    this.tokens.push({
      kind: "number",
      lexeme: this.source.slice(start.offset, this.offset),
      span: this.spanFrom(start),
    });
  }

  private lexString(start: Mark): void {
    this.advance(); // opening quote
    let value = "";
    let terminated = false;
    while (!this.atEnd()) {
      const ch = this.peek();
      if (ch === '"') {
        this.advance();
        terminated = true;
        break;
      }
      if (ch === "\n") break;
      if (ch === "\\") {
        this.advance();
        value += unescape(this.advance());
        continue;
      }
      value += this.advance();
    }
    if (!terminated) {
      this.diagnostics.push(
        diagnostic("error", "unterminated string literal", this.spanFrom(start)),
      );
    }
    this.tokens.push({
      kind: "string",
      lexeme: this.source.slice(start.offset, this.offset),
      span: this.spanFrom(start),
      value,
    });
  }

  private lexSymbol(start: Mark): void {
    const two = this.source.slice(this.offset, this.offset + 2);
    const twoKind = TWO_CHAR[two];
    if (twoKind) {
      this.advance();
      this.advance();
      this.tokens.push({ kind: twoKind, lexeme: two, span: this.spanFrom(start) });
      return;
    }
    const ch = this.peek();
    const oneKind = ONE_CHAR[ch];
    if (oneKind) {
      this.advance();
      this.tokens.push({ kind: oneKind, lexeme: ch, span: this.spanFrom(start) });
      return;
    }
    this.advance();
    this.diagnostics.push(
      diagnostic("error", `unexpected character '${ch}'`, this.spanFrom(start)),
    );
  }
}

/** Tokenizes a complete Vela source file. */
export function tokenize(source: string): LexResult {
  return new Lexer(source).tokenize();
}
