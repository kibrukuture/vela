import { describe, expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { main } from "../src/cli";

const examplesDir = join(import.meta.dir, "..", "examples");

/** Pinned output of every example, so a regression anywhere in the
 * pipeline (lexer, parser, checker, ownership, codegen, clang) fails here. */
const expected: Record<string, string> = {
  "fibonacci.vela": "0\n1\n1\n2\n3\n5\n8\n13\n21\n34\n",
  "points.vela": "3\n25\n",
  "strings.vela": "true\nhello\n",
  "sum.vela": "10\n",
};

describe("examples", () => {
  test("every example has a pinned output", () => {
    const files = readdirSync(examplesDir)
      .filter((file) => file.endsWith(".vela"))
      .sort();
    expect(files).toEqual(Object.keys(expected).sort());
  });

  for (const [file, output] of Object.entries(expected)) {
    test(`${file} runs with the expected output`, () => {
      const result = main(["run", join(examplesDir, file)]);
      expect(result.stderr).toBe("");
      expect(result.exitCode).toBe(0);
      expect(result.stdout).toBe(output);
    });
  }
});
