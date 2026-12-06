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

  const dir = mkdtempSync(join(systemTmpdir(), "vela-pty-"));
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

describe("pty", () => {
  test("reads command output from a pseudo terminal", () => {
    const source = `
      let pty = ptyOpen();
      let child = ptySpawn(pty, "echo hello");
      let output = ptyRead(pty);
      let status = wait(child);
      ptyClose(pty);
      print(find(output, "hello") >= 0);
      print(status);
    `;
    expect(compileAndRun(source)).toBe("true\n0\n");
  });

  test("writes into the terminal and reads it back", () => {
    const source = `
      let pty = ptyOpen();
      let child = ptySpawn(pty, "cat");
      ptyWrite(pty, "ping\\n");
      let output = ptyRead(pty);
      kill(child);
      wait(child);
      ptyClose(pty);
      print(find(output, "ping") >= 0);
    `;
    expect(compileAndRun(source)).toBe("true\n");
  });
});
