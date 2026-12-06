import type { Diagnostic, Span } from "./diagnostics";
import { diagnostic } from "./diagnostics";
import { tokenize, type Token } from "./lexer";
import type {
  ArrowFunction,
  BlockStatement,
  EnumDeclaration,
  EnumVariant,
  Expression,
  ExpressionStatement,
  FunctionDeclaration,
  IfStatement,
  ImportDeclaration,
  InterfaceDeclaration,
  InterfaceField,
  LetStatement,
  MatchArm,
  NamedType,
  ObjectField,
  Parameter,
  Pattern,
  Program,
  ReturnStatement,
  Statement,
  TypeNode,
  TypeParameter,
  TypeAliasDeclaration,
  VariantPattern,
  WhileStatement,
} from "./ast";

export interface ParseResult {
  program: Program;
  diagnostics: Diagnostic[];
}

/** Binding power of the infix operators, higher binds tighter. */
const PRECEDENCE: Readonly<Record<string, number>> = {
  "=": 0,
  "||": 1,
  "&&": 2,
  "==": 3,
  "!=": 3,
  "<": 4,
  "<=": 4,
  ">": 4,
  ">=": 4,
  "+": 5,
  "-": 5,
  "*": 6,
  "/": 6,
  "%": 6,
};

/** Tokens that can begin a statement, used to resynchronize after an error. */
const STATEMENT_STARTS: ReadonlySet<string> = new Set([
  "let",
  "const",
  "fn",
  "interface",
  "enum",
  "import",
  "type",
  "return",
  "if",
  "else",
  "while",
  "for",
]);

const EOF_TOKEN: Token = {
  kind: "eof",
  lexeme: "",
  span: { line: 1, column: 1, offset: 0, length: 0 },
};

function joinSpan(a: Span, b: Span): Span {
  const start = a.offset ?? 0;
  const end = (b.offset ?? start) + (b.length ?? 0);
  return { line: a.line, column: a.column, offset: a.offset, length: Math.max(0, end - start) };
}

/** Lexes and parses a Vela source file, returning the AST and all diagnostics. */
export function parse(source: string): ParseResult {
  const { tokens, diagnostics } = tokenize(source);
  const parser = new Parser(tokens);
  const program = parser.parseProgram();
  return { program, diagnostics: [...diagnostics, ...parser.diagnostics] };
}

/** Recursive-descent parser over a token stream. Always ends on the eof token. */
export class Parser {
  private readonly tokens: Token[];
  private index = 0;
  /** Depth of match subjects, where `ident {` is not an interface literal. */
  private matchSubjectDepth = 0;
  readonly diagnostics: Diagnostic[] = [];

  constructor(tokens: Token[]) {
    this.tokens = tokens.length > 0 ? tokens : [EOF_TOKEN];
  }

  parseProgram(): Program {
    const statements: Statement[] = [];
    while (!this.atEnd()) {
      statements.push(this.parseStatement());
    }
    const first = statements[0];
    const last = statements.at(-1);
    const span: Span =
      first && last
        ? joinSpan(first.span, last.span)
        : { line: 1, column: 1, offset: 0, length: 0 };
    return { kind: "program", statements, span };
  }

  // ---------------------------------------------------------------- helpers

  private peek(ahead = 0): Token {
    const token = this.tokens[Math.min(this.index + ahead, this.tokens.length - 1)];
    return token ?? EOF_TOKEN;
  }

  private previous(): Token {
    return this.tokens[Math.max(0, this.index - 1)] ?? EOF_TOKEN;
  }

  private atEnd(): boolean {
    return this.peek().kind === "eof";
  }

  private advance(): Token {
    const token = this.peek();
    if (token.kind !== "eof") this.index += 1;
    return token;
  }

  private check(lexeme: string): boolean {
    return this.peek().lexeme === lexeme;
  }

  private match(lexeme: string): boolean {
    if (!this.check(lexeme)) return false;
    this.advance();
    return true;
  }

  private expect(lexeme: string, message: string): boolean {
    if (this.match(lexeme)) return true;
    this.error(message);
    return false;
  }

  private error(message: string, token: Token = this.peek()): void {
    this.diagnostics.push(diagnostic("error", message, token.span));
  }

  private expectIdentifier(what: string): string | null {
    if (this.peek().kind === "identifier") return this.advance().lexeme;
    this.error(`expected ${what}`);
    return null;
  }

