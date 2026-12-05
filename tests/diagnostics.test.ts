import { describe, expect, test } from "bun:test";
import { diagnostic, error, formatDiagnostic } from "../src/diagnostics";

describe("formatDiagnostic", () => {
  test("includes file, line and column when known", () => {
    const d = error("unexpected token ';'", { line: 12, column: 5 }, "src/main.vela");
    expect(formatDiagnostic(d)).toBe("src/main.vela:12:5: error: unexpected token ';'");
  });

  test("drops the file when it is unknown", () => {
    const d = error("unterminated string", { line: 3, column: 1 });
    expect(formatDiagnostic(d)).toBe("3:1: error: unterminated string");
  });

  test("drops the location when no span is known", () => {
    const d = error("no source file given");
    expect(formatDiagnostic(d)).toBe("error: no source file given");
  });

  test("keeps warnings and notes distinct from errors", () => {
    const warning = diagnostic("warning", "unused variable 'x'", { line: 1, column: 7 }, "a.vela");
    const note = diagnostic("note", "declared here", { line: 1, column: 1 });
    expect(formatDiagnostic(warning)).toBe("a.vela:1:7: warning: unused variable 'x'");
    expect(formatDiagnostic(note)).toBe("1:1: note: declared here");
  });
});

describe("diagnostic", () => {
  test("omits optional fields instead of setting them to undefined", () => {
    const d = diagnostic("error", "boom");
    expect(Object.keys(d).sort()).toEqual(["message", "severity"]);
    expect(d.span).toBeUndefined();
    expect(d.file).toBeUndefined();
  });

  test("error() is a shorthand for an error severity diagnostic", () => {
    expect(error("boom").severity).toBe("error");
  });
});
