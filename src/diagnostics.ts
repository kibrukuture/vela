/** Severity levels a Vela diagnostic can carry. */
export type Severity = "error" | "warning" | "note";

/** A location in a source file. Lines and columns are 1-based. */
export interface Span {
  line: number;
  column: number;
  /** 0-based offset from the start of the source, when known. */
  offset?: number;
  /** Number of characters the span covers, when known. */
  length?: number;
}

/** A compiler message tied to a source location. */
export interface Diagnostic {
  severity: Severity;
  message: string;
  /** Source file the diagnostic refers to, when known. */
  file?: string;
  /** Position in the source file, when known. */
  span?: Span;
}

/** Builds a diagnostic, keeping optional fields absent instead of undefined. */
export function diagnostic(
  severity: Severity,
  message: string,
  span?: Span,
  file?: string,
): Diagnostic {
  const result: Diagnostic = { severity, message };
  if (span) result.span = span;
  if (file) result.file = file;
  return result;
}

/** Convenience constructor for an error diagnostic. */
export function error(message: string, span?: Span, file?: string): Diagnostic {
  return diagnostic("error", message, span, file);
}

/**
 * Renders a diagnostic as `file:line:column: severity: message`,
 * dropping the parts that are unknown.
 */
export function formatDiagnostic(d: Diagnostic): string {
  const parts: string[] = [];
  if (d.file) parts.push(d.file);
  if (d.span) parts.push(String(d.span.line), String(d.span.column));
  const location = parts.length > 0 ? `${parts.join(":")}: ` : "";
  return `${location}${d.severity}: ${d.message}`;
}
