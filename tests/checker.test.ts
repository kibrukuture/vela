import { describe, expect, test } from "bun:test";
import { Checker } from "../src/checker";
import { parse } from "../src/parser";
import type { Diagnostic } from "../src/diagnostics";

/** Parses and checks a snippet; every snippet must also be syntactically valid. */
function check(source: string): Diagnostic[] {
  const parsed = parse(source);
  expect(parsed.diagnostics).toEqual([]);
  return new Checker().check(parsed.program).diagnostics;
}

function messages(source: string): string[] {
  return check(source).map((d) => d.message);
}

describe("checker accepts well-typed programs", () => {
  test("interfaces, functions, calls, arrows, control flow", () => {
    const source = `
      interface Point { x: number; y: number }
      fn area(p: Point): number { return p.x * p.y; }
      fn square(n: number): number { return n * n; }
      fn fact(n: number): number { if (n <= 1) { return 1; } return n * fact(n - 1); }
      let a: number = square(3);
      let b = square(a);
      const flag: bool = a > 0;
      let msg = "ok";
      let f = (x: number): number => x + 1;
      let g = f(1);
      if (flag) { msg = "yes"; }
      while (a > 0) { a = a - 1; }
    `;
    expect(check(source)).toEqual([]);
  });

  test("inferred return types feed callers", () => {
    expect(check("fn one() { return 1; } let n: number = one();")).toEqual([]);
  });

  test("shadowing in an inner scope is allowed", () => {
    expect(check("let x = 1; { let x = 2; }")).toEqual([]);
  });
});

describe("checker declarations and scopes", () => {
  test("type mismatch on the initializer", () => {
    const diagnostics = check('let x: number = "hi";');
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]?.message).toBe("type mismatch: expected 'number', got 'string'");
    expect(diagnostics[0]?.span?.line).toBe(1);
    expect(diagnostics[0]?.span?.column).toBeGreaterThan(1);
  });

  test("unknown names", () => {
    expect(messages("let y = z;")).toEqual(["unknown name 'z'"]);
  });

  test("duplicate declarations in one scope", () => {
    expect(messages("let x = 1; let x = 2;")).toEqual(["'x' is already declared in this scope"]);
  });

  test("a block scope does not leak", () => {
    expect(messages("{ let x = 1; } x;")).toEqual(["unknown name 'x'"]);
  });

  test("unknown type names", () => {
    expect(messages("let x: Foo = 1;")).toEqual(["unknown type 'Foo'"]);
  });

  test("let needs a type or an initializer", () => {
    expect(messages("let x;")).toEqual(["variable 'x' needs a type annotation or an initializer"]);
  });

  test("const must be initialized", () => {
    expect(messages("const x: number;")).toEqual(["const 'x' must be initialized"]);
  });

  test("duplicate interface and field names", () => {
    expect(messages("interface P { x: number } interface P { y: number }")).toEqual([
      "'P' is already declared in this scope",
    ]);
    expect(messages("interface P { x: number; x: string }")).toEqual([
      "duplicate field 'x' in 'P'",
    ]);
  });

  test("duplicate parameters", () => {
    expect(messages("fn f(a: number, a: number): void { }")).toEqual([
      "parameter 'a' is already declared",
    ]);
  });
});

describe("checker mutability", () => {
  test("assignment to a mutable variable is fine", () => {
    expect(check("let x = 1; x = 2;")).toEqual([]);
  });

  test("assignment to a const is rejected", () => {
    expect(messages("const x = 1; x = 2;")).toEqual(["cannot assign to immutable 'x'"]);
  });

  test("assignment checks the value type", () => {
    expect(messages('let x = 1; x = "s";')).toEqual([
      "type mismatch: expected 'number', got 'string'",
    ]);
  });

  test("only variables can be assigned", () => {
    expect(messages("1 = 2;")).toEqual(["left side of assignment must be a variable"]);
  });
});

