import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Diagnostic } from "./diagnostics";
import { diagnostic } from "./diagnostics";

export const MANIFEST_FILE = "vela.toml";
export const LOCKFILE = "vela.lock";
export const MODULES_DIR = "vela_modules";

export interface Dependency {
  name: string;
  path?: string;
  git?: string;
  tag?: string;
}

export interface Manifest {
  name: string;
  version: string;
  entry: string;
  dependencies: Dependency[];
}

export interface LockedPackage {
  name: string;
  source: string;
  version: string;
}

export interface Lockfile {
  version: number;
  packages: LockedPackage[];
}

function parseStringValue(raw: string): string | null {
  if (raw.length < 2 || !raw.startsWith('"') || !raw.endsWith('"')) return null;
  const inner = raw.slice(1, -1);
  try {
    return JSON.parse(`"${inner}"`) as string;
  } catch {
    return inner;
  }
}

/**
 * Parses the subset of TOML Vela manifests use:
 *
 *   [package]
 *   name = "app"
 *   version = "0.1.0"
 *   entry = "main.vela"          # optional, defaults to lib.vela
 *
 *   [dependencies]
 *   math = { path = "../math" }
 *   util = { git = "https://…", tag = "v1" }
 */
export function parseManifest(source: string): {
  manifest: Manifest | null;
  diagnostics: Diagnostic[];
} {
  const diagnostics: Diagnostic[] = [];
  const manifest: Manifest = {
    name: "",
    version: "0.0.0",
    entry: "lib.vela",
    dependencies: [],
  };
  let section = "";

  source.split("\n").forEach((raw, index) => {
    const line = raw.replace(/#.*$/, "").trim();
    if (line === "") return;
    const span = { line: index + 1, column: 1 };

    if (line.startsWith("[") && line.endsWith("]")) {
      section = line.slice(1, -1).trim();
      if (section !== "package" && section !== "dependencies") {
        diagnostics.push(diagnostic("error", `unknown section '[${section}]'`, span));
      }
      return;
    }

    const eq = line.indexOf("=");
    if (eq === -1) {
      diagnostics.push(diagnostic("error", `expected 'key = value', got '${line}'`, span));
      return;
    }
    const key = line.slice(0, eq).trim();
    const rawValue = line.slice(eq + 1).trim();

    if (section === "package") {
      const value = parseStringValue(rawValue);
      if (value === null) {
        diagnostics.push(diagnostic("error", `expected a string for 'package.${key}'`, span));
        return;
      }
      if (key === "name") manifest.name = value;
      else if (key === "version") manifest.version = value;
      else if (key === "entry") manifest.entry = value;
      else diagnostics.push(diagnostic("error", `unknown package key '${key}'`, span));
      return;
    }

    if (section === "dependencies") {
      if (!rawValue.startsWith("{")) {
        const value = parseStringValue(rawValue);
        if (value === null) {
          diagnostics.push(diagnostic("error", `expected a table or path for '${key}'`, span));
          return;
        }
        manifest.dependencies.push({ name: key, path: value });
        return;
      }
      const inner = rawValue.slice(1, rawValue.lastIndexOf("}"));
      const table = new Map<string, string>();
      for (const part of inner.split(",")) {
        const [rawKey, ...rest] = part.split("=");
        if (!rawKey || rest.length === 0) continue;
        const value = parseStringValue(rest.join("=").trim());
        if (value === null) {
          diagnostics.push(diagnostic("error", `expected a string for '${key}.${rawKey.trim()}'`, span));
          continue;
        }
        table.set(rawKey.trim(), value);
      }
      const dependency: Dependency = { name: key };
      const path = table.get("path");
      const git = table.get("git");
      const tag = table.get("tag");
      if (path) dependency.path = path;
      if (git) dependency.git = git;
      if (tag) dependency.tag = tag;
      if (!path && !git) {
        diagnostics.push(diagnostic("error", `dependency '${key}' needs a 'path' or 'git' source`, span));
      }
      if (path && git) {
        diagnostics.push(diagnostic("error", `dependency '${key}' cannot have both 'path' and 'git'`, span));
      }
      manifest.dependencies.push(dependency);
      return;
    }

    diagnostics.push(diagnostic("error", `key '${key}' outside of a section`, span));
  });

  if (!manifest.name) {
    diagnostics.push(diagnostic("error", "manifest needs a [package] name", { line: 1, column: 1 }));
  }
  return { manifest: diagnostics.length > 0 ? null : manifest, diagnostics };
}

export function readManifest(dir: string): Manifest | null {
  const path = join(dir, MANIFEST_FILE);
  if (!existsSync(path)) return null;
  return parseManifest(readFileSync(path, "utf8")).manifest;
}

export function readLockfile(dir: string): Lockfile | null {
  const path = join(dir, LOCKFILE);
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, "utf8")) as Lockfile;
  } catch {
    return null;
  }
}