  private spanOf(start: Token): Span {
    const end = this.previous();
    const startOffset = start.span.offset ?? 0;
    const endOffset = (end.span.offset ?? startOffset) + (end.span.length ?? 0);
    return {
      line: start.span.line,
      column: start.span.column,
      offset: start.span.offset,
      length: Math.max(0, endOffset - startOffset),
    };
  }

  private expectSemicolon(): void {
    if (this.match(";")) return;
    // Block-like expressions (match, if, braced arms) end in "}".
    if (this.check("}") || this.atEnd() || this.previous().lexeme === "}") return;
    this.error("expected ';' after statement");
    this.synchronize();
  }

  /** Panic-mode recovery: skip to the next statement boundary. */
  private synchronize(): void {
    while (!this.atEnd()) {
      if (this.previous().lexeme === ";") return;
      if (this.check("}")) return;
      if (STATEMENT_STARTS.has(this.peek().lexeme)) return;
      this.advance();
    }
  }

  // ------------------------------------------------------------- statements

  private parseStatement(): Statement {
    const start = this.peek();
    if (this.match("let")) return this.parseLet(start, true);
    if (this.match("const")) return this.parseLet(start, false);
    if (this.match("fn")) return this.parseFunction(start);
    if (this.match("interface")) return this.parseInterface(start);
    if (this.match("enum")) return this.parseEnum(start);
    if (this.match("import")) return this.parseImport(start);
    if (this.match("type")) return this.parseTypeAlias(start);
    if (this.match("return")) return this.parseReturn(start);
    if (this.match("if")) return this.parseIf(start);
    if (this.match("while")) return this.parseWhile(start);
    if (this.match("for")) return this.parseFor(start);
    if (this.check("{")) return this.parseBlock();

    const expression = this.parseExpression();
    this.expectSemicolon();
    const statement: ExpressionStatement = {
      kind: "expression",
      expression,
      span: this.spanOf(start),
    };
    return statement;
  }

  private parseLet(start: Token, mutable: boolean): LetStatement {
    const name = this.expectIdentifier("variable name");
    let typeAnnotation: TypeNode | undefined;
    if (this.match(":")) typeAnnotation = this.parseType();
    let value: Expression | undefined;
    if (this.match("=")) value = this.parseExpression();
    this.expectSemicolon();
    const statement: LetStatement = {
      kind: "let",
      name: name ?? "<error>",
      mutable,
      span: this.spanOf(start),
    };
    if (typeAnnotation) statement.typeAnnotation = typeAnnotation;
    if (value) statement.value = value;
    return statement;
  }

  private parseFunction(start: Token): FunctionDeclaration {
    const name = this.expectIdentifier("function name") ?? "<error>";
    const typeParams = this.parseTypeParameters();
    this.expect("(", "expected '(' after function name");
    const params = this.parseParams();
    this.expect(")", "expected ')' after parameters");
    let returnType: TypeNode | undefined;
    if (this.match(":")) returnType = this.parseType();
    const body = this.parseBlock();
    const declaration: FunctionDeclaration = {
      kind: "fn",
      name,
      params,
      body,
      span: this.spanOf(start),
    };
    if (typeParams.length > 0) declaration.typeParams = typeParams;
    if (returnType) declaration.returnType = returnType;
    return declaration;
  }

  private parseInterface(start: Token): InterfaceDeclaration {
    const name = this.expectIdentifier("interface name") ?? "<error>";
    const typeParams = this.parseTypeParameters();
    this.expect("{", "expected '{' after interface name");
    const fields: InterfaceField[] = [];
    while (!this.atEnd() && !this.check("}")) {
      const before = this.index;
      const fieldStart = this.peek();
      let readonly = false;
      if (this.peek().lexeme === "readonly" && this.peek(1).kind === "identifier") {
        this.advance();
        readonly = true;
      }
      const fieldName = this.expectIdentifier("field name");
      let optional = false;
      if (this.match("?")) {
        optional = true;
      }
      this.expect(":", "expected ':' after field name");
      const typeAnnotation = this.parseType();
      if (fieldName !== null) {
        const field: InterfaceField = {
          name: fieldName,
          typeAnnotation,
          span: this.spanOf(fieldStart),
        };
        if (optional) field.optional = true;
        if (readonly) field.readonly = true;
        fields.push(field);
      }
      if (!this.match(";") && !this.match(",") && !this.check("}")) {
        if (this.index === before) this.advance();
        break;
      }
    }
    this.expect("}", "expected '}' to close interface");
    const declaration: InterfaceDeclaration = {
      kind: "interface",
      name,
      fields,
      span: this.spanOf(start),
    };
    if (typeParams.length > 0) declaration.typeParams = typeParams;
    return declaration;
  }

