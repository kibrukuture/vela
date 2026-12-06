# Vela language guide

Vela is a statically typed, compiled language. Its syntax borrows from
TypeScript, but its semantics are Rust-like: no `any`, no dynamic objects, no
garbage collector, and move/borrow ownership of non-Copy values. Programs
compile to C and are built with `clang -O2`.

```vela
interface Point { x: number; y: number }

fn dist2(p: Point): number {
  return p.x * p.x + p.y * p.y;
}

let origin = Point { x: 3, y: 4 };
print(dist2(origin));
```

## Types

| Type | Meaning | C representation |
| --- | --- | --- |
| `number` | IEEE double | `double` |
| `string` | immutable text | `const char *` |
| `bool` | `true`/`false` | `bool` |
| `void` | no value | `void` |
| `&T` | borrowed reference | `T *` |
| `Interface` | struct of named fields | monomorphized `struct` |
| `enum` | tagged union | tag + payload `union` |
| `Vec<T>`, `Map<K, V>`, `Set<T>`, `Arc<T>`, `Channel<T>`, `Mutex`, `Thread`, `Socket` | runtime collections and handles | C structs / handles |

There is no implicit conversion between these types, and no `any`. Every
binding, parameter, argument and return is checked.

Type aliases, literal types and unions are also supported:

```vela
type Mode = "read" | "write";
type Numbers = Vec<number>;

fn describe(mode: Mode): number {
  return match mode { "read" => 1, "write" => 2 };
}
```

`match` narrows a union inside each arm and must be exhaustive (or end with
`_`). Union members should share one C representation (for example all string
literals); mixed unions are not supported by the backend yet.

Interface fields may be optional or readonly:

```vela
interface User {
  name: string;
  nickname?: string;
  readonly id: number;
}

let user = User { name: "a", id: 1 }; // nickname can be omitted
user.name = "b";                     // mutable field
// user.id = 2;                      // error: readonly field
```

## Bindings and functions

```vela
let counter = 0;          // mutable
const limit: number = 10; // immutable

fn add(a: number, b: number): number {
  return a + b;
}
```

The return type may be omitted; it is inferred from `return` statements. A
function without returns has type `void`. Parameters must be annotated.

## Control flow

```vela
if (counter < limit) {
  counter = counter + 1;
} else {
  counter = 0;
}

while (counter < limit) {
  counter = counter + 1;
}

for (let i = 0; i < 3; i = i + 1) {
  print(i);
}
```

C-style `for` loops are desugared to a scoped block with a `while`: the
initializer's variable is not visible after the loop.

`for (let x of collection) { … }` iterates a `Vec` or `Set` (elements) or a
`Map` (keys), consuming the collection.

Blocks introduce a scope. `return` exits the enclosing function.

## Expressions

Arithmetic `+ - * / %`, comparisons `< <= > >=`, equality `== !=`, logic
`&& || !`, unary `- ! &`, assignment `=` (right-associative), calls, member
access and interface literals.

`&x` borrows a variable. Its type is `&T`, and it can be passed to functions
taking a reference.

## Generics

Functions and interfaces may declare type parameters:

```vela
interface Box<T> { value: T }

fn id<T>(x: T): T { return x; }
fn unbox<T>(b: Box<T>): T { return b.value; }

let n = unbox(Box { value: 42 });
```

Type arguments are inferred from call arguments and interface literal
fields. Wrong type-argument counts are errors. Each concrete instantiation is
monomorphized into its own C struct and function.

## Closures

Arrow functions are values and capture what they use:

```vela
let offset = 10;
let add = (n: number): number => n + offset;
print(add(5)); // 15
```

Captures follow ownership: Copy values are copied, move-only values
(interfaces, enums, strings) are moved into the closure and cannot be used
afterwards, and capturing a value while it is borrowed is an error.

## Enums and match

Variants carry zero or one payload type:

```vela
interface Point { x: number; y: number }
enum Shape { Circle(number), Rect(Point), Empty }
```

```vela
enum Option<T> { Some(T), None }

fn unwrap(o: Option<number>): number {
  return match o {
    Some(value) => value,
    None => 0,
  };
}
```

`match` arms accept literal patterns (`0`, `"text"`, `true`), variant patterns
with an optional binding (`Some(v)`), and the wildcard `_`. A match must cover
every enum variant (or both bool literals) or end with a wildcard. Block arm
bodies are allowed when the match is used as a statement.

## Option, Result and `?`

The prelude provides:

```vela
enum Option<T> { Some(T), None }
enum Result<T, E> { Ok(T), Err(E) }
```

Inside a function with an explicit matching return type, `expr?` returns the
inner value or early-returns:

```vela
fn half(n: number): Option<number> {
  if (n % 2 != 0) { return None; }
  return Some(n / 2);
}

fn quarter(n: number): Option<number> {
  let h = half(n)?;
  return half(h);
}
```

For `Result`, the error type must match the function's error type exactly.

### Combinators

`Option<T>` has `map`, `andThen` and `unwrapOr`; `Result<T, E>` has `map`,
`andThen`, `unwrapOr`, `okOr`, `mapErr`, `isOk` and `isErr`. `Option.okOr(error)`
converts to a `Result`:

