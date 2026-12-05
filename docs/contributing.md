# Contributing to Vela

## Setup

Requirements: [Bun](https://bun.sh) and `clang` on `PATH`.

```sh
bun test ./vela        # full suite from the workspace root
bun run vela/src/cli.ts --help
```

No install step is needed: Vela has no runtime dependencies.

## Workflow

1. Keep `bun test ./vela` green. Every change should be verified by that
   command before it is considered done.
2. Write tests with the change. Prefer end-to-end tests that compile the
   generated C with `clang -O2` and compare program output over tests that
   only assert internal shapes.
3. Keep diagnostics positioned: every new error should carry the span of the
   AST node or token it is about, with a message that names the offending
   construct.

## Where things live

```
vela/
  src/          compiler and tooling (lexer, parser, checker, ownership, codegen, cli)
  tests/        bun test suites, one file per area
  examples/     runnable programs with pinned output in tests/examples.test.ts
  conformance/  run/ programs with .out files, fail/ programs with .err files
  benchmarks/   paired .vela/.c programs and the timing runner
  docs/         this documentation
```

## Adding a language feature

A feature usually touches the pipeline in order:

1. `src/ast.ts` – node types.
2. `src/lexer.ts` – new tokens, if any.
3. `src/parser.ts` – parsing with error recovery.
4. `src/checker.ts` – scopes, types, diagnostics; record types for later
   passes when needed.
5. `src/ownership.ts` – move/borrow behavior, if the feature produces values.
6. `src/codegen.ts` – C lowering (or a diagnostic when unsupported).
7. `src/format.ts` – keep `vela fmt` able to print the node.
8. Tests in `tests/`, and a conformance case when it is user-facing.

## Adding a builtin

Builtins are recognized in the checker's call handling (and member handling
for methods) only when the name is not shadowed by a user declaration. The C
side gets a helper in the prelude and a lowering case in the code generator.
Add one positive test, one wrong-argument test, and one runtime test.

## Conformance cases

- Add `conformance/run/<name>.vela` plus `<name>.out` with the exact stdout.
- Or `conformance/fail/<name>.vela` plus `<name>.err` with one expected
  diagnostic substring per line.

`tests/conformance.test.ts` checks that every program has exactly one
expectation file and runs it through the CLI.

## Style

- No `any`, no non-null assertions in new code unless a bounds check proves
  it.
- Prefer small pure functions in the compiler; keep I/O in `src/cli.ts`.
- Keep the C backend honest: emit a diagnostic rather than invalid C.