  private parseReturn(start: Token): ReturnStatement {
    let value: Expression | undefined;
    if (!this.check(";") && !this.check("}") && !this.atEnd()) {
      value = this.parseExpression();
    }
    this.expectSemicolon();
    const statement: ReturnStatement = { kind: "return", span: this.spanOf(start) };
    if (value) statement.value = value;
    return statement;
  }

  private parseIf(start: Token): IfStatement {
    this.expect("(", "expected '(' after 'if'");
    const condition = this.parseExpression();
    this.expect(")", "expected ')' after condition");
    const thenBranch = this.parseBlock();
    let elseBranch: BlockStatement | IfStatement | undefined;
    if (this.match("else")) {
      elseBranch = this.match("if") ? this.parseIf(this.previous()) : this.parseBlock();
    }
    const statement: IfStatement = { kind: "if", condition, thenBranch, span: this.spanOf(start) };
    if (elseBranch) statement.elseBranch = elseBranch;
    return statement;
  }

  // `for (init; cond; update) body` desugars to `{ init; while (cond) { body; update; } }`.
  private parseFor(start: Token): Statement {
    this.expect("(", "expected '(' after 'for'");

    // `for (let x of iterable) body`
    if (
      (this.check("let") || this.check("const")) &&
      this.peek(1).kind === "identifier" &&
      this.peek(2).lexeme === "of"
    ) {
      this.advance();
      const name = this.advance().lexeme;
      this.advance(); // of
      const iterable = this.parseExpression();
      this.expect(")", "expected ')' after iterable");
      const body = this.parseBlock();
      return { kind: "forEach", name, iterable, body, span: this.spanOf(start) };
    }

    const statements: Statement[] = [];

    if (!this.check(";")) {
      const initStart = this.peek();
      if (this.match("let")) {
        statements.push(this.parseLet(initStart, true));
      } else if (this.match("const")) {
        statements.push(this.parseLet(initStart, false));
      } else {
        const expression = this.parseExpression();
        statements.push({ kind: "expression", expression, span: this.spanOf(initStart) });
        this.expect(";", "expected ';' after for initializer");
      }
    } else {
      this.advance();
    }

    let condition: Expression = { kind: "boolean", value: true, span: start.span };
    if (!this.check(";")) {
      condition = this.parseExpression();
    }
    this.expect(";", "expected ';' after for condition");

    let update: Expression | undefined;
    if (!this.check(")")) {
      update = this.parseExpression();
    }
    this.expect(")", "expected ')' after for update");

    const body = this.parseBlock();
    const inner: Statement[] = [...body.statements];
    if (update) {
      inner.push({ kind: "expression", expression: update, span: update.span });
    }
    const loop: WhileStatement = {
      kind: "while",
      condition,
      body: { kind: "block", statements: inner, span: body.span },
      span: this.spanOf(start),
    };
    statements.push(loop);
    return { kind: "block", statements, span: this.spanOf(start) };
  }

  private parseWhile(start: Token): WhileStatement {
    this.expect("(", "expected '(' after 'while'");
    const condition = this.parseExpression();
    this.expect(")", "expected ')' after condition");
    const body = this.parseBlock();
    return { kind: "while", condition, body, span: this.spanOf(start) };
  }

  private parseBlock(): BlockStatement {
    const start = this.peek();
    this.expect("{", "expected '{'");
    const statements: Statement[] = [];
    while (!this.atEnd() && !this.check("}")) {
      const before = this.index;
      statements.push(this.parseStatement());
      if (this.index === before) this.advance();
    }
    this.expect("}", "expected '}' to close block");
    return { kind: "block", statements, span: this.spanOf(start) };
  }

