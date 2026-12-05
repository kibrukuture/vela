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

describe("generic declarations", () => {
  test("type parameters on functions", () => {
    const statement = parseClean("fn id<T>(x: T): T { return x; }").statements[0];
    if (statement?.kind !== "fn") throw new Error("expected fn");
    expect(statement.typeParams?.map((p) => p.name)).toEqual(["T"]);
    const param = statement.params[0]?.typeAnnotation;
    if (param?.kind !== "named") throw new Error("expected named type");
    expect(param.name).toBe("T");
    const returns = statement.returnType;
    if (returns?.kind !== "named") throw new Error("expected named type");
    expect(returns.name).toBe("T");
  });

  test("multiple type parameters", () => {
    const statement = parseClean("fn pair<A, B>(a: A, b: B): A { return a; }").statements[0];
    if (statement?.kind !== "fn") throw new Error("expected fn");
    expect(statement.typeParams?.map((p) => p.name)).toEqual(["A", "B"]);
  });

  test("type parameters on interfaces", () => {
    const statement = parseClean("interface Box<T> { value: T }").statements[0];
    if (statement?.kind !== "interface") throw new Error("expected interface");
    expect(statement.typeParams?.map((p) => p.name)).toEqual(["T"]);
    expect(statement.fields[0]?.typeAnnotation).toMatchObject({ kind: "named", name: "T" });
  });

  test("declarations without type parameters keep them absent", () => {
    const statement = parseClean("fn plain(x: number): number { return x; }").statements[0];
    if (statement?.kind !== "fn") throw new Error("expected fn");
    expect(statement.typeParams).toBeUndefined();
  });
});

describe("generic type arguments", () => {
  test("type arguments in annotations", () => {
    const statement = parseClean("let b: Box<number>;").statements[0];
    if (statement?.kind !== "let") throw new Error("expected let");
    const type = statement.typeAnnotation;
    if (type?.kind !== "named") throw new Error("expected named type");
    expect(type.name).toBe("Box");
    expect(type.args?.map((arg) => (arg.kind === "named" ? arg.name : null))).toEqual(["number"]);
  });

  test("nested type arguments", () => {
    const statement = parseClean("let b: Box<Box<number>>;").statements[0];
    if (statement?.kind !== "let") throw new Error("expected let");
    const type = statement.typeAnnotation;
    if (type?.kind !== "named") throw new Error("expected named type");
    const inner = type.args?.[0];
    if (inner?.kind !== "named") throw new Error("expected named type");
    expect(inner.name).toBe("Box");
    expect(inner.args?.[0]).toMatchObject({ kind: "named", name: "number" });
  });

  test("references to generic types", () => {
    const statement = parseClean("fn f(p: &Box<number>): void { }").statements[0];
    if (statement?.kind !== "fn") throw new Error("expected fn");
    const param = statement.params[0]?.typeAnnotation;
    if (param?.kind !== "reference") throw new Error("expected reference");
    if (param.to.kind !== "named") throw new Error("expected named type");
    expect(param.to.name).toBe("Box");
    expect(param.to.args).toHaveLength(1);
  });

  test("comparisons are still expressions, not type arguments", () => {
    const statement = parseClean("let x = a < b;").statements[0];
    if (statement?.kind !== "let") throw new Error("expected let");
    expect(statement.value?.kind).toBe("binary");
  });
});

describe("generic syntax diagnostics", () => {
  test("an unclosed type parameter list is reported and recovered", () => {
    const result = parse("fn f<T(a: T): T { return a; }");
    expect(result.diagnostics.length).toBeGreaterThan(0);
    expect(result.diagnostics[0]?.message).toBe("expected '>' to close type parameters");
    expect(result.diagnostics[0]?.span).toMatchObject({ line: 1, column: 7 });
  });

  test("an unclosed type argument list is reported", () => {
    const result = parse("let b: Box<number;");
    expect(result.diagnostics.some((d) => d.message === "expected '>' to close type arguments")).toBe(
      true,
    );
  });

  test("an empty type parameter list is reported", () => {
    const result = parse("fn f<>(x: number): void { }");
    expect(result.diagnostics.some((d) => d.message === "expected a type parameter name")).toBe(
      true,
    );
  });
});

describe("generic checking", () => {
  test("instantiates generic functions at call sites", () => {
    expect(
      check('fn id<T>(x: T): T { return x; } let n: number = id(1); let s: string = id("a");'),
    ).toEqual([]);
  });

  test("infers type arguments across parameters", () => {
    expect(check('fn first<A, B>(a: A, b: B): A { return a; } let x: number = first(1, "s");')).toEqual(
      [],
    );
  });

  test("checks generic interface fields through arguments", () => {
    expect(
      check("interface Box<T> { value: T } fn unwrap(b: Box<number>): number { return b.value; }"),
    ).toEqual([]);
  });

  test("infers interface type arguments from literals", () => {
    expect(
      check("interface Box<T> { value: T } let b = Box { value: 1 }; let n: number = b.value;"),
    ).toEqual([]);
  });

  test("keeps instantiations distinct", () => {
    expect(
      messages('interface Box<T> { value: T } fn f(b: Box<number>): void { } let b = Box { value: "s" }; f(b);'),
    ).toEqual(["argument 1: expected 'Box<number>', got 'Box<string>'"]);
  });

  test("rejects wrong type argument counts", () => {
    expect(messages("interface Box<T> { value: T } let b: Box<number, string>;")).toEqual([
      "type 'Box' expects 1 type argument(s), got 2",
    ]);
    expect(messages("interface Box<T> { value: T } let b: Box;")).toEqual([
      "type 'Box' expects 1 type argument(s), got 0",
    ]);
  });

  test("rejects generic bodies that misuse the type parameter", () => {
    expect(messages("fn bad<T>(x: T): number { return x; }")).toEqual([
      "return type mismatch: expected 'number', got 'T'",
    ]);
  });

  test("type parameters cannot take type arguments", () => {
    expect(messages("fn f<T>(x: T<number>): void { }")).toEqual([
      "type parameter 'T' cannot take type arguments",
    ]);
  });

  test("propagates inferred arguments through generic returns", () => {
    expect(
      check(
        'interface Box<T> { value: T } fn wrap<T>(value: T): Box<T> { return Box { value: value }; } let b: Box<string> = wrap("a");',
      ),
    ).toEqual([]);
  });

  test("annotations and literals must agree", () => {
    expect(messages('interface Box<T> { value: T } let b: Box<number> = Box { value: "s" };')).toEqual(
      ["type mismatch: expected 'Box<number>', got 'Box<string>'"],
    );
  });

  test("reports type arguments that cannot be inferred", () => {
    expect(messages("interface Box<T> { value: T } let b = Box { };")).toEqual([
      "cannot infer type argument 'T' for 'Box'",
      "missing field 'value' in 'Box'",
    ]);
  });
});
