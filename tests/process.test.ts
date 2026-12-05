import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir as systemTmpdir } from "node:os";
import { join } from "node:path";
import { Checker } from "../src/checker";
import { generateC } from "../src/codegen";
import { parse } from "../src/parser";

/** Compiles a Vela program with clang -O2 and returns its stdout. */
function compileAndRun(source: string): string {
  const parsed = parse(source);
  expect(parsed.diagnostics).toEqual([]);
  const checker = new Checker();
  expect(checker.check(parsed.program).diagnostics).toEqual([]);
  const generated = generateC(parsed.program, checker.types);
  expect(generated.diagnostics).toEqual([]);

  const dir = mkdtempSync(join(systemTmpdir(), "vela-process-"));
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

describe("processes", () => {
  test("waits for a child process", () => {
    expect(compileAndRun('let p = spawn("true");\nprint(wait(p));\n')).toBe("0\n");
  });

  test("reports the child exit code", () => {
    expect(compileAndRun('let p = spawn("exit 3");\nprint(wait(p));\n')).toBe("3\n");
  });

  test("kills a running process", () => {
    const source = `
      let p = spawn("sleep 5");
      print(kill(p));
      let status = wait(p);
      print(status != 0);
    `;
    expect(compileAndRun(source)).toBe("true\ntrue\n");
  });
});