  private parseEnum(start: Token): EnumDeclaration {
    const name = this.expectIdentifier("enum name") ?? "<error>";
    const typeParams = this.parseTypeParameters();
    this.expect("{", "expected '{' after enum name");
    const variants: EnumVariant[] = [];
    while (!this.atEnd() && !this.check("}")) {
      const before = this.index;
      const variantStart = this.peek();
      const variantName = this.expectIdentifier("variant name");
      let payload: TypeNode | undefined;
      if (this.match("(")) {
        payload = this.parseType();
        this.expect(")", "expected ')' after variant payload");
      }
      if (variantName !== null) {
        const variant: EnumVariant = { name: variantName, span: this.spanOf(variantStart) };
        if (payload) variant.payload = payload;
        variants.push(variant);
      }
      if (this.match(",")) continue;
      if (!this.check("}")) {
        this.error("expected ',' after enum variant");
        if (this.index === before) this.advance();
        break;
      }
    }
    this.expect("}", "expected '}' to close enum");
    const declaration: EnumDeclaration = {
      kind: "enum",
      name,
      variants,
      span: this.spanOf(start),
    };
    if (typeParams.length > 0) declaration.typeParams = typeParams;
    return declaration;
  }

  private parseImport(start: Token): ImportDeclaration {
    this.expect("{", "expected '{' after 'import'");
    const names: string[] = [];
    if (!this.check("}")) {
      do {
        const name = this.expectIdentifier("imported name");
        if (name !== null) names.push(name);
      } while (this.match(",") && !this.check("}"));
    }
    this.expect("}", "expected '}' after imported names");
    if (this.peek().kind === "identifier" && this.peek().lexeme === "from") {
      this.advance();
    } else {
      this.error("expected 'from' after imported names");
    }
    const source = this.peek();
    if (source.kind === "string") {
      this.advance();
    } else {
      this.error("expected a module path string");
    }
    this.expectSemicolon();
    return {
      kind: "import",
      names,
      source: source.kind === "string" ? (source.value ?? "") : "",
      span: this.spanOf(start),
    };
  }

  private parseTypeAlias(start: Token): TypeAliasDeclaration {
    const name = this.expectIdentifier("type name") ?? "<error>";
    const typeParams = this.parseTypeParameters();
    this.expect("=", "expected '=' after type name");
    const value = this.parseType();
    this.expectSemicolon();
    const declaration: TypeAliasDeclaration = {
      kind: "typeAlias",
      name,
      value,
      span: this.spanOf(start),
    };
    if (typeParams.length > 0) declaration.typeParams = typeParams;
    return declaration;
  }

  private parseParams(): Parameter[] {
    const params: Parameter[] = [];
    while (!this.atEnd() && !this.check(")")) {
      const before = this.index;
      const start = this.peek();
      const name = this.expectIdentifier("parameter name");
      let typeAnnotation: TypeNode | undefined;
      // A missing annotation is left to the checker so both `fn` and arrow
      // parameters report it the same way.
      if (this.match(":")) typeAnnotation = this.parseType();
      if (name !== null) {
        const param: Parameter = { name, span: this.spanOf(start) };
        if (typeAnnotation) param.typeAnnotation = typeAnnotation;
        params.push(param);
      }
      if (!this.match(",")) {
        if (this.index === before) this.advance();
        break;
      }
    }
    return params;
  }

  /** A type, including `A | B` unions. */
  private parseType(): TypeNode {
    const start = this.peek();
    const first = this.parseTypeAtom();
    const types: TypeNode[] = [first];
    while (this.match("|")) types.push(this.parseTypeAtom());
    if (types.length === 1) return first;
    return { kind: "union", types, span: this.spanOf(start) };
  }

  private parseTypeAtom(): TypeNode {
    const start = this.peek();
    if (this.match("&")) {
      const to = this.parseTypeAtom();
      return { kind: "reference", to, span: this.spanOf(start) };
    }
    const token = this.peek();
    if (token.kind === "number") {
      this.advance();
      return {
        kind: "literalType",
        literalKind: "number",
        value: Number(token.lexeme),
        span: token.span,
      };
    }
    if (token.kind === "string") {
      this.advance();
      return {
        kind: "literalType",
        literalKind: "string",
        value: token.value ?? "",
        span: token.span,
      };
    }
    if (token.lexeme === "true" || token.lexeme === "false") {
      this.advance();
      return {
        kind: "literalType",
        literalKind: "bool",
        value: token.lexeme === "true",
        span: token.span,
      };
    }
    if (token.kind === "identifier" || token.kind === "keyword") {
      this.advance();
      const args: TypeNode[] = [];
      if (this.match("<")) {
        if (this.check(">")) {
          this.error("expected a type argument");
          this.advance();
        } else {
          while (!this.atEnd()) {
            args.push(this.parseType());
            if (this.match(",")) continue;
            break;
          }
          this.expect(">", "expected '>' to close type arguments");
        }
      }
      const node: NamedType = { kind: "named", name: token.lexeme, span: this.spanOf(start) };
      if (args.length > 0) node.args = args;
      return node;
    }
    this.error("expected a type");
    return { kind: "named", name: "<error>", span: token.span };
  }

