import { describe, expect, test } from "bun:test";
import { parse } from "../src/parser";
import type { Expression, Statement } from "../src/ast";

function statements(source: string): Statement[] {
  return parse(source).program.statements;
}

function firstStatement(source: string): Statement {
  const statement = statements(source)[0];
  if (!statement) throw new Error("expected a statement");
  return statement;
}

function firstExpression(source: string): Expression {
  const statement = firstStatement(source);
  if (statement.kind !== "expression") {
    throw new Error(`expected an expression statement, got ${statement.kind}`);
  }
  return statement.expression;
}

describe("parser declarations", () => {
  test("parses an empty program", () => {
    const result = parse("");
    expect(result.diagnostics).toEqual([]);
    expect(result.program.statements).toEqual([]);
    expect(result.program.kind).toBe("program");
  });

  test("parses let and const declarations", () => {
    const parsed = statements('let x: number = 1; const y = "hi";');
    expect(parsed).toHaveLength(2);

    const first = firstStatement('let x: number = 1;');
    if (first.kind !== "let") throw new Error("expected let");
    expect(first.name).toBe("x");
    expect(first.mutable).toBe(true);
    expect(first.typeAnnotation?.kind).toBe("named");
    expect(first.typeAnnotation?.name).toBe("number");
    expect(first.value?.kind).toBe("number");

    const second = parsed[1];
    if (second?.kind !== "let") throw new Error("expected let");
    expect(second.name).toBe("y");
    expect(second.mutable).toBe(false);
    expect(second.typeAnnotation).toBeUndefined();
    expect(second.value?.kind).toBe("string");
  });

  test("allows a declaration without an initializer", () => {
    const statement = firstStatement("let z: bool;");
    if (statement.kind !== "let") throw new Error("expected let");
    expect(statement.value).toBeUndefined();
    expect(statement.typeAnnotation?.name).toBe("bool");
  });

  test("parses functions with typed parameters and a return type", () => {
    const statement = firstStatement("fn add(a: number, b: number): number { return a + b; }");
    if (statement.kind !== "fn") throw new Error("expected fn");
    expect(statement.name).toBe("add");
    expect(statement.params.map((p) => p.name)).toEqual(["a", "b"]);
    expect(statement.params[0]?.typeAnnotation?.name).toBe("number");
    expect(statement.returnType?.name).toBe("number");
    expect(statement.body.statements[0]?.kind).toBe("return");
  });

  test("parses interfaces with fields", () => {
    const statement = firstStatement("interface Point { x: number; y: number }");
    if (statement.kind !== "interface") throw new Error("expected interface");
    expect(statement.name).toBe("Point");
    expect(statement.fields.map((f) => f.name)).toEqual(["x", "y"]);
    expect(statement.fields[1]?.typeAnnotation.name).toBe("number");
  });
});

