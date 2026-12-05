import { describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir as systemTmpdir } from "node:os";
import { dirname, join } from "node:path";
import { main } from "../src/cli";
import { parseManifest } from "../src/packages";

/** Creates a temp project from a file map, then cleans it up. */
function withProject(files: Record<string, string>, run: (dir: string) => void): void {
  const dir = mkdtempSync(join(systemTmpdir(), "vela-pkg-"));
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

describe("manifest parsing", () => {
  test("reads package metadata and dependencies", () => {
    const { manifest, diagnostics } = parseManifest(`
# a comment
[package]
name = "app"
version = "1.2.3"
entry = "main.vela"

[dependencies]
math = { path = "../math" }
util = { git = "https://example.com/util.git", tag = "v1" }
`);
    expect(diagnostics).toEqual([]);
    expect(manifest?.name).toBe("app");
    expect(manifest?.version).toBe("1.2.3");
    expect(manifest?.entry).toBe("main.vela");
    expect(manifest?.dependencies).toEqual([
      { name: "math", path: "../math" },
      { name: "util", git: "https://example.com/util.git", tag: "v1" },
    ]);
  });

  test("reports malformed manifests", () => {
    expect(parseManifest("[package]\nversion = 1\n").diagnostics.length).toBeGreaterThan(0);
    expect(
      parseManifest('[package]\nname = "a"\n[dependencies]\nx = { tag = "v1" }\n').diagnostics,
    ).toEqual([expect.objectContaining({ message: "dependency 'x' needs a 'path' or 'git' source" })]);
    expect(parseManifest('[nope]\na = "b"\n').diagnostics[0]).toMatchObject({
      message: "unknown section '[nope]'",
    });
  });
});

describe("installing", () => {
  test("installs path dependencies and writes a lockfile", () => {
    withProject(
      {
        "app/vela.toml":
          '[package]\nname = "app"\nversion = "0.1.0"\n\n[dependencies]\nmath = { path = "../math" }\n',
        "math/vela.toml": '[package]\nname = "math"\nversion = "0.2.0"\n',
        "math/lib.vela": "fn add(a: number, b: number): number { return a + b; }\n",
      },
      (dir) => {
        const result = main(["install", join(dir, "app")]);
        expect(result.stderr).toBe("");
        expect(result.exitCode).toBe(0);
        expect(result.stdout).toBe("installed 1 package(s)\n");
        const lock = JSON.parse(readFileSync(join(dir, "app", "vela.lock"), "utf8"));
        expect(lock.packages).toEqual([
          { name: "math", source: "path:../math", version: "0.2.0" },
        ]);
      },
    );
  });

  test("fetches git dependencies into vela_modules", () => {
    withProject(
      {
        "dep/vela.toml": '[package]\nname = "dep"\nversion = "0.3.0"\n',
        "dep/lib.vela": "fn value(): number { return 9; }\n",
        "app/vela.toml": '[package]\nname = "app"\nversion = "0.1.0"\n',
      },
      (dir) => {
        const depDir = join(dir, "dep");
        execFileSync("git", ["init", "-q"], { cwd: depDir });
        execFileSync("git", ["add", "."], { cwd: depDir });
        execFileSync(
          "git",
          ["-c", "user.email=t@example.com", "-c", "user.name=Test", "commit", "-qm", "init"],
          { cwd: depDir },
        );

        const appDir = join(dir, "app");
        writeFileSync(
          join(appDir, "vela.toml"),
          `[package]\nname = "app"\nversion = "0.1.0"\n\n[dependencies]\ndep = { git = "${depDir}" }\n`,
        );
        const result = main(["install", appDir]);
        expect(result.exitCode).toBe(0);
        expect(existsSync(join(appDir, "vela_modules", "dep", "lib.vela"))).toBe(true);
        const lock = JSON.parse(readFileSync(join(appDir, "vela.lock"), "utf8"));
        expect(lock.packages[0]).toMatchObject({ name: "dep", version: "0.3.0" });
      },
    );
  });

  test("install without a manifest fails", () => {
    withProject({}, (dir) => {
      const result = main(["install", dir]);
      expect(result.exitCode).toBe(1);
      expect(result.stderr).toContain("no vela.toml");
    });
  });
});

describe("importing packages", () => {
  test("programs import through package roots", () => {
    withProject(
      {
        "app/vela.toml":
          '[package]\nname = "app"\nversion = "0.1.0"\n\n[dependencies]\nmath = { path = "../math" }\n',
        "app/main.vela": 'import { add } from "math";\nprint(add(2, 3));\n',
        "math/vela.toml": '[package]\nname = "math"\nversion = "0.1.0"\nentry = "lib.vela"\n',
        "math/lib.vela": "fn add(a: number, b: number): number { return a + b; }\n",
      },
      (dir) => {
        const result = main(["run", join(dir, "app", "main.vela")]);
        expect(result.stderr).toBe("");
        expect(result.exitCode).toBe(0);
        expect(result.stdout).toBe("5\n");
      },
    );
  });

  test("unknown package imports are reported", () => {
    withProject(
      {
        "app/vela.toml": '[package]\nname = "app"\nversion = "0.1.0"\n',
        "app/main.vela": 'import { x } from "nope";\n',
      },
      (dir) => {
        const result = main(["run", join(dir, "app", "main.vela")]);
        expect(result.exitCode).toBe(1);
        expect(result.stderr).toContain("unknown package 'nope'");
      },
    );
  });
});
