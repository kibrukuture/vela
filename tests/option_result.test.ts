import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir as systemTmpdir } from "node:os";
import { join } from "node:path";
import { Checker } from "../src/checker";
import { generateC } from "../src/codegen";
import type { Diagnostic } from "../src/diagnostics";
import { parse } from "../src/parser";
import { PRELUDE_SOURCE } from "../src/prelude";

/** Parses with the Option/Result prelude prepended, like the CLI pipeline. */
function parseWithPrelude(source: string) {
  const prelude = parse(PRELUDE_SOURCE);
  const parsed = parse(source);
  expect(prelude.diagnostics).toEqual([]);
  expect(parsed.diagnostics).toEqual([]);
  return {
    ...parsed.program,
    statements: [...prelude.program.statements, ...parsed.program.statements],
  };
}

function check(source: string): Diagnostic[] {
  return new Checker().check(parseWithPrelude(source)).diagnostics;
}

function messages(source: string): string[] {
  return check(source).map((d) => d.message);
}

function compileAndRun(source: string): string {
  const program = parseWithPrelude(source);
  const checker = new Checker();
  expect(checker.check(program).diagnostics).toEqual([]);
  const generated = generateC(program, checker.types);
  expect(generated.diagnostics).toEqual([]);
  const dir = mkdtempSync(join(systemTmpdir(), "vela-option-"));
  try {
    const cPath = join(dir, "main.c");
    const binPath = join(dir, "main");
    writeFileSync(cPath, generated.code);
    execFileSync("clang", ["-O2", "-o", binPath, cPath, "-lm"], { stdio: "pipe" });
    return execFileSync(binPath, [], { encoding: "utf8" });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("? propagation", () => {
  test("propagates None", () => {
    const source = `
      fn safeDiv(a: number, b: number): Option<number> {
        if (b == 0) { return None; }
        return Some(a / b);
      }
      fn compute(a: number, b: number): Option<number> {
        let n = safeDiv(a, b)?;
        return Some(n + 1);
      }
      print(match compute(10, 2) { Some(v) => v, None => -1 });
      print(match compute(1, 0) { Some(v) => v, None => -1 });
    `;
    expect(compileAndRun(source)).toBe("6\n-1\n");
  });

  test("propagates Err", () => {
    const source = `
      fn parsePositive(n: number): Result<number, string> {
        if (n <= 0) { return Err("not positive"); }
        return Ok(n);
      }
      fn doubled(n: number): Result<number, string> {
        let v = parsePositive(n)?;
        return Ok(v * 2);
      }
      print(match doubled(4) { Ok(v) => v, Err(e) => -1 });
      print(match doubled(-1) { Ok(v) => v, Err(e) => -2 });
    `;
    expect(compileAndRun(source)).toBe("8\n-2\n");
  });

  test("parses as a postfix expression", () => {
    const statement = parse("let x = f()?;").program.statements[0];
    if (statement?.kind !== "let") throw new Error("expected let");
    expect(statement.value?.kind).toBe("try");
  });
});

describe("? diagnostics", () => {
  test("requires a matching function return type", () => {
    expect(messages("fn f(): number { let x = Some(1)?; return x; }")).toContain(
      "the '?' operator on 'Option' requires the function to return 'Option'",
    );
    expect(
      messages("fn f(r: Result<number, string>): Option<number> { let x = r?; return Some(x); }"),
    ).toContain("the '?' operator on 'Result' requires the function to return 'Result'");
  });

  test("requires an explicit return type", () => {
    expect(messages("fn f() { let x = Some(1)?; }")).toEqual([
      "the '?' operator requires an explicit return type",
    ]);
  });

  test("only applies to Option and Result", () => {
    expect(messages("fn f(): number { let x = 1?; return x; }")).toContain(
      "the '?' operator requires an Option or Result value, got 'number'",
    );
  });

  test("error types must match exactly", () => {
    const source = `
      fn parsePositive(n: number): Result<number, string> { return Ok(n); }
      fn g(): Result<number, number> {
        let x = parsePositive(1)?;
        return Ok(x);
      }
    `;
    expect(messages(source)).toContain(
      "the '?' operator cannot propagate error type 'string' from 'Result<number, number>'",
    );
  });
});
