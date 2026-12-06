import { readFileSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import type { Program, Statement } from "./ast";
import type { Diagnostic } from "./diagnostics";
import { diagnostic } from "./diagnostics";
import { entryFile } from "./packages";
import { parse } from "./parser";

export interface LinkedProgram {
  program: Program;
  diagnostics: Diagnostic[];
  /** Canonical paths of the loaded modules, dependencies first. */
  modules: string[];
}

export interface LinkOptions {
  /** Package name -> package directory, used for bare import specifiers. */
  packages?: ReadonlyMap<string, string>;
}

/** Top-level names a module makes available to importers. */
export function exportedNames(program: Program): Set<string> {
  const names = new Set<string>();
  for (const statement of program.statements) {
    if (
      statement.kind === "let" ||
      statement.kind === "fn" ||
      statement.kind === "interface" ||
      statement.kind === "enum" ||
      statement.kind === "typeAlias"
    ) {
      names.add(statement.name);
    }
  }
  return names;
}

/**
 * Loads `entry` and its imports, validates imported names, and flattens the
 * modules into one program in dependency order. Imports are resolved
 * relative to the importing file.
 */
export function linkFile(entry: string, options: LinkOptions = {}): LinkedProgram {
  const diagnostics: Diagnostic[] = [];
  const statements: Statement[] = [];
  const modules: string[] = [];
  const exportsByModule = new Map<string, Set<string>>();
  const visited = new Set<string>();
  const visiting: string[] = [];

  const resolveImport = (importer: string, source: string): string | null => {
    if (source.startsWith(".") || source.startsWith("/")) {
      return resolve(dirname(importer), source);
    }
    const root = options.packages?.get(source);
    return root ? entryFile(root) : null;
  };

  const visit = (path: string): void => {
    const canonical = resolve(path);
    if (visited.has(canonical)) return;
    const cycle = visiting.indexOf(canonical);
    if (cycle !== -1) {
      const chain = [...visiting.slice(cycle), canonical].map((p) => basename(p)).join(" -> ");
      diagnostics.push(diagnostic("error", `circular import: ${chain}`));
      return;
    }

    let sourceText: string;
    try {
      sourceText = readFileSync(canonical, "utf8");
    } catch {
      diagnostics.push(diagnostic("error", `cannot read module '${path}'`));
      return;
    }
    const parsed = parse(sourceText);
    for (const d of parsed.diagnostics) diagnostics.push({ ...d, file: canonical });
    exportsByModule.set(canonical, exportedNames(parsed.program));

    visiting.push(canonical);
    for (const statement of parsed.program.statements) {
      if (statement.kind !== "import") continue;
      const target = resolveImport(canonical, statement.source);
      if (target === null) {
        diagnostics.push(
          diagnostic(
            "error",
            `unknown package '${statement.source}'`,
            statement.span,
            canonical,
          ),
        );
        continue;
      }
      visit(target);
    }
    visiting.pop();

    for (const statement of parsed.program.statements) {
      if (statement.kind !== "import") continue;
      const target = resolveImport(canonical, statement.source);
      if (target === null) continue; // already reported
      const exports = exportsByModule.get(target);
      if (!exports) continue; // unreadable or cyclic target already reported
      for (const name of statement.names) {
        if (!exports.has(name)) {
          diagnostics.push(
            diagnostic(
              "error",
              `module '${statement.source}' has no export named '${name}'`,
              statement.span,
              canonical,
            ),
          );
        }
      }
    }

    visited.add(canonical);
    modules.push(canonical);
    for (const statement of parsed.program.statements) {
      if (statement.kind === "import") continue;
      statements.push(statement);
    }
  };

  visit(entry);
  return {
    program: {
      kind: "program",
      statements,
      span: { line: 1, column: 1, offset: 0, length: 0 },
    },
    diagnostics,
    modules,
  };
}
