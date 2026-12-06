#!/usr/bin/env bun
/**
 * Vela command line interface.
 *
 * `main` is synchronous and returns its output so it can be tested without
 * spawning a process; the `import.meta.main` block wires it to the terminal.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import type { Program } from "./ast";
import { Checker } from "./checker";
import { generateC } from "./codegen";
import type { Diagnostic } from "./diagnostics";
import { formatDiagnostic } from "./diagnostics";
import { formatProgram } from "./format";
import { linkFile } from "./modules";
import { OwnershipChecker } from "./ownership";
import { install, packageRoots } from "./packages";
import { parse } from "./parser";
import { PRELUDE_SOURCE } from "./prelude";

export interface CliResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export interface CompileResult {
  /** Generated C, or null when there are diagnostics. */
  code: string | null;
  diagnostics: Diagnostic[];
}

/** Help text shown by `vela --help` and on unknown commands. */
export function usage(): string {
  return [
    "vela <command> [options]",
    "",
    "Commands:",
    "  run <file>             compile and execute a Vela program",
    "  build <file> [-o out]  compile a Vela program to a native binary",
    "  fmt <file> [-w]        format a Vela source file (stdout, or in place with -w)",
    "  install [dir]          resolve vela.toml dependencies and write vela.lock",
    "",
    "Options:",
    "  -h, --help             show this help",
  ].join("\n");
}

/** Runs the checking, ownership and codegen stages over one program. */
export function compileProgram(program: Program, file?: string): CompileResult {
  const diagnostics: Diagnostic[] = [];

  const checker = new Checker();
  diagnostics.push(...checker.check(program).diagnostics);
  diagnostics.push(...new OwnershipChecker(checker.types).check(program).diagnostics);
  if (diagnostics.length > 0) return { code: null, diagnostics };

  const generated = generateC(program, checker.types, file);
  diagnostics.push(...generated.diagnostics);
  if (diagnostics.length > 0) return { code: null, diagnostics };

  return { code: generated.code, diagnostics };
}

/** Prepends the prelude declarations to a program. */
function withPrelude(program: Program): { program: Program; diagnostics: Diagnostic[] } {
  const prelude = parse(PRELUDE_SOURCE);
  return {
    program: {
      ...program,
      statements: [...prelude.program.statements, ...program.statements],
    },
    diagnostics: prelude.diagnostics,
  };
}

/** Runs the full pipeline over one source string and stops at the first
 * stage with diagnostics. */
export function compileSource(source: string): CompileResult {
  const parsed = parse(source);
  const combined = withPrelude(parsed.program);
  const compiled = compileProgram(combined.program);
  return {
    ...compiled,
    diagnostics: [...parsed.diagnostics, ...combined.diagnostics, ...compiled.diagnostics],
  };
}

/** Links a file and its imports, then compiles the combined program. */
export function compileFile(file: string): CompileResult {
  const linked = linkFile(file, { packages: packageRoots(dirname(file)) });
  if (linked.diagnostics.length > 0) {
    return { code: null, diagnostics: linked.diagnostics };
  }
  const combined = withPrelude(linked.program);
  const compiled = compileProgram(combined.program, file);
  return { ...compiled, diagnostics: [...combined.diagnostics, ...compiled.diagnostics] };
}

function formatAll(diagnostics: Diagnostic[], file: string): string {
  const lines = diagnostics.map((d) =>
    formatDiagnostic({ ...d, file: d.file ?? file }),
  );
  return `${lines.join("\n")}\n`;
}

function readSource(file: string): string | null {
  try {
    return readFileSync(file, "utf8");
  } catch {
    return null;
  }
}

function fail(message: string): CliResult {
  return { exitCode: 1, stdout: "", stderr: `vela: ${message}\n` };
}

function usageError(message: string): CliResult {
  return { exitCode: 2, stdout: "", stderr: `vela: ${message}\n` };
}

function reportDiagnostics(file: string, diagnostics: Diagnostic[]): CliResult {
  return { exitCode: 1, stdout: "", stderr: formatAll(diagnostics, file) };
}

