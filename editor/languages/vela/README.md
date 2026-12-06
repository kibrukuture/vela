# Vela language support

A TextMate grammar (`source.vela`) for Vela source files, plus a minimal
VS Code extension manifest.

```
editor/languages/vela/
  package.json                    VS Code extension manifest
  language-configuration.json     comments, brackets, auto-closing pairs
  syntaxes/vela.tmLanguage.json    the TextMate grammar
```

The grammar covers comments (`//`, `/* */`), strings with escapes, numbers
(including hex), keywords (`fn`, `interface`, `enum`, `let`, `const`, `match`,
`if`, `else`, `while`, `return`, `import`, `true`, `false`), primitive and
builtin types, and declaration names for `fn`, `interface` and `enum`.

## Registering it

- VS Code: copy this directory into your extensions folder (or package it
  with `vsce`) and reopen VS Code. `.vela` files are then highlighted.
- Any TextMate-compatible editor (Sublime Text, Atom-like editors, Neovim
  with a TextMate bridge): load `syntaxes/vela.tmLanguage.json` for the
  `source.vela` scope.
- Chat and markdown renderers only color fenced code blocks when the grammar
  is registered for the fence language. For ```vela fences this grammar must
  be registered as `vela`/`source.vela`; otherwise the block renders plain.
  Renderers that fall back to a similar language will not apply Vela scopes.

## Tests

`vela/tests/grammar.test.ts` checks the metadata, that every `#include`
resolves to a repository entry, and that the patterns match representative
Vela code (comments, strings, numbers, keywords, types and declarations).
