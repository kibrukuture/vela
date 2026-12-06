/**
 * Source of the prelude that every compiled program gets.
 *
 * It is parsed separately and prepended as AST statements by the CLI
 * pipeline, so spans in the user's source are never shifted.
 */
export const PRELUDE_SOURCE = `
enum Option<T> { Some(T), None }
enum Result<T, E> { Ok(T), Err(E) }

interface Error {
  message: string;
  cause?: string;
}

fn newError(message: string): Error {
  return Error { message: message };
}

fn newErrorWithCause(message: string, cause: string): Error {
  return Error { message: message, cause: cause };
}

fn lastIndexOf(text: string, needle: string): number {
  let last = -1;
  let offset = 0;
  let index = find(text, needle);
  while (index >= 0) {
    last = offset + index;
    offset = last + 1;
    index = find(substring(text, offset, stringLength(text) - offset), needle);
  }
  return last;
}

fn pathJoin(base: string, name: string): string {
  let separator = "/";
  if (base == "") {
    separator = "";
  }
  if (substring(base, stringLength(base) - 1, 1) == "/") {
    separator = "";
  }
  return base + separator + name;
}

fn pathDirname(path: string): string {
  let last = -1;
  let offset = 0;
  let index = find(path, "/");
  while (index >= 0) {
    last = offset + index;
    offset = last + 1;
    index = find(substring(path, offset, stringLength(path) - offset), "/");
  }
  if (last < 0) { return "."; }
  if (last == 0) { return "/"; }
  return substring(path, 0, last);
}

fn pathBasename(path: string): string {
  let last = -1;
  let offset = 0;
  let index = find(path, "/");
  while (index >= 0) {
    last = offset + index;
    offset = last + 1;
    index = find(substring(path, offset, stringLength(path) - offset), "/");
  }
  return substring(path, last + 1, stringLength(path) - last - 1);
}

fn pathExtname(path: string): string {
  let lastSlash = -1;
  let offset = 0;
  let index = find(path, "/");
  while (index >= 0) {
    lastSlash = offset + index;
    offset = lastSlash + 1;
    index = find(substring(path, offset, stringLength(path) - offset), "/");
  }
  let name = substring(path, lastSlash + 1, stringLength(path) - lastSlash - 1);
  let lastDot = -1;
  offset = 0;
  index = find(name, ".");
  while (index >= 0) {
    lastDot = offset + index;
    offset = lastDot + 1;
    index = find(substring(name, offset, stringLength(name) - offset), ".");
  }
  if (lastDot <= 0) { return ""; }
  return substring(name, lastDot, stringLength(name) - lastDot);
}

fn timePad2(value: number): string {
  if (value < 10) { return "0" + toString(value); }
  return toString(value);
}

// Elapsed milliseconds as HH:MM:SS.
fn formatElapsed(ms: number): string {
  let seconds = floor(ms / 1000);
  let minutes = floor(seconds / 60);
  let hours = floor(minutes / 60);
  return timePad2(hours % 24) + ":" + timePad2(minutes % 60) + ":" + timePad2(seconds % 60);
}
`;