/** The module entry file of a package directory. */
export function entryFile(root: string): string {
  const manifest = readManifest(root);
  return resolve(root, manifest?.entry ?? "lib.vela");
}

export interface InstallResult {
  diagnostics: Diagnostic[];
  locked: LockedPackage[];
}

/** Resolves dependencies and writes the lockfile. */
export function install(dir: string): InstallResult {
  const diagnostics: Diagnostic[] = [];
  const manifest = readManifest(dir);
  if (!manifest) {
    return {
      diagnostics: [diagnostic("error", `no ${MANIFEST_FILE} in '${dir}'`)],
      locked: [],
    };
  }

  const locked: LockedPackage[] = [];
  for (const dependency of manifest.dependencies) {
    if (dependency.path) {
      const dependencyDir = resolve(dir, dependency.path);
      if (!existsSync(join(dependencyDir, MANIFEST_FILE))) {
        diagnostics.push(
          diagnostic(
            "error",
            `dependency '${dependency.name}' has no ${MANIFEST_FILE} at '${dependencyDir}'`,
          ),
        );
        continue;
      }
      const dependencyManifest = readManifest(dependencyDir);
      locked.push({
        name: dependency.name,
        source: `path:${dependency.path}`,
        version: dependencyManifest?.version ?? "0.0.0",
      });
      continue;
    }
    if (dependency.git) {
      const modulesDir = join(dir, MODULES_DIR);
      const target = join(modulesDir, dependency.name);
      mkdirSync(modulesDir, { recursive: true });
      if (!existsSync(target)) {
        const args = ["clone", "--depth", "1"];
        if (dependency.tag) args.push("--branch", dependency.tag);
        args.push(dependency.git, target);
        try {
          execFileSync("git", args, { stdio: "pipe" });
        } catch {
          diagnostics.push(
            diagnostic(
              "error",
              `failed to fetch '${dependency.name}' from '${dependency.git}'`,
            ),
          );
          continue;
        }
      }
      const dependencyManifest = readManifest(target);
      locked.push({
        name: dependency.name,
        source: `git:${dependency.git}${dependency.tag ? `#${dependency.tag}` : ""}`,
        version: dependencyManifest?.version ?? "0.0.0",
      });
    }
  }

  if (diagnostics.length === 0) {
    const lockfile: Lockfile = { version: 1, packages: locked };
    writeFileSync(join(dir, LOCKFILE), `${JSON.stringify(lockfile, null, 2)}\n`);
  }
  return { diagnostics, locked };
}

/** Package name -> directory, from the lockfile or the manifest. */
export function packageRoots(dir: string): Map<string, string> {
  const roots = new Map<string, string>();
  const lockfile = readLockfile(dir);
  if (lockfile) {
    for (const pkg of lockfile.packages) {
      if (pkg.source.startsWith("path:")) {
        roots.set(pkg.name, resolve(dir, pkg.source.slice("path:".length)));
      } else if (pkg.source.startsWith("git:")) {
        roots.set(pkg.name, join(dir, MODULES_DIR, pkg.name));
      }
    }
    return roots;
  }
  const manifest = readManifest(dir);
  for (const dependency of manifest?.dependencies ?? []) {
    if (dependency.path) roots.set(dependency.name, resolve(dir, dependency.path));
    else if (dependency.git) roots.set(dependency.name, join(dir, MODULES_DIR, dependency.name));
  }
  return roots;
}