  /** Parses `<T, U>` after a declaration name; returns [] when absent. */
  private parseTypeParameters(): TypeParameter[] {
    const params: TypeParameter[] = [];
    if (!this.match("<")) return params;
    if (this.check(">")) {
      this.error("expected a type parameter name");
      this.advance();
      return params;
    }
    while (!this.atEnd()) {
      const start = this.peek();
      const name = this.expectIdentifier("type parameter name");
      if (name !== null) params.push({ name, span: this.spanOf(start) });
      if (this.match(",")) continue;
      break;
    }
    this.expect(">", "expected '>' to close type parameters");
    return params;
  }

  // ------------------------------------------------------------ expressions

  private parseExpression(minPrecedence = 0): Expression {
    let left = this.parseUnary();
    while (true) {
      const token = this.peek();
      const precedence = PRECEDENCE[token.lexeme];
      if (precedence === undefined || precedence < minPrecedence) break;
      this.advance();
      // "=" is right-associative, everything else is left-associative.
      const right = this.parseExpression(token.lexeme === "=" ? precedence : precedence + 1);
      left = {
        kind: "binary",
        operator: token.lexeme,
        left,
        right,
        span: joinSpan(left.span, right.span),
      };
    }
    return left;
  }

  private parseUnary(): Expression {
    if (this.check("!") || this.check("-") || this.check("&")) {
      const operator = this.advance();
      const operand = this.parseUnary();
      return {
        kind: "unary",
        operator: operator.lexeme,
        operand,
        span: joinSpan(operator.span, operand.span),
      };
    }
    return this.parsePostfix();
  }

  private parsePostfix(): Expression {
    let expression = this.parsePrimary();
    while (true) {
      if (this.match("(")) {
        const args = this.parseArgs();
        this.expect(")", "expected ')' after arguments");
        expression = {
          kind: "call",
          callee: expression,
          args,
          span: joinSpan(expression.span, this.previous().span),
        };
      } else if (this.match(".")) {
        const property = this.expectIdentifier("property name");
        if (property === null) break;
        expression = {
          kind: "member",
          object: expression,
          property,
          span: joinSpan(expression.span, this.previous().span),
        };
      } else if (this.match("?")) {
        expression = {
          kind: "try",
          value: expression,
          span: joinSpan(expression.span, this.previous().span),
        };
      } else {
        break;
      }
    }
    return expression;
  }

  private parseArgs(): Expression[] {
    const args: Expression[] = [];
    if (this.check(")")) return args;
    do {
      args.push(this.parseExpression());
    } while (this.match(",") && !this.check(")"));
    return args;
  }

  private parseObjectLiteral(): Expression {
    const start = this.peek();
    const typeName = this.advance().lexeme;
    this.expect("{", "expected '{' after interface name");
    const fields: ObjectField[] = [];
    while (!this.atEnd() && !this.check("}")) {
      const before = this.index;
      const fieldStart = this.peek();
      const name = this.expectIdentifier("field name");
      this.expect(":", "expected ':' after field name");
      const value = this.parseExpression();
      if (name !== null) fields.push({ name, value, span: this.spanOf(fieldStart) });
      if (!this.match(",")) {
        if (this.index === before) this.advance();
        break;
      }
    }
    this.expect("}", "expected '}' to close interface literal");
    return { kind: "object", typeName, fields, span: this.spanOf(start) };
  }

