import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir as systemTmpdir } from "node:os";
import { join } from "node:path";
import { Checker } from "../src/checker";
import { generateC } from "../src/codegen";
import { OwnershipChecker } from "../src/ownership";
import { parse } from "../src/parser";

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

  const dir = mkdtempSync(join(systemTmpdir(), "vela-fields-"));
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

const user = "interface User { name: string; nickname?: string; readonly id: number }";

describe("optional and readonly fields", () => {
  test("the parser records the modifiers", () => {
    const result = parse(user);
    expect(result.diagnostics).toEqual([]);
    const statement = result.program.statements[0];
    if (statement?.kind !== "interface") throw new Error("expected interface");
    expect(statement.fields.map((field) => field.name)).toEqual(["name", "nickname", "id"]);
    expect(statement.fields[1]?.optional).toBe(true);
    expect(statement.fields[2]?.readonly).toBe(true);
    expect(statement.fields[0]?.optional).toBeUndefined();
  });

  test("optional fields may be omitted, required ones may not", () => {
    expect(check(`${user} let u = User { name: "a", id: 1 };`)).toEqual([]);
    expect(check(`${user} let u = User { id: 1 };`)).toEqual(["missing field 'name' in 'User'"]);
    expect(check("interface C { readonly level?: number } let c = C { };")).toEqual([]);
    expect(check("interface C { readonly level: number } let c = C { };")).toEqual([
      "missing field 'level' in 'C'",
    ]);
  });

  test("provided optional fields are type-checked", () => {
    expect(check(`${user} let u = User { name: "a", id: 1, nickname: 2 };`)).toEqual([
      "field 'nickname': expected 'string', got 'number'",
    ]);
  });

  test("readonly fields cannot be assigned", () => {
    expect(check(`${user} let u = User { name: "a", id: 1 }; u.id = 2;`)).toEqual([
      "cannot assign to readonly field 'id'",
    ]);
  });

  test("mutable fields can be assigned with type checks", () => {
    expect(check(`${user} let u = User { name: "a", id: 1 }; u.name = "b";`)).toEqual([]);
    expect(check(`${user} let u = User { name: "a", id: 1 }; u.name = 1;`)).toEqual([
      "type mismatch: expected 'string', got 'number'",
    ]);
    expect(check(`${user} let u = User { name: "a", id: 1 }; u.email = "x";`)).toEqual([
      "type 'User' has no field 'email'",
    ]);
  });

  test("runs with an omitted optional field and a mutated field", () => {
    const source = `
      interface Point { x: number; y: number; label?: string }
      let point = Point { x: 1, y: 2 };
      point.x = 10;
      print(point.x + point.y);
    `;
    expect(compileAndRun(source)).toBe("12\n");
  });
});
