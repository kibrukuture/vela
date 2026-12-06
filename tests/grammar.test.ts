import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

interface GrammarPattern {
  include?: string;
  match?: string;
  begin?: string;
  end?: string;
  name?: string;
  captures?: Record<string, { name: string }>;
}

interface Grammar {
  name: string;
  scopeName: string;
  fileTypes: string[];
  patterns: GrammarPattern[];
  repository: Record<string, { patterns: GrammarPattern[] }>;
}

interface Manifest {
  contributes: {
    languages: { id: string; extensions: string[] }[];
    grammars: { language: string; scopeName: string; path: string }[];
  };
}

const root = join(import.meta.dir, "..", "editor", "languages", "vela");
const grammar = JSON.parse(
  readFileSync(join(root, "syntaxes", "vela.tmLanguage.json"), "utf8"),
) as Grammar;
const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as Manifest;

function matches(group: string, text: string): boolean {
  const entry = grammar.repository[group];
  if (!entry) return false;
  return entry.patterns.some((pattern) => {
    const source = pattern.match ?? pattern.begin;
    return source !== undefined && new RegExp(source).test(text);
  });
}

describe("vela textmate grammar", () => {
  test("metadata", () => {
    expect(grammar.scopeName).toBe("source.vela");
    expect(grammar.name).toBe("Vela");
    expect(grammar.fileTypes).toContain("vela");
  });

  test("every include resolves", () => {
    expect(grammar.patterns.length).toBeGreaterThan(0);
    for (const pattern of grammar.patterns) {
      expect(pattern.include).toBeDefined();
      const key = pattern.include?.replace(/^#/, "") ?? "";
      expect(grammar.repository[key]).toBeDefined();
    }
  });

  test("the vscode manifest points at the grammar", () => {
    expect(manifest.contributes.languages[0]?.id).toBe("vela");
    expect(manifest.contributes.languages[0]?.extensions).toContain(".vela");
    expect(manifest.contributes.grammars[0]?.language).toBe("vela");
    expect(manifest.contributes.grammars[0]?.scopeName).toBe("source.vela");
    expect(manifest.contributes.grammars[0]?.path).toBe("./syntaxes/vela.tmLanguage.json");
  });

  test("comments", () => {
    expect(matches("comments", "// a comment")).toBe(true);
    expect(matches("comments", "/* block */")).toBe(true);
    expect(matches("comments", "let x = 1;")).toBe(false);
  });

  test("strings and numbers", () => {
    expect(matches("strings", '"hello"')).toBe(true);
    expect(matches("strings", "let x = 1;")).toBe(false);
    expect(matches("numbers", "42")).toBe(true);
    expect(matches("numbers", "3.14")).toBe(true);
    expect(matches("numbers", "0xFF")).toBe(true);
  });

  test("keywords and types", () => {
    for (const keyword of ["let", "const", "if", "else", "while", "return", "match", "true", "false"]) {
      expect(matches("keywords", keyword)).toBe(true);
    }
    for (const type of ["number", "string", "bool", "void", "Vec", "Option", "Result"]) {
      expect(matches("types", type)).toBe(true);
    }
  });

  test("declarations capture the declared name", () => {
    const patterns = grammar.repository.declarations?.patterns ?? [];
    const fn = new RegExp(patterns[0]?.match ?? "").exec("fn add(a: number)");
    expect(fn?.[1]).toBe("fn");
    expect(fn?.[2]).toBe("add");
    const iface = new RegExp(patterns[1]?.match ?? "").exec("interface Point");
    expect(iface?.[2]).toBe("Point");
    expect(matches("declarations", "enum Color { Red }")).toBe(true);
    expect(matches("declarations", 'import { add } from "./math.vela";')).toBe(true);
  });
});
