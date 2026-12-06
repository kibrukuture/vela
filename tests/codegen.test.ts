import { describe, expect, test } from "bun:test";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir as systemTmpdir } from "node:os";
import { join } from "node:path";
import { Checker } from "../src/checker";
import { generateC } from "../src/codegen";
import { PRELUDE_SOURCE } from "../src/prelude";
import { parse } from "../src/parser";

/** Compiles a Vela program with clang -O2 and returns its stdout. */
function compileAndRun(source: string): string {
  const parsed = parse(source);
  expect(parsed.diagnostics).toEqual([]);
  const checker = new Checker();
  expect(checker.check(parsed.program).diagnostics).toEqual([]);
  const generated = generateC(parsed.program, checker.types);
  expect(generated.diagnostics).toEqual([]);

  const dir = mkdtempSync(join(systemTmpdir(), "vela-codegen-"));
  try {
    const cPath = join(dir, "main.c");
    const binPath = join(dir, "main");
    writeFileSync(cPath, generated.code);
    execFileSync("clang", ["-O2", "-o", binPath, cPath, "-lm"], { stdio: "pipe" });
    return execFileSync(binPath, [], { encoding: "utf8" });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("C codegen", () => {
  test("arithmetic with function calls", () => {
    const source = `
      fn add(a: number, b: number): number { return a + b; }
      print(add(2, 3) * 2);
    `;
    expect(compileAndRun(source)).toBe("10\n");
  });

  test("control flow and recursion", () => {
    const source = `
      fn fib(n: number): number {
        if (n <= 1) { return n; }
        return fib(n - 1) + fib(n - 2);
      }
      print(fib(10));
    `;
    expect(compileAndRun(source)).toBe("55\n");
  });

  test("mutable variables and while loops", () => {
    const source = `
      let i = 0;
      let total = 0;
      while (i < 5) { total = total + i; i = i + 1; }
      print(total);
    `;
    expect(compileAndRun(source)).toBe("10\n");
  });

  test("strings, booleans and comparisons", () => {
    const source = `
      let s = "hi";
      print(s);
      print(true);
      print(1 < 2);
      print("a" == "a");
    `;
    expect(compileAndRun(source)).toBe("hi\ntrue\ntrue\ntrue\n");
  });

  test("interfaces become structs", () => {
    const source = `
      interface Point { x: number; y: number }
      fn dist2(p: Point): number { return p.x * p.x + p.y * p.y; }
      let p = Point { x: 3, y: 4 };
      print(dist2(p));
    `;
    expect(compileAndRun(source)).toBe("25\n");
  });

  test("references become pointers", () => {
    const source = `
      fn peek(value: &number): number { return 0; }
      let n = 1;
      peek(&n);
      print(n);
    `;
    expect(compileAndRun(source)).toBe("1\n");
  });

  test("generic functions are monomorphized per instantiation", () => {
    const source = `
      fn id<T>(x: T): T { return x; }
      print(id(1));
      print(id("a"));
      print(id(true));
    `;
    expect(compileAndRun(source)).toBe("1\na\ntrue\n");
  });

  test("generic interfaces are monomorphized per instantiation", () => {
    const source = `
      interface Box<T> { value: T }
      let a = Box { value: 1 };
      let s = Box { value: "x" };
      print(a.value);
      print(s.value);
    `;
    expect(compileAndRun(source)).toBe("1\nx\n");
  });

  test("generic functions calling generic functions", () => {
    const source = `
      interface Box<T> { value: T }
      fn wrap<T>(value: T): Box<T> { return Box { value: value }; }
      let b: Box<string> = wrap("hi");
      print(b.value);
    `;
    expect(compileAndRun(source)).toBe("hi\n");
  });

  test("generic functions over interfaces", () => {
    const source = `
      interface Box<T> { value: T }
      fn unbox<T>(b: Box<T>): T { return b.value; }
      let b = Box { value: 42 };
      print(unbox(b));
    `;
    expect(compileAndRun(source)).toBe("42\n");
  });

  test("nested generic structs are ordered and compile", () => {
    const source = `
      interface Inner<T> { value: T }
      interface Outer<T> { inner: Inner<T> }
      fn total(o: Outer<number>): number { return o.inner.value; }
      let o = Outer { inner: Inner { value: 3 } };
      print(total(o));
    `;
    expect(compileAndRun(source)).toBe("3\n");
  });

  test("match lowers to if/else chains", () => {
    const source = `
      fn describe(n: number): string {
        return match n {
          0 => "zero",
          1 => "one",
          _ => "many",
        };
      }
      print(describe(0));
      print(describe(1));
      print(describe(5));
    `;
    expect(compileAndRun(source)).toBe("zero\none\nmany\n");
  });

  test("match with block arms in statement position", () => {
    const source = `
      let n = 2;
      match n {
        0 => { print("zero"); },
        _ => { print("other"); },
      }
    `;
    expect(compileAndRun(source)).toBe("other\n");
  });

  test("match on bool is exhaustive without a wildcard", () => {
    const source = `
      fn label(b: bool): string { return match b { true => "yes", false => "no" }; }
      print(label(true));
      print(label(false));
    `;
    expect(compileAndRun(source)).toBe("yes\nno\n");
  });

  test("match on strings compares contents", () => {
    const source = `
      fn name(s: string): number { return match s { "a" => 1, _ => 0 }; }
      print(name("a"));
      print(name("b"));
    `;
    expect(compileAndRun(source)).toBe("1\n0\n");
  });

  test("enums become tagged unions", () => {
    const source = `
      enum Option<T> { Some(T), None }
      fn unwrap(o: Option<number>): number {
        return match o {
          Some(value) => value,
          None => 0,
        };
      }
      print(unwrap(Some(42)));
      print(unwrap(None));
    `;
    expect(compileAndRun(source)).toBe("42\n0\n");
  });

  test("enum payloads keep their types", () => {
    const source = `
      enum Value { Num(number), Text(string) }
      fn describe(v: Value): string {
        return match v {
          Num(n) => "number",
          Text(t) => t,
        };
      }
      print(describe(Num(1)));
      print(describe(Text("hi")));
    `;
    expect(compileAndRun(source)).toBe("number\nhi\n");
  });

  test("generic enums are monomorphized per instantiation", () => {
    const source = `
      enum Option<T> { Some(T), None }
      fn show(o: Option<string>): string { return match o { Some(s) => s, None => "none" }; }
      fn count(o: Option<number>): number { return match o { Some(n) => n, None => 0 }; }
      print(show(Some("x")));
      print(count(Some(7)));
    `;
    expect(compileAndRun(source)).toBe("x\n7\n");
  });

  test("enums can hold other enums", () => {
    const source = `
      enum Inner<T> { Value(T), Empty }
      enum Outer<T> { Wrapped(Inner<T>), Nothing }
      fn deep(o: Outer<number>): number {
        return match o {
          Wrapped(inner) => match inner { Value(n) => n, Empty => -1 },
          Nothing => 0,
        };
      }
      print(deep(Wrapped(Value(5))));
    `;
    expect(compileAndRun(source)).toBe("5\n");
  });

  test("threads run and join", () => {
    const source = `
      fn worker(): void { print("worker"); }
      let handle = thread.spawn(worker);
      thread.join(handle);
      print("done");
    `;
    expect(compileAndRun(source)).toBe("worker\ndone\n");
  });

  test("threads run concurrently against shared globals", () => {
    const source = `
      let one = 0;
      let two = 0;
      fn setOne(): void { one = 1; }
      fn setTwo(): void { two = 2; }
      let a = thread.spawn(setOne);
      let b = thread.spawn(setTwo);
      thread.join(a);
      thread.join(b);
      print(one + two);
    `;
    expect(compileAndRun(source)).toBe("3\n");
  });

  test("mutexes guard shared state", () => {
    const source = `
      let counter = 0;
      let m = mutex();
      fn bump(): void {
        m.lock();
        counter = counter + 1;
        m.unlock();
      }
      let a = thread.spawn(bump);
      let b = thread.spawn(bump);
      thread.join(a);
      thread.join(b);
      print(counter);
    `;
    expect(compileAndRun(source)).toBe("2\n");
  });

  test("arc shares values across clones", () => {
    const source = `
      let shared = arc(41);
      let copy = shared.clone();
      print(shared.get() + 1);
      copy.drop();
      shared.drop();
    `;
    expect(compileAndRun(source)).toBe("42\n");
  });

  test("arc is shared across threads", () => {
    const source = `
      let shared = arc("hello");
      fn reader(): void { print(shared.get()); }
      let t = thread.spawn(reader);
      thread.join(t);
      shared.drop();
    `;
    expect(compileAndRun(source)).toBe("hello\n");
  });

  test("channels pass values between threads", () => {
    const source = `
      let ch: Channel<number> = channel();
      fn producer(): void { ch.send(42); ch.send(7); }
      fn consumer(): void { let a = ch.receive(); let b = ch.receive(); print(a); print(b); }
      let p = thread.spawn(producer);
      let c = thread.spawn(consumer);
      thread.join(p);
      thread.join(c);
    `;
    expect(compileAndRun(source)).toBe("42\n7\n");
  });

  test("channels buffer one value", () => {
    const source = `
      let ch: Channel<string> = channel();
      ch.send("ping");
      print(ch.receive());
    `;
    expect(compileAndRun(source)).toBe("ping\n");
  });

  test("files can be written, read and checked", () => {
    const dir = mkdtempSync(join(systemTmpdir(), "vela-fs-"));
    try {
      const path = join(dir, "note.txt");
      const literal = JSON.stringify(path);
      const source = `
        let ok = writeFile(${literal}, "hello file");
        print(ok);
        print(exists(${literal}));
        print(readFile(${literal}));
      `;
      expect(compileAndRun(source)).toBe("true\ntrue\nhello file\n");
      expect(readFileSync(path, "utf8")).toBe("hello file");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("stdin lines and stderr are wired up", () => {
    const source = `
      let line = readLine();
      print(line);
      write("tail");
      flush();
      print(readAll());
      ewrite("warn: ");
      eprint("oops");
    `;
    const parsed = parse(source);
    expect(parsed.diagnostics).toEqual([]);
    const checker = new Checker();
    expect(checker.check(parsed.program).diagnostics).toEqual([]);
    const generated = generateC(parsed.program, checker.types);
    expect(generated.diagnostics).toEqual([]);
    const dir = mkdtempSync(join(systemTmpdir(), "vela-io-"));
    try {
      const cPath = join(dir, "main.c");
      const binPath = join(dir, "main");
      writeFileSync(cPath, generated.code);
      execFileSync("clang", ["-O2", "-o", binPath, cPath, "-lm"], { stdio: "pipe" });
      const result = spawnSync(binPath, [], {
        encoding: "utf8",
        input: "from stdin\nrest here",
      });
      expect(result.stdout).toBe("from stdin\ntailrest here\n");
      expect(result.stderr).toBe("warn: oops\n");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("time builtins advance across a sleep", () => {
    const source = `
      let start = now();
      sleep(5);
      let elapsed = now() - start;
      print(elapsed > 0);
    `;
    expect(compileAndRun(source)).toBe("true\n");
  });

  test("program arguments and exit codes", () => {
    const source = `
      print(argCount());
      print(args(1));
      exit(3);
    `;
    const parsed = parse(source);
    expect(parsed.diagnostics).toEqual([]);
    const checker = new Checker();
    expect(checker.check(parsed.program).diagnostics).toEqual([]);
    const generated = generateC(parsed.program, checker.types);
    expect(generated.diagnostics).toEqual([]);
    const dir = mkdtempSync(join(systemTmpdir(), "vela-args-"));
    try {
      const cPath = join(dir, "main.c");
      const binPath = join(dir, "main");
      writeFileSync(cPath, generated.code);
      execFileSync("clang", ["-O2", "-o", binPath, cPath, "-lm"], { stdio: "pipe" });
      const result = spawnSync(binPath, ["world"], { encoding: "utf8" });
      expect(result.stdout).toBe("2\nworld\n");
      expect(result.status).toBe(3);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("tcp loopback send and receive", () => {
    const port = 20000 + Math.floor(Math.random() * 20000);
    const source = `
      let server = listen(${port});
      let client = connect(${port});
      let conn = accept(server);
      send(client, "ping");
      print(receive(conn));
      close(client);
      close(conn);
      close(server);
    `;
    expect(compileAndRun(source)).toBe("ping\n");
  });

  test("for-of loops", () => {
    const source = `
      let numbers: Vec<number> = vec();
      numbers.push(1);
      numbers.push(2);
      numbers.push(3);
      let total = 0;
      for (let x of numbers) { total = total + x; }
      print(total);

      let words: Set<string> = set();
      words.insert("a");
      words.insert("b");
      let joined = "";
      for (let word of words) { joined = joined + word; }
      print(joined);

      let scores: Map<string, number> = map();
      scores.insert("a", 1);
      scores.insert("b", 2);
      let keys = "";
      for (let key of scores) { keys = keys + key; }
      print(keys);
    `;
    expect(compileAndRun(source)).toBe("6\nab\nab\n");
  });

  test("for loops", () => {
    const source = `
      let total = 0;
      for (let i = 0; i < 4; i = i + 1) { total = total + i; }
      print(total);
      fn firstOver(limit: number): number {
        for (let i = 0; ; i = i + 1) {
          if (i > limit) { return i; }
        }
      }
      print(firstOver(3));
    `;
    expect(compileAndRun(source)).toBe("6\n4\n");
  });

  test("path and time helpers", () => {
    const source = `
      ${PRELUDE_SOURCE}
      print(pathJoin("/tmp", "file.txt"));
      print(pathJoin("/tmp/", "file.txt"));
      print(pathJoin("", "file.txt"));
      print(pathDirname("/tmp/vela/main.vela"));
      print(pathDirname("/main.vela"));
      print(pathBasename("/tmp/vela/main.vela"));
      print(pathExtname("/tmp/vela/main.vela"));
      print(pathExtname("/tmp/vela/archive.tar.gz"));
      print(pathExtname("/tmp/vela/.bashrc"));
      print(lastIndexOf("a/b/c", "/"));
      print(formatElapsed(3723000));
    `;
    expect(compileAndRun(source)).toBe(
      "/tmp/file.txt\n/tmp/file.txt\nfile.txt\n/tmp/vela\n/\nmain.vela\n.vela\n.gz\n\n3\n01:02:03\n",
    );
  });

  test("panic aborts with a source location", () => {
    const source = `fn boom(): number { panic("boom"); return 0; }\nprint(boom());`;
    const parsed = parse(source);
    expect(parsed.diagnostics).toEqual([]);
    const checker = new Checker();
    expect(checker.check(parsed.program).diagnostics).toEqual([]);
    const generated = generateC(parsed.program, checker.types, "test.vela");
    expect(generated.diagnostics).toEqual([]);
    const dir = mkdtempSync(join(systemTmpdir(), "vela-panic-"));
    try {
      const cPath = join(dir, "main.c");
      const binPath = join(dir, "main");
      writeFileSync(cPath, generated.code);
      execFileSync("clang", ["-O2", "-o", binPath, cPath, "-lm"], { stdio: "pipe" });
      const result = spawnSync(binPath, [], { encoding: "utf8" });
      expect(result.status).toBe(101);
      expect(result.stderr).toContain("panic: boom (test.vela:1:");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("error helpers", () => {
    const source = `
      ${PRELUDE_SOURCE}
      let failure: Result<number, string> = Err("bad");
      let mapped = failure.mapErr((message: string): number => stringLength(message));
      print(match mapped { Ok(v) => v, Err(length) => length });
      let good: Result<number, string> = Ok(7);
      print(good.okOr(0));
      let missing: Option<number> = None;
      let converted = missing.okOr("missing value");
      print(match converted { Ok(v) => v, Err(message) => stringLength(message) });
      let present: Option<number> = Some(5);
      print(match present.okOr("x") { Ok(v) => v, Err(m) => -1 });
      let problem = newError("broken");
      print(problem.message);
      print(problem.cause);
      let wrapped = newErrorWithCause("outer", "inner");
      print(wrapped.cause);
    `;
    expect(compileAndRun(source)).toBe("3\n7\n13\n5\nbroken\n\ninner\n");
  });

  test("regular expressions", () => {
    const source = `
      let digits = compileRegex("[0-9]+");
      print(regexMatches(digits, "abc123"));
      print(regexMatches(digits, "abc"));
      print(regexFind(digits, "order 42 shipped"));
      print(regexReplace(digits, "a1 b22 c333", "#"));
      let words = compileRegex("[a-z]+");
      print(regexReplace(words, "hello world", "X"));
      let broken = compileRegex("[");
      print(regexValid(broken));
      print(regexMatches(broken, "anything"));
    `;
    expect(compileAndRun(source)).toBe("true\nfalse\n42\na# b# c#\nX X\nfalse\nfalse\n");
  });

  test("environment variables can be read and written", () => {
    const source = `
      print(setEnv("VELA_TEST_VALUE", "hello"));
      print(getenv("VELA_TEST_VALUE"));
      flush();
      setEnv("VELA_TEST_VALUE", "second");
      let process = spawn("printf %s $VELA_TEST_VALUE");
      wait(process);
      print("");
    `;
    expect(compileAndRun(source)).toBe("true\nhello\nsecond\n");
  });

  test("file helpers", () => {
    const source = `
      let dir = "/tmp/vela-files-" + sha256(randomBytes(4));
      print(mkdir(dir));
      writeFile(dir + "/a.txt", "one");
      print(append(dir + "/a.txt", " two"));
      print(readFile(dir + "/a.txt"));
      print(rename(dir + "/a.txt", dir + "/b.txt"));
      print(exists(dir + "/a.txt"));
      print(exists(dir + "/b.txt"));
      print(statExists(stat(dir)));
      print(statIsDir(stat(dir)));
      print(statSize(stat(dir + "/b.txt")));
      print(remove(dir + "/b.txt"));
      print(exists(dir + "/b.txt"));
      print(statExists(stat(dir + "/b.txt")));
    `;
    expect(compileAndRun(source)).toBe(
      "true\ntrue\none two\ntrue\nfalse\ntrue\ntrue\ntrue\n7\ntrue\nfalse\nfalse\n",
    );
  });

  test("sha256 and randomBytes", () => {
    const source = `
      print(sha256(""));
      print(sha256("abc"));
      print(sha256("abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq"));
      print(stringLength(sha256("anything")));
      print(stringLength(randomBytes(8)));
      print(randomBytes(4) != randomBytes(4));
      print(randomBytes(0) == "");
    `;
    expect(compileAndRun(source)).toBe(
      "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855\n" +
        "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad\n" +
        "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1\n" +
        "64\n16\ntrue\ntrue\n",
    );
  });

  test("math helpers", () => {
    const source = `
      print(abs(-3));
      print(min(2, 5));
      print(max(2, 5));
      print(floor(3.7));
      print(ceil(3.2));
      print(round(2.5));
      print(sqrt(16));
      print(pow(2, 10));
      let r = random();
      print(r >= 0 && r <= 1);
    `;
    expect(compileAndRun(source)).toBe("3\n2\n5\n3\n4\n3\n4\n1024\ntrue\n");
  });

  test("json parse and stringify", () => {
    const source = `
      let value = parseJson("{\\"name\\":\\"vela\\",\\"count\\":42,\\"ok\\":true,\\"items\\":[1,2,null],\\"nested\\":{\\"deep\\":\\"yes\\"}}");
      print(jsonKind(value));
      print(jsonLength(value));
      print(jsonString(jsonGet(value, "name")));
      print(jsonNumber(jsonGet(value, "count")));
      print(jsonBool(jsonGet(value, "ok")));
      print(jsonLength(jsonGet(value, "items")));
      print(jsonNumber(jsonAt(jsonGet(value, "items"), 1)));
      print(jsonKind(jsonAt(jsonGet(value, "items"), 2)));
      print(jsonString(jsonGet(jsonGet(value, "nested"), "deep")));
      print(stringifyJson(value));

      let text = parseJson("\\"hello\\"");
      print(jsonKind(text));
      print(jsonString(text));

      let flag = parseJson("false");
      print(jsonKind(flag));
      print(jsonBool(flag));

      print(jsonKind(parseJson("null")));
      print(jsonKind(parseJson("{bad")));

      let object = jsonObjectValue();
      jsonInsert(object, "a", jsonNumberValue(1));
      jsonInsert(object, "b", jsonText("two"));
      print(stringifyJson(object));

      let array = jsonArrayValue();
      jsonAppend(array, jsonBoolValue(true));
      jsonAppend(array, jsonNullValue());
      print(stringifyJson(array));
    `;
    expect(compileAndRun(source)).toBe(
      'object\n5\nvela\n42\ntrue\n3\n2\nnull\nyes\n{"name":"vela","count":42,"ok":true,"items":[1,2,null],"nested":{"deep":"yes"}}\nstring\nhello\nbool\nfalse\nnull\nerror\n{"a":1,"b":"two"}\n[true,null]\n',
    );
  });

  test("vec extras", () => {
    const source = `
      let numbers: Vec<number> = vec();
      numbers.push(3);
      numbers.push(1);
      numbers.push(2);
      print(numbers.contains(1));
      print(numbers.contains(9));
      print(numbers.indexOf(2));
      print(numbers.indexOf(9));
      let head: Vec<number> = numbers.slice(0, 2);
      print(head.length());
      print(head.get(0));
      numbers.reverse();
      print(numbers.get(0));
      print(numbers.some((n: number): bool => n > 2));
      print(numbers.every((n: number): bool => n > 0));
      print(numbers.every((n: number): bool => n > 1));
    `;
    expect(compileAndRun(source)).toBe(
      "true\nfalse\n2\n-1\n2\n3\n2\ntrue\ntrue\nfalse\n",
    );
  });

  test("string methods", () => {
    const source = `
      let text = "  Hello World  ";
      print(text.trim());
      print(text.trim().contains("World"));
      print(text.trim().startsWith("Hello"));
      print(text.trim().endsWith("World"));
      print(text.replace("World", "Vela"));
      print(text.slice(2, 7));
      print(text.toUpper());
      print(text.toLower().trim());
      print("42".parseInt() + 1);
      print("3.5".parseFloat() + 0.5);
      let words: Vec<string> = "a,b,c".split(",");
      print(words.length());
      print(words.join("-"));
    `;
    expect(compileAndRun(source)).toBe(
      "Hello World\ntrue\ntrue\ntrue\n  Hello Vela  \nHello\n  HELLO WORLD  \nhello world\n43\n4\n3\na-b-c\n",
    );
  });

  test("Option and Result combinators", () => {
    const source = `
      enum Option<T> { Some(T), None }
      enum Result<T, E> { Ok(T), Err(E) }
      let some: Option<number> = Some(2);
      let doubled = some.map((n: number): number => n * 2);
      print(match doubled { Some(v) => v, None => -1 });
      let none: Option<number> = None;
      print(match none.map((n: number): number => n * 2) { Some(v) => v, None => -1 });
      print(some.unwrapOr(9));
      print(none.unwrapOr(9));
      let ok: Result<number, string> = Ok(2);
      print(ok.isOk());
      print(ok.isErr());
      print(ok.unwrapOr(0));
      let chained = ok.andThen((n: number): Result<number, string> => Ok(n + 1));
      print(match chained { Ok(v) => v, Err(e) => -1 });
      let err: Result<number, string> = Err("boom");
      print(err.isErr());
      print(err.unwrapOr(7));
    `;
    expect(compileAndRun(source)).toBe("4\n-1\n2\n9\ntrue\nfalse\n2\n3\ntrue\n7\n");
  });

  test("vec helpers take function values", () => {
    const source = `
      let numbers: Vec<number> = vec();
      numbers.push(3);
      numbers.push(1);
      numbers.push(2);
      let doubled: Vec<number> = numbers.map((n: number): number => n * 2);
      print(doubled.get(0) + doubled.get(1) + doubled.get(2));
      let evens: Vec<number> = numbers.filter((n: number): bool => n % 2 == 0);
      print(evens.length());
      let total: number = numbers.reduce(0, (acc: number, n: number): number => acc + n);
      print(total);
      let found: number = numbers.find((n: number): bool => n == 2);
      print(found);
      numbers.sort((a: number, b: number): number => a - b);
      print(numbers.get(0));
      print(numbers.get(2));
    `;
    expect(compileAndRun(source)).toBe("12\n1\n6\n2\n1\n3\n");
  });

  test("map and set collections", () => {
    const source = `
      let scores: Map<string, number> = map();
      scores.insert("a", 1);
      scores.insert("b", 2);
      scores.insert("a", 3);
      print(scores.length());
      print(scores.get("a"));
      print(scores.contains("b"));
      scores.remove("b");
      print(scores.contains("b"));
      print(scores.get("missing"));
      let seen: Set<number> = set();
      seen.insert(1);
      seen.insert(1);
      seen.insert(2);
      print(seen.length());
      print(seen.contains(2));
      seen.remove(1);
      print(seen.contains(1));
    `;
    expect(compileAndRun(source)).toBe("2\n3\ntrue\nfalse\n0\n2\ntrue\nfalse\n");
  });

  test("vec collections", () => {
    const source = `
      let numbers: Vec<number> = vec();
      numbers.push(1);
      numbers.push(2);
      numbers.push(3);
      print(numbers.length());
      print(numbers.get(0) + numbers.get(2));
      numbers.set(1, 20);
      print(numbers.get(1));
      let names: Vec<string> = vec();
      names.push("vela");
      print(names.get(0));
      let extra: Vec<number> = vec();
      extra.push(10);
      extra.push(20);
      extra.push(30);
      extra.removeAt(1);
      print(extra.length());
      print(extra.get(1));
    `;
    expect(compileAndRun(source)).toBe("3\n4\n20\nvela\n2\n30\n");
  });

  test("string builtins", () => {
    const source = `
      let text = "  hello world  ";
      let trimmed = trim(text);
      print(stringLength(trimmed));
      print(find(trimmed, "world"));
      print(substring(trimmed, 0, 5));
      print(parseNumber("42") + 1);
      print(lowercase("VeLa"));
    `;
    expect(compileAndRun(source)).toBe("11\n6\nhello\n43\nvela\n");
  });

  test("string concatenation and number formatting", () => {
    const source = `
      let name = "vela";
      let n = 42;
      print("hello, " + name);
      print("n=" + toString(n));
    `;
    expect(compileAndRun(source)).toBe("hello, vela\nn=42\n");
  });

  test("readDir lists directory entries", () => {
    const dir = mkdtempSync(join(systemTmpdir(), "vela-readdir-"));
    try {
      writeFileSync(join(dir, "a.txt"), "");
      writeFileSync(join(dir, "b.txt"), "");
      mkdirSync(join(dir, "nested"));
      writeFileSync(join(dir, "nested", "inner.txt"), "");
      const literal = JSON.stringify(dir);
      const source = `
        let entries: Vec<string> = readDir(${literal});
        print(entries.length());
        let found = 0;
        let i = 0;
        while (i < entries.length()) {
          if (find(entries.get(i), "a.txt") >= 0) { found = 1; }
          i = i + 1;
        }
        print(found);
        print(readDir(${literal} + "/nested").length());
        print(readDir("/definitely/not/here").length());
        print(isDir(${literal}));
        print(isDir(${literal} + "/a.txt"));
      `;
      expect(compileAndRun(source)).toBe("3\n1\n1\n0\ntrue\nfalse\n");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("division is floating point", () => {
    expect(compileAndRun("print(1 / 2);\nprint(3 / 2);")).toBe("0.5\n1.5\n");
  });
});
