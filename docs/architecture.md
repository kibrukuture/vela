# Vela architecture

Vela is implemented in TypeScript and runs on Bun. A program flows through
five stages, each a pure function over the previous stage's output, with
diagnostics collected instead of thrown.

```
source -> lexer -> parser (AST) -> type checker -> ownership checker -> C codegen -> clang -O2
```

| Stage | File | Output |
| --- | --- | --- |
| Lexing | `src/lexer.ts` | `Token[]` with line/column/offset spans |
| Parsing | `src/parser.ts` | `Program` AST (`src/ast.ts`), panic-mode recovery |
| Type checking | `src/checker.ts` | `Diagnostic[]` plus a `types` map for later passes |
| Ownership | `src/ownership.ts` | `Diagnostic[]` for moves and borrows |
| Code generation | `src/codegen.ts` | C source |
| Linking | `src/modules.ts`, `src/packages.ts` | flattened program, package roots |
| Driver | `src/cli.ts` | pipeline, clang invocation, run/build |

## Diagnostics

`src/diagnostics.ts` defines `Diagnostic { severity, message, file?, span? }`.
Every token and AST node carries a `Span` with 1-based line/column and a byte
offset/length, so messages render as `file:line:column: error: message`.

## Type checker

`Checker` walks the program once with a parent-linked `Scope` of symbols.
Interfaces and enums are registered in three phases (all names, then
interface fields, then enum variants) so they can reference each other
regardless of declaration order. Types are a tagged union: primitives,
interfaces, enums, functions, references, type parameters, thread/mutex/
socket handles, `Arc`, `Channel`, and an `error` sentinel that suppresses
cascading diagnostics.

Generic functions are checked once with their type parameters opaque.
At call sites, `inferType` unifies parameter types against argument types,
`substitute` instantiates parameters and return types, and every checked
node's type is recorded in a `types` map consumed by the ownership checker
and code generator.

## Ownership checker

`OwnershipChecker` mirrors the checker's scopes with per-binding state
(`moved`, live `borrows`). Copy types are duplicated; move-only types are
consumed at let initializers, assignment values, call arguments and returns.
Borrows (`&x`) live for the enclosing statement. `if`, `while` and `match`
branches are checked independently and their moved sets merged
conservatively.

## C backend

The backend monomorphizes:

- Every concrete interface/enum instantiation becomes a C struct, named from
  a mangled type string (`S_Box_number_`). Structs are emitted in dependency
  order after forward `typedef`s.
- Enums are `struct { int tag; union { ... } data; }`; constructors are
  compound literals and `match` lowers to `if/else` chains (or clang
  statement expressions when a value is needed).
- Every reachable generic function instantiation becomes a specialized C
  function (`v_id_number`), discovered by a collection pass that walks the
  typed AST before emission.
- `Arc<T>` and `Channel<T>` get monomorphized heap structs with helper
  functions; `Mutex`, `Thread` and `Socket` map to pthread/socket types.
- Top-level `let`s become file-scope globals assigned at the start of `main`;
  functions are emitted with prototypes so they can call each other
  recursively.

Unsupported constructs (currently arrow functions in C) produce a codegen
diagnostic instead of invalid C.

## Modules and packages

`linkFile` loads the entry file, resolves each `import` relative to the
importer or through package roots, detects cycles, deduplicates modules, and
flattens them dependency-first into one `Program`. `packages.ts` parses
`vela.toml`, installs dependencies (`vela_modules/` for git sources) and
writes `vela.lock`.

## Testing

Bun's test runner executes `tests/*.test.ts`. Coverage includes unit tests per
stage, end-to-end tests that compile generated C with `clang -O2` and compare
program output, a conformance suite (`conformance/run`, `conformance/fail`),
and example programs with pinned output. Run everything with:

```sh
bun test ./vela
```
