import { describe, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir as systemTmpdir } from "node:os";
import { join } from "node:path";
import { main } from "../src/cli";
import { formatProgram } from "../src/format";
import { parse } from "../src/parser";

const examplesDir = join(import.meta.dir, "..", "examples");

/** Formats source and asserts it was syntactically valid to begin with. */
function formatSource(source: string): string {
  const parsed = parse(source);
  expect(parsed.diagnostics).toEqual([]);
  return formatProgram(parsed.program);
}

describe("formatter", () => {
  test("is idempotent on every example", () => {
    const files = readdirSync(examplesDir)
      .filter((file) => file.endsWith(".vela"))
      .sort();
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const source = readFileSync(join(examplesDir, file), "utf8");
      const once = formatSource(source);
      expect(formatSource(once)).toBe(once);
    }
  });

  test("normalizes spacing and keeps annotations", () => {
    expect(formatSource("let   x:number=1;")).toBe("let x: number = 1;\n");
  });

  test("only adds parentheses that precedence requires", () => {
    expect(formatSource("let x = 1 + 2 * 3;")).toBe("let x = 1 + 2 * 3;\n");
    expect(formatSource("let x = (1 + 2) * 3;")).toBe("let x = (1 + 2) * 3;\n");
    expect(formatSource("let x = a - (b - c);")).toBe("let x = a - (b - c);\n");
    expect(formatSource("let x = a || b && c;")).toBe("let x = a || b && c;\n");
    expect(formatSource("let x = !(a == b);")).toBe("let x = !(a == b);\n");
  });

  test("formats functions and control flow", () => {
    const formatted = formatSource(
      "fn f( n:number ):number{if(n>0){return n;}else{return 0;}}",
    );
    expect(formatted).toContain("fn f(n: number): number {");
    expect(formatted).toContain("if (n > 0) {");
    expect(formatted).toContain("} else {");
    expect(formatSource(formatted)).toBe(formatted);
  });

  test("formats match expressions and arrows", () => {
    const formatted = formatSource(
      "fn f(o: Option<number>): number { return match o { Some(v) => v, None => 0 }; }",
    );
    expect(formatted).toContain("match o {");
    expect(formatSource(formatted)).toBe(formatted);

    const arrow = formatSource("let inc = (x: number): number => x + 1;");
    expect(arrow).toBe("let inc = (x: number): number => x + 1;\n");
  });

  test("cli formats to stdout and writes in place", () => {
    const dir = mkdtempSync(join(systemTmpdir(), "vela-fmt-"));
    try {
      const path = join(dir, "program.vela");
      writeFileSync(path, "let   x:number=1;");

      const printed = main(["fmt", path]);
      expect(printed.exitCode).toBe(0);
      expect(printed.stdout).toBe("let x: number = 1;\n");
      expect(readFileSync(path, "utf8")).toBe("let   x:number=1;");

      const written = main(["fmt", path, "-w"]);
      expect(written.exitCode).toBe(0);
      expect(readFileSync(path, "utf8")).toBe("let x: number = 1;\n");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("cli reports unreadable files and parse errors", () => {
    expect(main(["fmt", "/definitely/not/here.vela"]).exitCode).toBe(1);

    const dir = mkdtempSync(join(systemTmpdir(), "vela-fmt-"));
    try {
      const path = join(dir, "broken.vela");
      writeFileSync(path, "let x = ;");
      const result = main(["fmt", path]);
      expect(result.exitCode).toBe(1);
      expect(result.stderr).toContain("unexpected token ';'");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
