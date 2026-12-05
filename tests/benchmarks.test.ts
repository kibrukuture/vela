import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir as systemTmpdir } from "node:os";
import { join } from "node:path";
import { compileSource } from "../src/cli";

const benchmarksDir = join(import.meta.dir, "..", "benchmarks");

/** Writes C source and builds it with clang -O2, returning the binary path. */
function buildC(source: string, dir: string, name: string): string {
  const cPath = join(dir, `${name}.c`);
  const binPath = join(dir, name);
  writeFileSync(cPath, source);
  execFileSync("clang", ["-O2", "-o", binPath, cPath, "-lm"], { stdio: "pipe" });
  return binPath;
}

function run(binPath: string): string {
  return execFileSync(binPath, [], { encoding: "utf8" });
}

describe("benchmarks against C", () => {
  const names = readdirSync(benchmarksDir)
    .filter((file) => file.endsWith(".vela"))
    .sort();

  test("there are C equivalents for every benchmark", () => {
    expect(names.length).toBeGreaterThanOrEqual(2);
    const entries = readdirSync(benchmarksDir);
    for (const name of names) {
      expect(entries).toContain(name.replace(/\.vela$/, ".c"));
    }
  });

  for (const name of names) {
    test(`${name} produces the same output as its C equivalent`, () => {
      const dir = mkdtempSync(join(systemTmpdir(), "vela-bench-"));
      try {
        const velaSource = readFileSync(join(benchmarksDir, name), "utf8");
        const compiled = compileSource(velaSource);
        expect(compiled.diagnostics).toEqual([]);
        expect(compiled.code).not.toBeNull();

        const velaBin = buildC(compiled.code ?? "", dir, "vela_program");
        const cSource = readFileSync(join(benchmarksDir, name.replace(/\.vela$/, ".c")), "utf8");
        const cBin = buildC(cSource, dir, "c_program");

        const velaOutput = run(velaBin);
        const cOutput = run(cBin);
        expect(velaOutput.length).toBeGreaterThan(0);
        expect(velaOutput).toBe(cOutput);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });
  }
});
