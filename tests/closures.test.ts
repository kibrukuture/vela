import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir as systemTmpdir } from "node:os";
import { join } from "node:path";
import { Checker } from "../src/checker";
import { generateC } from "../src/codegen";
import { OwnershipChecker } from "../src/ownership";
import { parse } from "../src/parser";

/** Compiles a Vela program with clang -O2 and returns its stdout. */
function compileAndRun(source: string): string {
  const parsed = parse(source);
  expect(parsed.diagnostics).toEqual([]);
  const checker = new Checker();
  expect(checker.check(parsed.program).diagnostics).toEqual([]);
  expect(new OwnershipChecker(checker.types).check(parsed.program).diagnostics).toEqual([]);
  const generated = generateC(parsed.program, checker.types);
  expect(generated.diagnostics).toEqual([]);

  const dir = mkdtempSync(join(systemTmpdir(), "vela-closure-"));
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

/** Ownership diagnostics for a snippet that parses and type-checks. */
function ownershipMessages(source: string): string[] {
  const parsed = parse(source);
  expect(parsed.diagnostics).toEqual([]);
  const checker = new Checker();
  expect(checker.check(parsed.program).diagnostics).toEqual([]);
  return new OwnershipChecker(checker.types).check(parsed.program).diagnostics.map((d) => d.message);
}

describe("closures", () => {
  test("capture Copy values and run through function values", () => {
    const source = `
      let offset = 10;
      let add = (n: number): number => n + offset;
      print(add(5));
      let alias = add;
      print(alias(7));
    `;
    expect(compileAndRun(source)).toBe("15\n17\n");
  });

  test("capture move-only values", () => {
    const source = `
      let message = "hello";
      let show = (): string => message;
      print(show());
    `;
    expect(compileAndRun(source)).toBe("hello\n");
  });

  test("nested closures", () => {
    const source = `
      let base = 5;
      let make = (step: number) => (n: number): number => n + step + base;
      let add = make(2);
      print(add(10));
    `;
    expect(compileAndRun(source)).toBe("17\n");
  });

  test("block bodies and captured loops", () => {
    const source = `
      let factor = 3;
      let scale = (n: number): number => {
        return n * factor;
      };
      print(scale(4));
    `;
    expect(compileAndRun(source)).toBe("12\n");
  });

  test("capturing a borrowed value is rejected", () => {
    const source = `
      fn mix<T>(a: &string, b: T): void { }
      let message = "a";
      mix(&message, () => message);
    `;
    expect(ownershipMessages(source)).toEqual(["cannot move 'message' while it is borrowed"]);
  });

  test("a moved capture cannot be used afterwards", () => {
    const source = `
      let message = "a";
      let show = (): string => message;
      let again = message;
    `;
    expect(ownershipMessages(source)).toEqual(["use of moved value 'message'"]);
  });
});