  private parseMatch(): Expression {
    const start = this.advance(); // "match"
    this.matchSubjectDepth += 1;
    const value = this.parseExpression();
    this.matchSubjectDepth -= 1;
    this.expect("{", "expected '{' after match value");
    const arms: MatchArm[] = [];
    while (!this.atEnd() && !this.check("}")) {
      const armStart = this.peek();
      const pattern = this.parsePattern();
      this.expect("=>", "expected '=>' after pattern");
      const body: Expression | BlockStatement = this.check("{")
        ? this.parseBlock()
        : this.parseExpression();
      arms.push({ pattern, body, span: this.spanOf(armStart) });
      if (this.match(",")) continue;
      if (!this.check("}")) this.error("expected ',' after match arm");
      break;
    }
    this.expect("}", "expected '}' to close match");
    return { kind: "match", value, arms, span: this.spanOf(start) };
  }

  private parsePattern(): Pattern {
    const token = this.peek();
    if (token.kind === "identifier" && token.lexeme === "_") {
      this.advance();
      return { kind: "wildcard", span: token.span };
    }
    if (token.kind === "identifier") {
      this.advance();
      let binding: string | undefined;
      if (this.match("(")) {
        const name = this.expectIdentifier("binding name");
        if (name !== null) binding = name;
        this.expect(")", "expected ')' after pattern binding");
      }
      const pattern: VariantPattern = { kind: "variant", name: token.lexeme, span: token.span };
      if (binding !== undefined) pattern.binding = binding;
      return pattern;
    }
    if (token.kind === "number") {
      this.advance();
      return { kind: "literal", type: "number", value: Number(token.lexeme), span: token.span };
    }
    if (token.kind === "string") {
      this.advance();
      return { kind: "literal", type: "string", value: token.value ?? "", span: token.span };
    }
    if (token.lexeme === "true" || token.lexeme === "false") {
      this.advance();
      return { kind: "literal", type: "bool", value: token.lexeme === "true", span: token.span };
    }
    this.error("expected a pattern");
    this.advance();
    return { kind: "wildcard", span: token.span };
  }

  /** True when the tokens at the cursor form an arrow function. */
  private looksLikeArrow(): boolean {
    if (this.peek().kind === "identifier" && this.peek(1).lexeme === "=>") return true;
    if (!this.check("(")) return false;
    let depth = 0;
    for (let i = this.index; i < this.tokens.length; i += 1) {
      const token = this.tokens[i];
      if (!token) break;
      if (token.lexeme === "(") depth += 1;
      else if (token.lexeme === ")") {
        depth -= 1;
        if (depth === 0) {
          const next = this.tokens[i + 1];
          return next?.lexeme === "=>" || next?.lexeme === ":";
        }
      }
    }
    return false;
  }

  private parseArrow(): ArrowFunction {
    const start = this.peek();
    let params: Parameter[] = [];
    if (this.peek().kind === "identifier") {
      const param = this.advance();
      params = [{ name: param.lexeme, span: param.span }];
    } else {
      this.expect("(", "expected '('");
      params = this.parseParams();
      this.expect(")", "expected ')' after parameters");
    }
    let returnType: TypeNode | undefined;
    if (this.match(":")) returnType = this.parseType();
    this.expect("=>", "expected '=>'");
    const body: BlockStatement | Expression = this.check("{")
      ? this.parseBlock()
      : this.parseExpression();
    const arrow: ArrowFunction = { kind: "arrow", params, body, span: this.spanOf(start) };
    if (returnType) arrow.returnType = returnType;
    return arrow;
  }

  private parsePrimary(): Expression {
    const token = this.peek();

    if (token.lexeme === "match") return this.parseMatch();

    if (this.looksLikeArrow()) return this.parseArrow();

    if (token.kind === "number") {
      this.advance();
      return { kind: "number", value: Number(token.lexeme), span: token.span };
    }
    if (token.kind === "string") {
      this.advance();
      return { kind: "string", value: token.value ?? "", span: token.span };
    }
    if (token.lexeme === "true" || token.lexeme === "false") {
      this.advance();
      return { kind: "boolean", value: token.lexeme === "true", span: token.span };
    }
    if (token.kind === "identifier") {
      if (this.matchSubjectDepth === 0 && this.peek(1).lexeme === "{") {
        return this.parseObjectLiteral();
      }
      this.advance();
      return { kind: "identifier", name: token.lexeme, span: token.span };
    }
    if (this.match("(")) {
      const inner = this.parseExpression();
      this.expect(")", "expected ')' after expression");
      return inner;
    }

    this.error(`unexpected token '${token.kind === "eof" ? "end of file" : token.lexeme}'`);
    this.advance();
    return { kind: "error", span: token.span };
  }
}
