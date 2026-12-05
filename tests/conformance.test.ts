import { describe, expect, test } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { main } from "../src/cli";

const conformanceDir = join(import.meta.dir, "..", "conformance");
const runDir = join(conformanceDir, "run");
const failDir = join(conformanceDir, "fail");

function velaFiles(dir: string): string[] {
  return readdirSync(dir)
    .filter((file) => file.endsWith(".vela"))
    .sort();
}

function withExtension(files: string[], extension: string): string[] {
  return files.map((file) => file.replace(/\.vela$/, extension));
}

describe("conformance: programs that run", () => {
  const files = velaFiles(runDir);

  test("the suite has cases", () => {
    expect(files.length).toBeGreaterThan(0);
  });

  test("every program has exactly one .out file", () => {
    const expectations = readdirSync(runDir)
      .filter((file) => file.endsWith(".out"))
      .sort();
    expect(expectations).toEqual(withExtension(files, ".out"));
  });

  for (const file of files) {
    test(file, () => {
      const expected = readFileSync(join(runDir, file.replace(/\.vela$/, ".out")), "utf8");
      const result = main(["run", join(runDir, file)]);
      expect(result.stderr).toBe("");
      expect(result.exitCode).toBe(0);
      expect(result.stdout).toBe(expected);
    });
  }
});

describe("conformance: programs that must fail", () => {
  const files = velaFiles(failDir);

  test("the suite has cases", () => {
    expect(files.length).toBeGreaterThan(0);
  });

  test("every program has exactly one .err file", () => {
    const expectations = readdirSync(failDir)
      .filter((file) => file.endsWith(".err"))
      .sort();
    expect(expectations).toEqual(withExtension(files, ".err"));
  });

  for (const file of files) {
    test(file, () => {
      const expected = readFileSync(join(failDir, file.replace(/\.vela$/, ".err")), "utf8")
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line !== "");
      const result = main(["run", join(failDir, file)]);
      expect(result.exitCode).toBe(1);
      for (const line of expected) {
        expect(result.stderr).toContain(line);
      }
    });
  }
});
