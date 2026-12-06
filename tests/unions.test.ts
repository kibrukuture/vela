import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir as systemTmpdir } from "node:os";
import { join } from "node:path";
import { Checker } from "../src/checker";
import { generateC } from "../src/codegen";
import { OwnershipChecker } from "../src/ownership";
import { parse } from "../src/parser";

function parseClean(source: string) {
  const result = parse(source);
  expect(result.diagnostics).toEqual([]);
  return result.program;
}

function check(source: string): string[] {
  const result = parse(source);
  expect(result.diagnostics).toEqual([]);
  return new Checker().check(result.program).diagnostics.map((d) => d.message);
}

/** Compiles a Vela program with clang -O2 and returns its stdout. */
function compileAndRun(source: string): string {
  const parsed = parse(source);
  expect(parsed.diagnostics).toEqual([]);
  const checker = new Checker();
  expect(checker.check(parsed.program).diagnostics).toEqual([]);
  expect(new OwnershipChecker(checker.types).check(parsed.program).diagnostics).toEqual([]);
  const generated = generateC(parsed.program, checker.types);
  expect(generated.diagnostics).toEqual([]);

  const dir = mkdtempSync(join(systemTmpdir(), "vela-union-"));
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

describe("type syntax", () => {
  test("type aliases with unions of literal types", () => {
    const statement = parseClean('type Mode = "read" | "write";').statements[0];
    if (statement?.kind !== "typeAlias") throw new Error("expected typeAlias");
    expect(statement.name).toBe("Mode");
    if (statement.value.kind !== "union") throw new Error("expected union");
    expect(statement.value.types.map((member) => member.kind)).toEqual([
      "literalType",
      "literalType",
    ]);
    const first = statement.value.types[0];
    if (first?.kind !== "literalType") throw new Error("expected literalType");
    expect(first.literalKind).toBe("string");
    expect(first.value).toBe("read");
  });

  test("generic aliases and number literals", () => {
    const statement = parseClean("type Boxed<T> = Vec<T>;\ntype Level = 1 | 2;").statements[0];
    if (statement?.kind !== "typeAlias") throw new Error("expected typeAlias");
    expect(statement.typeParams?.map((param) => param.name)).toEqual(["T"]);
  });
});

describe("union checking", () => {
  const valid = `
    type Mode = "read" | "write";
    fn describe(mode: Mode): number {
      return match mode { "read" => 1, "write" => 2 };
    }
    fn label(mode: Mode): string {
      match mode {
        "read" => { let narrowed: "read" = mode; return "reading"; },
        "write" => { return "writing"; },
      }
    }
    let mode: Mode = "read";
  `;

  test("valid unions and narrowing", () => {
    expect(check(valid)).toEqual([]);
  });

  test("non-exhaustive matches are reported", () => {
    expect(
      check('type Mode = "read" | "write"; fn f(mode: Mode): number { return match mode { "read" => 1 }; }'),
    ).toContain("match is not exhaustive: add a wildcard arm");
  });

  test("impossible patterns are reported", () => {
    expect(
      check('type Mode = "read" | "write"; fn f(mode: Mode): number { return match mode { "delete" => 1, _ => 0 }; }'),
    ).toEqual([`pattern 'delete' cannot match value of type '"read" | "write"'`]);
  });

  test("wrong literal assignments are reported", () => {
    expect(check('type Mode = "read" | "write"; let mode: Mode = "delete";')[0]).toContain(
      "type mismatch",
    );
  });

  test("alias arity and recursion are reported", () => {
    expect(check("type Boxed<T> = Vec<T>; let b: Boxed;")).toEqual([
      "type alias 'Boxed' expects 1 type argument(s), got 0",
    ]);
    expect(check("type Loop = Loop; let x: Loop;")).toEqual(["recursive type alias 'Loop'"]);
  });
});

describe("unions at runtime", () => {
  test("compile and run", () => {
    const source = `
      type Mode = "read" | "write";
      fn describe(mode: Mode): number {
        return match mode { "read" => 1, "write" => 2 };
      }
      fn label(mode: Mode): string {
        match mode {
          "read" => { return "reading " + toString(describe(mode)); },
          _ => { return "other"; },
        }
      }
      print(describe("read"));
      print(describe("write"));
      print(label("read"));
      type Numbers = Vec<number>;
      let numbers: Numbers = vec();
      numbers.push(7);
      print(numbers.get(0));
    `;
    expect(compileAndRun(source)).toBe("1\n2\nreading 1\n7\n");
  });
});
