import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir as systemTmpdir } from "node:os";
import { join } from "node:path";
import { main, usage } from "../src/cli";

/** Creates a temp directory containing `program.vela`, then cleans it up. */
function withSource(source: string, run: (path: string, dir: string) => void): void {
  const dir = mkdtempSync(join(systemTmpdir(), "vela-cli-"));
  try {
    const path = join(dir, "program.vela");
    writeFileSync(path, source);
    run(path, dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("vela cli arguments", () => {
  test("no arguments prints usage and exits 0", () => {
    const result = main([]);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toBe(usage());
    expect(result.stderr).toBe("");
  });

  test("--help prints usage and exits 0", () => {
    for (const flag of ["-h", "--help"]) {
      const result = main([flag]);
      expect(result.exitCode).toBe(0);
      expect(result.stdout).toContain("run <file>");
      expect(result.stdout).toContain("build <file>");
    }
  });

  test("run without a file is a usage error", () => {
    const result = main(["run"]);
    expect(result.exitCode).toBe(2);
    expect(result.stderr).toBe("vela: run requires a source file\n");
  });

  test("build without a file is a usage error", () => {
    const result = main(["build"]);
    expect(result.exitCode).toBe(2);
    expect(result.stderr).toBe("vela: build requires a source file\n");
  });

  test("unknown commands are rejected with usage", () => {
    const result = main(["frobnicate"]);
    expect(result.exitCode).toBe(2);
    expect(result.stderr).toContain("unknown command 'frobnicate'");
    expect(result.stderr).toContain("vela <command> [options]");
  });

  test("unreadable files are reported", () => {
    const result = main(["run", "/definitely/not/here.vela"]);
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toBe("vela: cannot read '/definitely/not/here.vela'\n");
  });
});

describe("vela cli pipeline", () => {
  test("run compiles and executes a program", () => {
    withSource("print(1 + 2);", (path) => {
      const result = main(["run", path]);
      expect(result.stderr).toBe("");
      expect(result.exitCode).toBe(0);
      expect(result.stdout).toBe("3\n");
    });
  });

  test("run reports diagnostics with file, line and column", () => {
    withSource('let x: number = "s";', (path) => {
      const result = main(["run", path]);
      expect(result.exitCode).toBe(1);
      expect(result.stdout).toBe("");
      expect(result.stderr).toContain(":1:17: error: type mismatch");
      expect(result.stderr).toContain(path);
    });
  });

  test("run reports ownership errors", () => {
    withSource('let s = "a"; let t = s; let u = s;', (path) => {
      const result = main(["run", path]);
      expect(result.exitCode).toBe(1);
      expect(result.stderr).toContain("use of moved value 's'");
    });
  });

  test("build writes a binary that runs", () => {
    withSource('print("built");', (path, dir) => {
      const binPath = join(dir, "program");
      const result = main(["build", path, "-o", binPath]);
      expect(result.stderr).toBe("");
      expect(result.exitCode).toBe(0);
      expect(existsSync(binPath)).toBe(true);
      expect(execFileSync(binPath, [], { encoding: "utf8" })).toBe("built\n");
    });
  });
});
