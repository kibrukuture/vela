import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir as systemTmpdir } from "node:os";
import { dirname, join } from "node:path";
import { main } from "../src/cli";
import { formatProgram } from "../src/format";
import { parse } from "../src/parser";

/** Creates a temp project from a file map, then cleans it up. */
function withProject(files: Record<string, string>, run: (dir: string) => void): void {
  const dir = mkdtempSync(join(systemTmpdir(), "vela-modules-"));
  try {
    for (const [name, content] of Object.entries(files)) {
      const path = join(dir, name);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, content);
    }
    run(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("modules", () => {
  test("runs a multi-file program", () => {
    withProject(
      {
        "lib.vela": "fn double(n: number): number { return n * 2; }\nlet magic = 21;\n",
        "main.vela": 'import { double, magic } from "./lib.vela";\nprint(double(magic));\n',
      },
      (dir) => {
        const result = main(["run", join(dir, "main.vela")]);
        expect(result.stderr).toBe("");
        expect(result.exitCode).toBe(0);
        expect(result.stdout).toBe("42\n");
      },
    );
  });

  test("transitive imports load each module once", () => {
    withProject(
      {
        "a.vela": "fn a(): number { return 1; }\n",
        "b.vela": 'import { a } from "./a.vela";\nfn b(): number { return a() + 1; }\n',
        "c.vela": 'import { a } from "./a.vela";\nfn c(): number { return a() + 2; }\n',
        "main.vela":
          'import { b } from "./b.vela";\nimport { c } from "./c.vela";\nprint(b() + c());\n',
      },
      (dir) => {
        const result = main(["run", join(dir, "main.vela")]);
        expect(result.stderr).toBe("");
        expect(result.stdout).toBe("5\n");
      },
    );
  });

  test("missing modules are reported", () => {
    withProject({ "main.vela": 'import { x } from "./nope.vela";\n' }, (dir) => {
      const result = main(["run", join(dir, "main.vela")]);
      expect(result.exitCode).toBe(1);
      expect(result.stderr).toContain("cannot read module");
    });
  });

  test("missing exports are reported", () => {
    withProject(
      {
        "lib.vela": "fn present(): void { }\n",
        "main.vela": 'import { absent } from "./lib.vela";\n',
      },
      (dir) => {
        const result = main(["run", join(dir, "main.vela")]);
        expect(result.exitCode).toBe(1);
        expect(result.stderr).toContain("has no export named 'absent'");
      },
    );
  });

  test("circular imports are reported", () => {
    withProject(
      {
        "a.vela": 'import { b } from "./b.vela";\nfn a(): void { }\n',
        "b.vela": 'import { a } from "./a.vela";\nfn b(): void { }\n',
        "main.vela": 'import { a } from "./a.vela";\na();\n',
      },
      (dir) => {
        const result = main(["run", join(dir, "main.vela")]);
        expect(result.exitCode).toBe(1);
        expect(result.stderr).toContain("circular import");
      },
    );
  });

  test("parse errors point at the module file", () => {
    withProject(
      {
        "lib.vela": "fn broken( { }\n",
        "main.vela": 'import { broken } from "./lib.vela";\n',
      },
      (dir) => {
        const result = main(["run", join(dir, "main.vela")]);
        expect(result.exitCode).toBe(1);
        expect(result.stderr).toContain(join(dir, "lib.vela"));
      },
    );
  });

  test("the formatter prints imports", () => {
    const parsed = parse('import {a,b} from "./x.vela";');
    expect(parsed.diagnostics).toEqual([]);
    expect(formatProgram(parsed.program)).toBe('import { a, b } from "./x.vela";\n');
  });
});
