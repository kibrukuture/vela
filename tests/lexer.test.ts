import { describe, expect, test } from "bun:test";
import { tokenize, type Token } from "../src/lexer";

function withoutEof(source: string): Token[] {
  return tokenize(source).tokens.filter((t) => t.kind !== "eof");
}

function lexemes(source: string): string[] {
  return withoutEof(source).map((t) => t.lexeme);
}

function kinds(source: string): string[] {
  return withoutEof(source).map((t) => t.kind);
}

describe("lexer basics", () => {
  test("empty source produces only an eof token", () => {
    const result = tokenize("");
    expect(result.diagnostics).toEqual([]);
    expect(result.tokens).toHaveLength(1);
    expect(result.tokens[0]?.kind).toBe("eof");
    expect(result.tokens[0]?.span).toMatchObject({ line: 1, column: 1, offset: 0, length: 0 });
  });

  test("distinguishes keywords from identifiers", () => {
    const tokens = withoutEof("let x = foo; const y = true;");
    expect(tokens.map((t) => `${t.kind}:${t.lexeme}`)).toEqual([
      "keyword:let",
      "identifier:x",
      "operator:=",
      "identifier:foo",
      "punctuation:;",
      "keyword:const",
      "identifier:y",
      "operator:=",
      "keyword:true",
      "punctuation:;",
    ]);
  });

  test("identifiers may start with an underscore and contain digits", () => {
    expect(kinds("_foo bar1 _")).toEqual(["identifier", "identifier", "identifier"]);
  });

  test("numbers include integers and decimals", () => {
    expect(lexemes("0 42 3.14")).toEqual(["0", "42", "3.14"]);
    expect(kinds("0 42 3.14")).toEqual(["number", "number", "number"]);
  });

  test("hex numbers", () => {
    expect(lexemes("0xFF 0x10 0x")).toEqual(["0xFF", "0x10", "0", "x"]);
  });

  test("a trailing dot is punctuation, not part of the number", () => {
    expect(lexemes("1.")).toEqual(["1", "."]);
  });
});

describe("lexer strings", () => {
  test("decodes escape sequences", () => {
    const tokens = withoutEof(String.raw`"a\nb\t\"c\""`);
    expect(tokens).toHaveLength(1);
    expect(tokens[0]?.kind).toBe("string");
    expect(tokens[0]?.value).toBe('a\nb\t"c"');
  });

  test("reports an unterminated string at its start position", () => {
    const result = tokenize('"abc');
    expect(result.diagnostics).toHaveLength(1);
    expect(result.diagnostics[0]?.severity).toBe("error");
    expect(result.diagnostics[0]?.message).toBe("unterminated string literal");
    expect(result.diagnostics[0]?.span).toMatchObject({ line: 1, column: 1 });
    expect(result.tokens[0]?.kind).toBe("string");
    expect(result.tokens[0]?.value).toBe("abc");
  });

  test("an unterminated string stops at the newline so positions stay correct", () => {
    const result = tokenize('"abc\ndef');
    expect(result.diagnostics).toHaveLength(1);
    expect(result.tokens[0]?.kind).toBe("string");
    expect(result.tokens[0]?.value).toBe("abc");
    expect(result.tokens[1]?.kind).toBe("identifier");
    expect(result.tokens[1]?.lexeme).toBe("def");
    expect(result.tokens[1]?.span).toMatchObject({ line: 2, column: 1 });
  });
});

describe("lexer symbols", () => {
  test("matches multi-character operators before single characters", () => {
    expect(lexemes("== != <= >= && || -> => = < > ! & |")).toEqual([
      "==",
      "!=",
      "<=",
      ">=",
      "&&",
      "||",
      "->",
      "=>",
      "=",
      "<",
      ">",
      "!",
      "&",
      "|",
    ]);
  });

  test("classifies arrows as punctuation and arithmetic as operators", () => {
    expect(kinds("-> +")).toEqual(["punctuation", "operator"]);
  });

  test("reports unexpected characters and keeps going", () => {
    const result = tokenize("let @ x");
    expect(result.diagnostics).toHaveLength(1);
    expect(result.diagnostics[0]?.message).toBe("unexpected character '@'");
    expect(result.diagnostics[0]?.span).toMatchObject({ line: 1, column: 5 });
    expect(result.tokens.map((t) => t.lexeme)).toEqual(["let", "x", ""]);
  });
});

describe("lexer trivia and positions", () => {
  test("skips line and block comments", () => {
    const result = tokenize("// hi\nlet /* block */ x");
    expect(result.diagnostics).toEqual([]);
    expect(lexemes("// hi\nlet /* block */ x")).toEqual(["let", "x"]);
    expect(result.tokens[1]?.span).toMatchObject({ line: 2, column: 17 });
  });

  test("block comments spanning lines update the position", () => {
    const tokens = withoutEof("/* a\nb */ x");
    expect(tokens).toHaveLength(1);
    expect(tokens[0]?.lexeme).toBe("x");
    expect(tokens[0]?.span).toMatchObject({ line: 2, column: 6 });
  });

  test("reports an unterminated block comment", () => {
    const result = tokenize("let /* nope");
    expect(result.diagnostics).toHaveLength(1);
    expect(result.diagnostics[0]?.message).toBe("unterminated block comment");
    expect(result.diagnostics[0]?.span).toMatchObject({ line: 1, column: 5 });
  });

  test("tracks lines across CRLF and records token spans", () => {
    const tokens = withoutEof("a\r\nb");
    expect(tokens[0]?.span).toMatchObject({ line: 1, column: 1 });
    expect(tokens[1]?.span).toMatchObject({ line: 2, column: 1 });
  });

  test("the eof token sits at the end of a multi-line source", () => {
    const eof = tokenize("let x;\nlet y;\n").tokens.at(-1);
    expect(eof?.kind).toBe("eof");
    expect(eof?.span).toMatchObject({ line: 3, column: 1 });
  });

  test("token offsets and lengths point back into the source", () => {
    const source = "let answer = 42;";
    for (const token of withoutEof(source)) {
      const { offset = 0, length = 0 } = token.span;
      expect(source.slice(offset, offset + length)).toBe(token.lexeme);
    }
  });
});