```vela
let some: Option<number> = Some(2);
print(some.map((n: number): number => n * 2).unwrapOr(0)); // 4

let ok: Result<number, string> = Ok(2);
print(ok.isOk());          // true
print(ok.unwrapOr(0));      // 2
print(ok.mapErr((e: string): number => stringLength(e)).okOr(0)); // 2
```

### Errors and panic

`panic(message)` aborts immediately and uncatchably, printing
`panic: message (file:line:column)` and exiting with status 101. Recoverable
errors use `Result`; the prelude also has a standard error value:

```vela
interface Error {
  message: string;
  cause?: string;
}

let problem = newError("broken");
let wrapped = newErrorWithCause("outer", "inner");
```

## Ownership

- `number`, `bool`, `void`, function types, references, `Thread` and `Socket`
  handles are Copy.
- `string`, interfaces, enums, `Mutex`, `Arc<T>` and `Channel<T>` are
  move-only.

A value moves when it is used as a `let` initializer, an assignment value, a
call argument, or a returned value. Reusing it afterwards is an error
(`use of moved value`). Assigning reinitializes the variable.

`&x` borrows for the duration of the enclosing statement: moving, assigning
to, or re-borrowing a moved variable while borrowed is rejected.

There is no garbage collector. `Arc`/`Channel` allocate in the C runtime and
expose explicit `clone`/`drop` where applicable.

## Builtins

| Builtin | Type |
| --- | --- |
| `print(value)`, `eprint(text)` | print to stdout / stderr |
| `readLine()` | `string` from stdin |
| `readAll()`, `write(text)`, `ewrite(text)`, `flush()` | stdin to EOF, stdout/stderr without a newline, flush |
| `readFile(path)`, `writeFile(path, text)`, `exists(path)` | file I/O |
| `append(path, text)`, `mkdir(path)`, `remove(path)`, `rename(from, to)` | file helpers |
| `stat(path)`, `statExists`, `statIsDir`, `statSize`, `statModified` | path metadata |
| `argCount()`, `args(i)` | process arguments |
| `getenv(name)`, `setEnv(name, value)` | read/write environment variables |
| `exit(code)` | terminate |
| `now()`, `sleep(ms)` | monotonic clock, sleep |
| `abs`, `min`, `max`, `floor`, `ceil`, `round`, `sqrt`, `pow`, `random` | math helpers |
| `lastIndexOf`, `pathJoin`, `pathDirname`, `pathBasename`, `pathExtname`, `formatElapsed` | prelude string/time helpers |
| `sha256(text)`, `randomBytes(count)` | SHA-256 hex digest, random hex bytes |
| `compileRegex(pattern)`, `regexValid`, `regexMatches`, `regexFind`, `regexReplace` | POSIX regular expressions |
| `mutex()` | `Mutex` |
| `arc(value)`, `a.clone()`, `a.get()`, `a.drop()` | reference-counted value |
| `channel()`, `ch.send(v)`, `ch.receive()` | `Channel<T>` |
| `thread.spawn(f)`, `thread.join(h)` | OS threads over `fn f(): void` |
| `listen(port)`, `connect(port)`, `accept(s)`, `send(s, text)`, `receive(s)`, `close(s)` | loopback TCP |

Builtins are shadowable: declaring your own `readFile` disables the builtin.

Strings have methods too: `trim`, `contains`, `startsWith`, `endsWith`,
`replace`, `slice(start, end)`, `toUpper`, `toLower`, `parseInt`, `parseFloat`
and `split(separator)` (which returns `Vec<string>`). `Vec<T>` has `push`, `get`,
`set`, `length`, `removeAt`, `join`, `reverse`, `contains`, `indexOf`,
`slice(start, end)`, `some`, `every`, `map`, `filter`, `reduce`, `find` and
`sort`.

JSON is available through a `Json` value type: `parseJson(text)`,
`stringifyJson(value)`, the accessors `jsonKind`, `jsonGet`, `jsonAt`,
`jsonLength`, `jsonString`, `jsonNumber`, `jsonBool`, and the constructors
`jsonText`, `jsonNumberValue`, `jsonBoolValue`, `jsonNullValue`,
`jsonArrayValue`, `jsonObjectValue`, `jsonAppend` and `jsonInsert`.

## Modules and packages

```vela
import { add } from "./math.vela";
import { helper } from "utility";
```

Imports are resolved relative to the importing file, or through a package
name (`utility`) declared in `vela.toml`. Every top-level declaration is
exported. Modules are linked into one program, dependency first, so they
share one namespace and names must be unique across modules.

A project manifest looks like:

```toml
[package]
name = "app"
version = "0.1.0"
entry = "main.vela"

[dependencies]
math = { path = "../math" }
util = { git = "https://example.com/util.git", tag = "v1" }
```

`vela install` resolves dependencies, clones git ones into `vela_modules/`,
and writes `vela.lock`.

## Comments

`// line` and `/* block */` comments are supported by the lexer. The formatter
works from the AST and therefore drops comments.
