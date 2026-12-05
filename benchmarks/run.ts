/**
 * Runs the Vela and C versions of each benchmark with clang -O2 and prints
 * the best-of-N wall clock for each.
 *
 * Usage: bun run vela/benchmarks/run.ts [runs]
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compileSource } from "../src/cli";

const runs = Number(process.argv[2] ?? "5");
const dir = mkdtempSync(join(tmpdir(), "vela-bench-"));

function build(name: string, source: string): string {
  const cPath = join(dir, `${name}.c`);
  const binPath = join(dir, name);
  writeFileSync(cPath, source);
  execFileSync("clang", ["-O2", "-o", binPath, cPath, "-lm"], { stdio: "inherit" });
  return binPath;
}

function best(binPath: string): number {
  let bestMs = Infinity;
  for (let i = 0; i < runs; i += 1) {
    const start = performance.now();
    execFileSync(binPath, [], { stdio: "pipe" });
    bestMs = Math.min(bestMs, performance.now() - start);
  }
  return bestMs;
}

try {
  console.log(`best of ${runs} runs, clang -O2`);
  console.log("benchmark      vela ms       c ms     vela/c");
  for (const file of readdirSync(import.meta.dir)
    .filter((entry) => entry.endsWith(".vela"))
    .sort()) {
    const name = file.replace(/\.vela$/, "");
    const compiled = compileSource(readFileSync(join(import.meta.dir, file), "utf8"));
    if (compiled.code === null) {
      console.error(`${name}: failed to compile`);
      continue;
    }
    const velaBin = build(`vela_${name}`, compiled.code);
    const cBin = build(`c_${name}`, readFileSync(join(import.meta.dir, `${name}.c`), "utf8"));
    const velaMs = best(velaBin);
    const cMs = best(cBin);
    console.log(
      `${name.padEnd(12)} ${velaMs.toFixed(3).padStart(9)} ${cMs.toFixed(3).padStart(9)} ${(velaMs / cMs).toFixed(2).padStart(9)}`,
    );
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