describe("parser expressions", () => {
  test("parses typed arrow functions", () => {
    const statement = firstStatement("let inc = (x: number): number => x + 1;");
    if (statement.kind !== "let") throw new Error("expected let");
    const arrow = statement.value;
    if (arrow?.kind !== "arrow") throw new Error("expected arrow");
    expect(arrow.params.map((p) => p.name)).toEqual(["x"]);
    expect(arrow.returnType?.name).toBe("number");
    expect(arrow.body.kind).toBe("binary");
  });

  test("parses a single-parameter arrow without parentheses", () => {
    const expression = firstExpression("x => x;");
    if (expression.kind !== "arrow") throw new Error("expected arrow");
    expect(expression.params.map((p) => p.name)).toEqual(["x"]);
    expect(expression.body.kind).toBe("identifier");
  });

  test("parses an arrow with a block body", () => {
    const statement = firstStatement("let f = (x: number) => { return x; };");
    if (statement.kind !== "let") throw new Error("expected let");
    const arrow = statement.value;
    if (arrow?.kind !== "arrow") throw new Error("expected arrow");
    expect(arrow.body.kind).toBe("block");
  });

  test("respects arithmetic precedence", () => {
    const expression = firstExpression("1 + 2 * 3;");
    if (expression.kind !== "binary") throw new Error("expected binary");
    expect(expression.operator).toBe("+");
    expect(expression.left.kind).toBe("number");
    if (expression.right.kind !== "binary") throw new Error("expected binary on the right");
    expect(expression.right.operator).toBe("*");
  });

  test("respects logical precedence", () => {
    const expression = firstExpression("a || b && c;");
    if (expression.kind !== "binary") throw new Error("expected binary");
    expect(expression.operator).toBe("||");
    if (expression.right.kind !== "binary") throw new Error("expected binary on the right");
    expect(expression.right.operator).toBe("&&");
  });

  test("parses unary operators, calls and member access", () => {
    const expression = firstExpression("-f(x).y;");
    if (expression.kind !== "unary") throw new Error("expected unary");
    expect(expression.operator).toBe("-");
    if (expression.operand.kind !== "member") throw new Error("expected member");
    expect(expression.operand.property).toBe("y");
    if (expression.operand.object.kind !== "call") throw new Error("expected call");
    expect(expression.operand.object.args).toHaveLength(1);
  });

  test("parses assignments right-associatively", () => {
    const expression = firstExpression("x = y = 1;");
    if (expression.kind !== "binary") throw new Error("expected binary");
    expect(expression.operator).toBe("=");
    expect(expression.left.kind).toBe("identifier");
    if (expression.right.kind !== "binary") throw new Error("expected nested assignment");
    expect(expression.right.operator).toBe("=");
  });

  test("parses borrow expressions", () => {
    const expression = firstExpression("&x;");
    if (expression.kind !== "unary") throw new Error("expected unary");
    expect(expression.operator).toBe("&");
    expect(expression.operand.kind).toBe("identifier");
  });

  test("parses reference type annotations", () => {
    const statement = firstStatement("fn f(p: &number): void { }");
    if (statement.kind !== "fn") throw new Error("expected fn");
    expect(statement.params[0]?.typeAnnotation?.kind).toBe("reference");
  });

  test("parses interface literals", () => {
    const expression = firstExpression("Point { x: 1, y: 2 };");
    if (expression.kind !== "object") throw new Error("expected object");
    expect(expression.typeName).toBe("Point");
    expect(expression.fields.map((f) => f.name)).toEqual(["x", "y"]);
  });

  test("parses match expressions", () => {
    const expression = firstExpression("match n { 0 => 1, _ => 2 };");
    if (expression.kind !== "match") throw new Error("expected match");
    expect(expression.value.kind).toBe("identifier");
    expect(expression.arms).toHaveLength(2);
    expect(expression.arms[0]?.pattern.kind).toBe("literal");
    expect(expression.arms[1]?.pattern.kind).toBe("wildcard");
  });

  test("parses block arms in match", () => {
    const expression = firstExpression("match n { _ => { print(n); } };");
    if (expression.kind !== "match") throw new Error("expected match");
    expect(expression.arms[0]?.body.kind).toBe("block");
  });

  test("parses variant patterns with bindings", () => {
    const expression = firstExpression("match o { Some(v) => v, None => 0 };");
    if (expression.kind !== "match") throw new Error("expected match");
    expect(expression.arms[0]?.pattern).toMatchObject({
      kind: "variant",
      name: "Some",
      binding: "v",
    });
    expect(expression.arms[1]?.pattern).toMatchObject({ kind: "variant", name: "None" });
  });

  test("desugars for loops to a block with a while", () => {
    const statement = firstStatement("for (let i = 0; i < 3; i = i + 1) { print(i); }");
    if (statement.kind !== "block") throw new Error("expected block");
    expect(statement.statements.map((s) => s.kind)).toEqual(["let", "while"]);
    const loop = statement.statements[1];
    if (loop?.kind !== "while") throw new Error("expected while");
    expect(loop.condition.kind).toBe("binary");
    expect(loop.body.statements.at(-1)?.kind).toBe("expression");
  });

  test("parses for-of loops", () => {
    const statement = firstStatement("for (let x of numbers) { print(x); }");
    if (statement.kind !== "forEach") throw new Error("expected forEach");
    expect(statement.name).toBe("x");
    expect(statement.iterable.kind).toBe("identifier");
    expect(statement.body.statements).toHaveLength(1);
  });

  test("match statements need no trailing semicolon", () => {
    const result = parse("match n { _ => 1 } let x = 2;");
    expect(result.diagnostics).toEqual([]);
    expect(result.program.statements).toHaveLength(2);
  });
});

describe("parser control flow", () => {
  test("parses if / else if / else", () => {
    const statement = firstStatement("if (x > 0) { return 1; } else if (x < 0) { return -1; } else { return 0; }");
    if (statement.kind !== "if") throw new Error("expected if");
    expect(statement.thenBranch.kind).toBe("block");
    if (statement.elseBranch?.kind !== "if") throw new Error("expected else-if");
    expect(statement.elseBranch.elseBranch?.kind).toBe("block");
  });

  test("parses while loops", () => {
    const statement = firstStatement("while (i < 10) { i = i + 1; }");
    if (statement.kind !== "while") throw new Error("expected while");
    expect(statement.condition.kind).toBe("binary");
    expect(statement.body.statements).toHaveLength(1);
  });
});

describe("parser diagnostics and recovery", () => {
  test("recovers from a bad declaration and parses the next statement", () => {
    const result = parse("let = 5; let y = 2;");
    expect(result.diagnostics.length).toBeGreaterThan(0);
    expect(result.program.statements).toHaveLength(2);
    const second = result.program.statements[1];
    if (second?.kind !== "let") throw new Error("expected let");
    expect(second.name).toBe("y");
    expect(second.value?.kind).toBe("number");
    for (const d of result.diagnostics) {
      expect(d.span?.line).toBeGreaterThanOrEqual(1);
      expect(d.span?.column).toBeGreaterThanOrEqual(1);
    }
  });

  test("reports a missing semicolon with a position", () => {
    const result = parse("let x = 1 let y = 2;");
    expect(result.diagnostics).toHaveLength(1);
    expect(result.diagnostics[0]?.message).toBe("expected ';' after statement");
    expect(result.diagnostics[0]?.span).toMatchObject({ line: 1, column: 11 });
    expect(result.program.statements).toHaveLength(2);
  });

  test("reports an unclosed block", () => {
    const result = parse("fn f() { let x = 1;");
    expect(result.diagnostics.some((d) => d.message === "expected '}' to close block")).toBe(true);
  });

  test("reports an unexpected token instead of crashing", () => {
    const result = parse("let x = @;");
    expect(result.diagnostics.length).toBeGreaterThan(0);
    expect(result.program.statements).toHaveLength(1);
  });

  test("spans point back into the source", () => {
    const source = "let answer = 42;";
    const statement = firstStatement(source);
    const { offset = 0, length = 0 } = statement.span;
    expect(source.slice(offset, offset + length)).toBe(source);
  });
});
