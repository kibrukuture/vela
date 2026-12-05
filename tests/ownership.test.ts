import { describe, expect, test } from "bun:test";
import { Checker } from "../src/checker";
import { OwnershipChecker } from "../src/ownership";
import { parse } from "../src/parser";
import type { Diagnostic } from "../src/diagnostics";

/** Parses, type-checks and ownership-checks a snippet that must be otherwise valid. */
function own(source: string): Diagnostic[] {
  const parsed = parse(source);
  expect(parsed.diagnostics).toEqual([]);
  const checker = new Checker();
  expect(checker.check(parsed.program).diagnostics).toEqual([]);
  return new OwnershipChecker(checker.types).check(parsed.program).diagnostics;
}

function messages(source: string): string[] {
  return own(source).map((d) => d.message);
}

describe("ownership moves", () => {
  test("a value can be moved once", () => {
    expect(own('let s = "a"; let t = s;')).toEqual([]);
  });

  test("use after move is rejected", () => {
    expect(messages('let s = "a"; let t = s; let u = s;')).toEqual(["use of moved value 's'"]);
  });

  test("double move inside one call", () => {
    expect(messages('fn f(a: string, b: string): void { } let s = "a"; f(s, s);')).toEqual([
      "use of moved value 's'",
    ]);
  });

  test("copy types can be reused", () => {
    expect(own("let n = 1; let a = n; let b = n;")).toEqual([]);
  });

  test("assignment reinitializes a moved variable", () => {
    expect(own('let s = "a"; let t = s; s = "b"; let u = s;')).toEqual([]);
  });

  test("interface values are move-only", () => {
    const source =
      "interface P { x: number } fn take(p: P): void { } fn twice(p: P): void { take(p); take(p); }";
    expect(messages(source)).toEqual(["use of moved value 'p'"]);
  });
});

describe("ownership borrows", () => {
  test("shared borrows are fine", () => {
    expect(own('fn f(a: &string, b: &string): void { } let s = "a"; f(&s, &s);')).toEqual([]);
  });

  test("cannot move while borrowed", () => {
    expect(messages('fn f(a: &string, b: string): void { } let s = "a"; f(&s, s);')).toEqual([
      "cannot move 's' while it is borrowed",
    ]);
  });

  test("cannot borrow a moved value", () => {
    expect(messages('let s = "a"; let t = s; let r = &s;')).toEqual([
      "cannot borrow 's': value was moved",
    ]);
  });

  test("cannot assign while borrowed", () => {
    const source = 'fn id(a: &string): string { return "b"; } let s = "a"; s = id(&s);';
    expect(messages(source)).toEqual(["cannot assign to 's' while it is borrowed"]);
  });

  test("borrows end with the statement", () => {
    expect(own('let s = "a"; let r = &s; let t = s;')).toEqual([]);
  });

  test("references are copy types", () => {
    expect(own("fn f(a: &string): void { } fn g(r: &string): void { f(r); f(r); }")).toEqual([]);
  });

  test("moves inside a function body are tracked", () => {
    expect(messages('fn f(p: string): void { let q = p; let r = &p; }')).toEqual([
      "cannot borrow 'p': value was moved",
    ]);
  });
});

describe("ownership control flow", () => {
  test("a move in one branch is conservatively still moved", () => {
    expect(messages('let s = "a"; if (true) { let t = s; } let u = s;')).toEqual([
      "use of moved value 's'",
    ]);
  });

  test("branches are checked independently", () => {
    expect(own('let s = "a"; if (true) { let t = s; } else { let u = s; }')).toEqual([]);
  });

  test("moves in a loop body are conservatively kept", () => {
    expect(messages('let s = "a"; while (true) { let t = s; } let u = s;')).toEqual([
      "use of moved value 's'",
    ]);
  });

  test("diagnostics carry line and column", () => {
    const diagnostics = own('let s = "a";\nlet t = s;\nlet u = s;');
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]?.span).toMatchObject({ line: 3, column: 9 });
  });

  test("match arms are checked independently", () => {
    const source =
      'fn f(n: number): void { let s = "a"; match n { 0 => { let t = s; }, _ => { let u = s; } } }';
    expect(own(source)).toEqual([]);
  });

  test("variant bindings are scoped to their arm", () => {
    expect(
      own(
        "enum Option<T> { Some(T), None } fn f(o: Option<number>): number { return match o { Some(v) => v, None => 0 }; }",
      ),
    ).toEqual([]);
  });

  test("payload bindings obey move rules", () => {
    expect(
      messages(
        "enum Box<T> { Has(T), Empty } fn f(b: Box<string>): void { match b { Has(s) => { let t = s; let u = s; }, Empty => { } } }",
      ),
    ).toEqual(["use of moved value 's'"]);
  });

  test("builtin calls do not consume their arguments", () => {
    expect(own('let s = "a"; print(s); print(s);')).toEqual([]);
  });
});
