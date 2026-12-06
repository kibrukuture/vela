import { describe, expect, test } from "bun:test";
import { Checker } from "../src/checker";
import type { Diagnostic } from "../src/diagnostics";
import { parse } from "../src/parser";

function parseClean(source: string) {
  const result = parse(source);
  expect(result.diagnostics).toEqual([]);
  return result.program;
}

function check(source: string): Diagnostic[] {
  const result = parse(source);
  expect(result.diagnostics).toEqual([]);
  return new Checker().check(result.program).diagnostics;
}

function messages(source: string): string[] {
  return check(source).map((d) => d.message);
}

describe("enum syntax", () => {
  test("unit variants", () => {
    const statement = parseClean("enum Color { Red, Green, Blue }").statements[0];
    if (statement?.kind !== "enum") throw new Error("expected enum");
    expect(statement.name).toBe("Color");
    expect(statement.variants.map((v) => v.name)).toEqual(["Red", "Green", "Blue"]);
    expect(statement.variants[0]?.payload).toBeUndefined();
  });

  test("generic payload variants", () => {
    const statement = parseClean("enum Option<T> { Some(T), None }").statements[0];
    if (statement?.kind !== "enum") throw new Error("expected enum");
    expect(statement.typeParams?.map((p) => p.name)).toEqual(["T"]);
    const payload = statement.variants[0]?.payload;
    if (payload?.kind !== "named") throw new Error("expected named payload");
    expect(payload.name).toBe("T");
    expect(statement.variants[1]?.payload).toBeUndefined();
  });

  test("multiple type parameters and a trailing comma", () => {
    const statement = parseClean("enum Result<T, E> { Ok(T), Err(E), }").statements[0];
    if (statement?.kind !== "enum") throw new Error("expected enum");
    expect(statement.typeParams?.map((p) => p.name)).toEqual(["T", "E"]);
    expect(statement.variants.map((v) => v.name)).toEqual(["Ok", "Err"]);
  });

  test("a bad payload type is reported", () => {
    const result = parse("enum E { A(+) }");
    expect(result.diagnostics.length).toBeGreaterThan(0);
    expect(result.diagnostics[0]?.message).toBe("expected a type");
  });

  test("an unclosed enum is reported", () => {
    const result = parse("enum E { A");
    expect(result.diagnostics.some((d) => d.message === "expected '}' to close enum")).toBe(true);
  });
});

describe("enum checking", () => {
  test("enum types can be used in annotations", () => {
    expect(check("enum Option<T> { Some(T), None } let x: Option<number> = None;")).toEqual([]);
  });

  test("payload constructors infer type arguments", () => {
    expect(check("enum Option<T> { Some(T), None } let x: Option<number> = Some(1);")).toEqual([]);
  });

  test("multi-parameter constructors leave other parameters open", () => {
    expect(
      check("enum Result<T, E> { Ok(T), Err(E) } let r: Result<number, string> = Ok(1);"),
    ).toEqual([]);
  });

  test("wrong type argument counts", () => {
    expect(messages("enum Option<T> { Some(T), None } let x: Option<number, string>;")).toEqual([
      "type 'Option' expects 1 type argument(s), got 2",
    ]);
    expect(messages("enum Option<T> { Some(T), None } let x: Option;")).toEqual([
      "type 'Option' expects 1 type argument(s), got 0",
    ]);
  });

  test("duplicate variants and enums", () => {
    expect(messages("enum E { A, A }")).toEqual(["duplicate variant 'A' in 'E'"]);
    expect(messages("enum E { A } enum E { B }")).toEqual([
      "'E' is already declared in this scope",
    ]);
    expect(messages("interface A { x: number } enum A { B }")).toEqual([
      "'A' is already declared in this scope",
    ]);
  });

  test("variant constructors share the value namespace", () => {
    expect(messages("fn Some(x: number): number { return x; } enum Option<T> { Some(T), None }")).toContain(
      "'Some' is already declared in this scope",
    );
  });

  test("unknown payload types", () => {
    expect(messages("enum E { A(Foo) }")).toEqual(["unknown type 'Foo'"]);
  });

  test("interfaces and enums can reference each other regardless of order", () => {
    expect(
      check("interface Holder { value: Option<number> } enum Option<T> { Some(T), None }"),
    ).toEqual([]);
    expect(check("enum Wrapper { Item(Point) } interface Point { x: number }")).toEqual([]);
  });

  test("constructor arity is checked", () => {
    expect(messages("enum E { A } A(1);")).toEqual(["variant 'A' takes no payload"]);
    expect(messages("enum E { A(number) } A();")).toEqual([
      "variant 'A' expects 1 payload value, got 0",
    ]);
  });

  test("match variant patterns bind payloads", () => {
    expect(
      check(
        "enum Option<T> { Some(T), None } fn f(o: Option<number>): number { return match o { Some(v) => v, None => 0 }; }",
      ),
    ).toEqual([]);
    expect(
      messages(
        "enum Option<T> { Some(T), None } fn f(o: Option<number>): number { return match o { Some(v) => v, Missing => 0 }; }",
      ),
    ).toContain("enum 'Option' has no variant 'Missing'");
    expect(messages("enum E { A } fn f(e: E): number { return match e { A(x) => 0 }; }")).toContain(
      "variant 'A' has no payload to bind",
    );
  });

  test("enum matches must cover every variant", () => {
    expect(messages("enum E { A, B } fn f(e: E): number { return match e { A => 1 }; }")).toEqual([
      "match is not exhaustive: add a wildcard arm",
    ]);
    expect(
      messages("enum E { A, B } fn f(e: E): number { return match e { A => 1, B => 2 }; }"),
    ).toEqual([]);
  });

  test("duplicate variant patterns", () => {
    expect(
      messages("enum E { A } fn f(e: E): number { return match e { A => 1, A => 2 }; }"),
    ).toContain("duplicate pattern 'A'");
  });
});
