# Vela

Vela is a small statically typed, compiled language with TypeScript-like
syntax and Rust-like ownership. It is implemented in TypeScript and compiles
to C, which is then built natively with `clang -O2`.

There is no JavaScript compatibility: no `any`, no dynamic objects, no
prototypes. Every value has a static type, and non-Copy values are moved
instead of silently shared.

## Quick start

Run from the workspace root:

```sh
bun test ./vela                       # full test suite
bun run vela/src/cli.ts run vela/examples/fibonacci.vela
bun run vela/src/cli.ts build vela/examples/points.vela -o /tmp/points
```

`clang` must be on `PATH`.

## Documentation

- [Language guide](docs/language-guide.md)
- [Architecture](docs/architecture.md)
- [Contributing](docs/contributing.md)

## The language

```vela
interface Point { x: number; y: number }

fn dist2(p: Point): number {
  return p.x * p.x + p.y * p.y;
}

fn fib(n: number): number {
  if (n <= 1) { return n; }
  return fib(n - 1) + fib(n - 2);
}

let origin = Point { x: 3, y: 4 };
let i = 0;
while (i < 5) {
  print(fib(i));
  i = i + 1;
}
```

Supported today:

- `let` (mutable) and `const` bindings, with optional type annotation and
  initializer
- `fn` declarations with typed parameters and an optional return type
  (inferred from `return` statements when omitted)
- `interface` declarations and interface literals (`Point { x: 1, y: 2 }`)
- arrow functions (`x => x`, `(x: number): number => x + 1`) in the front end;
  see limitations
- `if` / `else if` / `else`, `while`, blocks, `return`
- expressions: arithmetic, comparison, `&&` / `||` / `!`, assignment, calls,
  member access, borrows (`&x`)
- `print(value)` for `number`, `string` and `bool`
- `Option<T>` (`Some`/`None`) and `Result<T, E>` (`Ok`/`Err`) from the prelude,
  with postfix `?` propagation inside functions that declare a matching
  return type

### Types

`number`, `string`, `bool`, `void`, declared interfaces, references (`&T`) and
function types. Assignability is checked for bindings, assignments, arguments
and returns.

### Ownership

- `number`, `bool`, functions and references are **Copy**.
- `string` and interfaces are **move-only**.
- A value moves when used as a `let` initializer, an assignment value, a call
  argument or a returned value.
- Using a moved value is rejected (`use of moved value 's'`).
- `&x` borrows a variable for the duration of the statement; moving or
  assigning to a borrowed variable is rejected, as is borrowing a moved one.

## Compiler pipeline

`source -> lexer -> parser (AST) -> type checker -> ownership checker -> C code generator -> clang -O2`

Diagnostics carry `line` and `column` and render as
`file:line:column: error: message`.

## CLI

```
vela <command> [options]

Commands:
  run <file>             compile and execute a Vela program
  build <file> [-o out]  compile a Vela program to a native binary
  fmt <file> [-w]        format a Vela source file (stdout, or in place with -w)

Options:
  -h, --help             show this help
```

`vela run` builds a temporary binary and forwards its output and exit code.
`vela build` writes the binary next to the caller (or at `-o <path>`).

## Examples

| File | What it shows | Output |
| --- | --- | --- |
| `examples/fibonacci.vela` | recursion, loops | `0 1 1 2 3 5 8 13 21 34` |
| `examples/points.vela` | interfaces as structs | `3`, `25` |
| `examples/strings.vela` | strings and equality | `true`, `hello` |
| `examples/sum.vela` | mutation and `while` | `10` |

All four are executed end-to-end by `tests/examples.test.ts`.

## Benchmarks

`bun run vela/benchmarks/run.ts [runs]` compiles each `benchmarks/*.vela`
program and its hand-written C equivalent with `clang -O2`, then prints
best-of-N wall-clock timings. `tests/benchmarks.test.ts` asserts both versions
produce identical output.

## Layout

```
vela/
  src/
    ast.ts          AST node types
    lexer.ts        tokens with line/column
    parser.ts       recursive-descent parser with recovery
    checker.ts      name resolution and type checking
    ownership.ts    move/borrow checking
    codegen.ts      AST -> C
    format.ts       AST -> formatted source (vela fmt)
    diagnostics.ts  Diagnostic type and formatting
    cli.ts          run|build pipeline
  tests/            bun test suites
  examples/         runnable programs
  editor/           TextMate grammar and VS Code manifest
```

## Limitations / next steps

- Arrow functions (closures) capture the values they use: Copy values are
  copied, move-only values are moved into the closure. A closure cannot capture
  a value that is currently borrowed, and a moved capture cannot be used
  afterwards.
- Borrows are statement-scoped rather than tied to the lifetime of a stored
  reference.
- No methods, arrays, or general heap allocation yet; strings are static
  literals (Arc and Channel allocate in the C runtime).
- The formatter works from the AST, so comments are dropped.
- Top-level `let`s become C globals assigned at the start of `main`.