describe("checker functions and calls", () => {
  test("calling a non-function", () => {
    expect(messages("let x = 1; x();")).toEqual(["cannot call a value of type 'number'"]);
  });

  test("wrong argument count", () => {
    expect(messages("fn f(a: number): number { return a; } f();")).toEqual([
      "expected 1 argument(s), got 0",
    ]);
  });

  test("wrong argument type", () => {
    expect(messages('fn f(a: number): number { return a; } f("s");')).toEqual([
      "argument 1: expected 'number', got 'string'",
    ]);
  });

  test("return type mismatch", () => {
    expect(messages('fn f(): number { return "x"; }')).toEqual([
      "return type mismatch: expected 'number', got 'string'",
    ]);
  });

  test("missing return value", () => {
    expect(messages("fn f(): number { return; }")).toEqual([
      "expected a return value of type 'number'",
    ]);
    expect(check("fn f(): void { return; }")).toEqual([]);
  });

  test("inconsistent inferred return types", () => {
    expect(messages('fn f() { return 1; return "s"; }')).toEqual([
      "inconsistent return types: 'number' and 'string'",
    ]);
  });

  test("return outside a function", () => {
    expect(messages("return 1;")).toEqual(["return outside of a function"]);
  });
});

describe("checker expressions", () => {
  test("if condition must be bool", () => {
    expect(messages("if (1) { }")).toEqual(["expected 'if' condition to be 'bool', got 'number'"]);
  });

  test("while condition must be bool", () => {
    expect(messages('while ("x") { }')).toEqual([
      "expected 'while' condition to be 'bool', got 'string'",
    ]);
  });

  test("arithmetic requires numbers", () => {
    expect(messages('1 + "a";')).toEqual([
      "operator '+' expects two 'number's or two 'string's, got 'number' and 'string'",
    ]);
  });

  test("interface field access", () => {
    expect(check("interface P { x: number } fn g(p: P): number { return p.x; }")).toEqual([]);
    expect(messages("interface P { x: number } fn g(p: P): number { return p.y; }")).toEqual([
      "type 'P' has no field 'y'",
    ]);
  });

  test("arrow parameters require annotations", () => {
    expect(messages("let f = (x) => x;")).toEqual(["parameter 'x' needs a type annotation"]);
  });

  test("reference types", () => {
    expect(check("fn f(p: &number): void { } let x = 1; f(&x);")).toEqual([]);
    expect(messages("fn f(p: number): void { } let x = 1; f(&x);")).toEqual([
      "argument 1: expected 'number', got '&number'",
    ]);
  });

  test("string concatenation is typed", () => {
    expect(check('let s = "a" + "b";')).toEqual([]);
    expect(messages('let s = "a" + 1;')).toEqual([
      "operator '+' expects two 'number's or two 'string's, got 'string' and 'number'",
    ]);
  });

  test("string methods are typed", () => {
    expect(
      check(
        'let s: string = "x"; let a = s.trim(); let b = s.contains("x"); let c = s.split(","); let d = c.join("-"); let e = s.slice(0, 1); let f = s.toUpper(); let g = s.parseInt();',
      ),
    ).toEqual([]);
    expect(messages('let s = "x"; let n: number = s.trim();')).toEqual([
      "type mismatch: expected 'number', got 'string'",
    ]);
    expect(messages('let s = "x"; s.nope();')).toEqual(["'string' has no member 'nope'"]);
  });

  test("thread builtins are typed", () => {
    expect(check("fn worker(): void { } let h = thread.spawn(worker); thread.join(h);")).toEqual([]);
    expect(messages("thread.spawn(1);")).toEqual([
      "argument 1: expected '() -> void', got 'number'",
    ]);
    expect(messages("thread.join(1);")).toEqual(["argument 1: expected 'Thread', got 'number'"]);
    expect(messages("fn worker(x: number): void { } thread.spawn(worker);")).toEqual([
      "argument 1: expected '() -> void', got '(number) -> void'",
    ]);
  });

  test("mutex builtins are typed", () => {
    expect(check("let m = mutex(); m.lock(); m.unlock();")).toEqual([]);
    expect(messages("let m = mutex(); m.foo();")).toEqual(["'Mutex' has no member 'foo'"]);
    expect(messages("mutex(1);")).toEqual(["mutex expects 0 arguments, got 1"]);
    expect(messages("let m = mutex(); m.lock(1);")).toEqual(["expected 0 argument(s), got 1"]);
  });

  test("arc builtins are typed", () => {
    expect(
      check("let a = arc(1); let b = a.clone(); let n: number = b.get(); b.drop(); a.drop();"),
    ).toEqual([]);
    expect(messages("arc();")).toEqual(["arc expects 1 argument, got 0"]);
    expect(messages("let a = arc(1); a.nope();")).toEqual(["'Arc' has no member 'nope'"]);
    expect(messages("let s: string = arc(1).get();")).toEqual([
      "type mismatch: expected 'string', got 'number'",
    ]);
  });

  test("channel builtins are typed", () => {
    expect(
      check("let ch: Channel<number> = channel(); ch.send(1); let n: number = ch.receive();"),
    ).toEqual([]);
    expect(messages('let ch: Channel<number> = channel(); ch.send("s");')).toEqual([
      "argument 1: expected 'number', got 'string'",
    ]);
    expect(messages("let ch: Channel<number> = channel(); let s: string = ch.receive();")).toEqual([
      "type mismatch: expected 'string', got 'number'",
    ]);
    expect(messages("let ch: Channel<number> = channel(); ch.foo();")).toEqual([
      "'Channel' has no member 'foo'",
    ]);
    expect(messages("let ch: Channel<number> = channel(); ch.send();")).toEqual([
      "expected 1 argument(s), got 0",
    ]);
  });

  test("map and set builtins are typed", () => {
    expect(
      check(
        'let m: Map<string, number> = map(); m.insert("a", 1); let v: number = m.get("a"); let has = m.contains("a"); m.remove("a"); let n = m.length(); let s: Set<number> = set(); s.insert(1); let c = s.contains(1); s.remove(1); let l = s.length();',
      ),
    ).toEqual([]);
    expect(messages('let m: Map<string, number> = map(); m.insert("a", "b");')).toEqual([
      "argument 2: expected 'number', got 'string'",
    ]);
    expect(messages("let m: Map<string, number> = map(); m.nope();")).toEqual([
      "'Map' has no member 'nope'",
    ]);
    expect(messages('let s: Set<number> = set(); s.insert("x");')).toEqual([
      "argument 1: expected 'number', got 'string'",
    ]);
    expect(messages("let m: Map<number, number, number> = map();")).toEqual([
      "type 'Map' expects 2 type argument(s), got 3",
    ]);
    expect(messages("interface Point { x: number } let m: Map<Point, number> = map();")).toEqual([
      "'Map' keys must be number, bool or string",
    ]);
  });

  test("vec builtins are typed", () => {
    expect(
      check(
        "let v: Vec<number> = vec(); v.push(1); v.set(0, 2); let n: number = v.get(0); let len = v.length();",
      ),
    ).toEqual([]);
    expect(
      check(
        'let v: Vec<number> = vec(); v.push(1); v.reverse(); let has = v.contains(1); let at = v.indexOf(1); let part: Vec<number> = v.slice(0, 1); let any = v.some((n: number): bool => n > 0); let all = v.every((n: number): bool => n > 0);',
      ),
    ).toEqual([]);
    expect(
      messages("interface P { x: number } let v: Vec<P> = vec(); v.contains(P { x: 1 });"),
    ).toEqual(["'contains' needs a number, bool or string element"]);
    expect(messages('let v: Vec<number> = vec(); v.push("s");')).toEqual([
      "argument 1: expected 'number', got 'string'",
    ]);
    expect(messages("let v: Vec<number> = vec(); let s: string = v.get(0);")).toEqual([
      "type mismatch: expected 'string', got 'number'",
    ]);
    expect(messages("let v: Vec<number> = vec(); v.nope();")).toEqual([
      "'Vec' has no member 'nope'",
    ]);
    expect(messages("let v: Vec<number, string> = vec();")).toEqual([
      "type 'Vec' expects 1 type argument(s), got 2",
    ]);
  });

  test("io builtins are typed", () => {
    expect(
      check(
        'let s = readFile("x"); let b = exists("x"); let ok = writeFile("x", s); let line = readLine(); eprint("e");',
      ),
    ).toEqual([]);
    expect(
      check(
        'let n = stringLength("abc"); let i = find("abc", "b"); let s = substring("abc", 1, 2); let t = trim(" a "); let v = parseNumber("1");',
      ),
    ).toEqual([]);
    expect(
      check(
        "let m = abs(-1); let s = sqrt(4); let p = pow(2, 3); let r = random(); let lo = min(1, 2); let hi = max(1, 2); let f = floor(1.5); let c = ceil(1.5); let ro = round(1.5);",
      ),
    ).toEqual([]);
    expect(messages('writeFile("x", 1);')).toEqual(["argument 2: expected 'string', got 'number'"]);
    expect(messages("readFile();")).toEqual(["expected 1 argument(s), got 0"]);
  });

  test("process and time builtins are typed", () => {
    expect(check("let t = now(); sleep(1); let n = argCount(); let a = args(0); exit(0);")).toEqual(
      [],
    );
    expect(messages('sleep("x");')).toEqual(["argument 1: expected 'number', got 'string'"]);
    expect(messages("args();")).toEqual(["expected 1 argument(s), got 0"]);
  });

  test("net builtins are typed", () => {
    expect(
      check(
        'let s = listen(1234); let c = connect(1234); let a = accept(s); send(c, "x"); let m = receive(a); close(c); close(a); close(s);',
      ),
    ).toEqual([]);
    expect(messages('send(1, "x");')).toEqual(["argument 1: expected 'Socket', got 'number'"]);
  });

  test("interface literals", () => {
    expect(
      check('interface P { x: number } let p = P { x: 1 }; fn f(p: P): number { return p.x; } f(p);'),
    ).toEqual([]);
    expect(messages('interface P { x: number } let p = P { x: "s" };')).toEqual([
      "field 'x': expected 'number', got 'string'",
    ]);
    expect(messages("interface P { x: number } let p = P { };")).toEqual([
      "missing field 'x' in 'P'",
    ]);
    expect(messages("let p = P { x: 1 };")).toEqual(["unknown interface 'P'"]);
  });

  test("print is a builtin taking one value", () => {
    expect(check('print(1); print("a"); print(true);')).toEqual([]);
    expect(messages("print(1, 2);")).toEqual(["print expects 1 argument, got 2"]);
  });

  test("match requires compatible arm types", () => {
    expect(check('fn f(n: number): string { return match n { 0 => "zero", _ => "many" }; }')).toEqual(
      [],
    );
    expect(messages('fn f(n: number): number { return match n { 0 => 1, _ => "s" }; }')).toEqual([
      "match arms have incompatible types: 'number' and 'string'",
    ]);
  });

  test("for-of loops type the element", () => {
    expect(
      check("let numbers: Vec<number> = vec(); for (let x of numbers) { let n: number = x; }"),
    ).toEqual([]);
    expect(check('let words: Set<string> = set(); for (let word of words) { let s: string = word; }')).toEqual(
      [],
    );
    expect(
      check('let scores: Map<string, number> = map(); for (let key of scores) { let s: string = key; }'),
    ).toEqual([]);
    expect(messages("for (let x of 1) { }")).toEqual(["cannot iterate over 'number'"]);
    expect(messages("let numbers: Vec<number> = vec(); for (let x of numbers) { let s: string = x; }")).toEqual(
      ["type mismatch: expected 'string', got 'number'"],
    );
  });

  test("for loop variables are scoped to the loop", () => {
    expect(
      check("let total = 0; for (let i = 0; i < 3; i = i + 1) { total = total + i; }"),
    ).toEqual([]);
    expect(messages("for (let i = 0; i < 3; i = i + 1) { } let x = i;")).toEqual([
      "unknown name 'i'",
    ]);
  });

  test("match must be exhaustive", () => {
    expect(messages("fn f(n: number): number { return match n { 0 => 1 }; }")).toEqual([
      "match is not exhaustive: add a wildcard arm",
    ]);
    expect(check("fn f(b: bool): number { return match b { true => 1, false => 0 }; }")).toEqual([]);
  });

  test("match patterns must fit the value and be unique", () => {
    expect(messages('fn f(s: string): number { return match s { 0 => 1, _ => 0 }; }')).toEqual([
      "pattern '0' cannot match value of type 'string'",
    ]);
    expect(
      messages("fn f(n: number): number { return match n { 0 => 1, 0 => 2, _ => 3 }; }"),
    ).toEqual(["duplicate pattern '0'"]);
  });
});