/** Compiles a file to a temporary binary, runs it, and captures its output. */
function runFile(file: string): CliResult {
  if (readSource(file) === null) return fail(`cannot read '${file}'`);
  const compiled = compileFile(file);
  if (compiled.code === null) return reportDiagnostics(file, compiled.diagnostics);

  const dir = mkdtempSync(join(tmpdir(), "vela-run-"));
  try {
    const cPath = join(dir, "main.c");
    const binPath = join(dir, "main");
    writeFileSync(cPath, compiled.code);
    const clang = spawnSync("clang", ["-O2", "-o", binPath, cPath, "-lm"], {
      encoding: "utf8",
    });
    if (clang.status !== 0) {
      return fail(`clang failed:\n${clang.stderr || clang.stdout}`);
    }
    const executed = spawnSync(binPath, [], { encoding: "utf8" });
    return {
      exitCode: executed.status ?? 1,
      stdout: executed.stdout ?? "",
      stderr: executed.stderr ?? "",
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Compiles a file to a native binary next to the caller (or at `output`). */
function buildFile(file: string, output: string | undefined): CliResult {
  if (readSource(file) === null) return fail(`cannot read '${file}'`);
  const compiled = compileFile(file);
  if (compiled.code === null) return reportDiagnostics(file, compiled.diagnostics);

  const outPath = output ?? basename(file).replace(/\.vela$/, "");
  const dir = mkdtempSync(join(tmpdir(), "vela-build-"));
  try {
    const cPath = join(dir, "main.c");
    writeFileSync(cPath, compiled.code);
    const clang = spawnSync("clang", ["-O2", "-o", outPath, cPath, "-lm"], {
      encoding: "utf8",
    });
    if (clang.status !== 0) {
      return fail(`clang failed:\n${clang.stderr || clang.stdout}`);
    }
    return { exitCode: 0, stdout: `built ${outPath}\n`, stderr: "" };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** Formats a source file to stdout, or rewrites it when `write` is set. */
function formatFile(file: string, write: boolean): CliResult {
  const source = readSource(file);
  if (source === null) return fail(`cannot read '${file}'`);
  const parsed = parse(source);
  if (parsed.diagnostics.length > 0) return reportDiagnostics(file, parsed.diagnostics);
  const formatted = formatProgram(parsed.program);
  if (write) {
    writeFileSync(file, formatted);
    return { exitCode: 0, stdout: "", stderr: "" };
  }
  return { exitCode: 0, stdout: formatted, stderr: "" };
}

/** Runs the CLI against the given arguments (without the executable name). */
export function main(argv: string[]): CliResult {
  const [command, ...rest] = argv;

  if (command === undefined || command === "-h" || command === "--help") {
    return { exitCode: 0, stdout: usage(), stderr: "" };
  }

  if (command === "fmt") {
    const file = rest.find((arg) => !arg.startsWith("-"));
    if (file === undefined) return usageError("fmt requires a source file");
    return formatFile(file, rest.includes("-w") || rest.includes("--write"));
  }

  if (command === "install") {
    const dir = rest.find((arg) => !arg.startsWith("-")) ?? ".";
    const result = install(dir);
    if (result.diagnostics.length > 0) {
      return {
        exitCode: 1,
        stdout: "",
        stderr: `${result.diagnostics.map((d) => formatDiagnostic(d)).join("\n")}\n`,
      };
    }
    return { exitCode: 0, stdout: `installed ${result.locked.length} package(s)\n`, stderr: "" };
  }

  if (command === "run" || command === "build") {
    const file = rest.find((arg, i) => !arg.startsWith("-") && rest[i - 1] !== "-o");
    if (file === undefined) {
      return usageError(`${command} requires a source file`);
    }
    if (command === "run") return runFile(file);
    const oIndex = rest.indexOf("-o");
    return buildFile(file, oIndex === -1 ? undefined : rest[oIndex + 1]);
  }

  return {
    exitCode: 2,
    stdout: "",
    stderr: `vela: unknown command '${command}'\n\n${usage()}\n`,
  };
}

if (import.meta.main) {
  const result = main(Bun.argv.slice(2));
  if (result.stdout) process.stdout.write(result.stdout);
  if (result.stderr) process.stderr.write(result.stderr);
  process.exit(result.exitCode);
}
