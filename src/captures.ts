import type { ArrowFunction, BlockStatement, Expression, Pattern, Statement } from "./ast";

type IdentifierExpression = Extract<Expression, { kind: "identifier" }>;

/**
 * Walks an arrow body tracking its scopes to find the names it uses but does
 * not bind itself. These are the values the closure captures.
 */
class CaptureAnalyzer {
  private readonly scopes: Set<string>[] = [];
  private readonly free = new Map<string, IdentifierExpression>();
  private readonly arrow: ArrowFunction;

  constructor(arrow: ArrowFunction) {
    this.arrow = arrow;
  }

  analyze(): Map<string, IdentifierExpression> {
    const params = new Set<string>();
    for (const param of this.arrow.params) params.add(param.name);
    this.scopes.push(params);
    const body = this.arrow.body;
    if (body.kind === "block") this.block(body);
    else this.expression(body);
    this.scopes.pop();
    return this.free;
  }

  private isBound(name: string): boolean {
    for (const scope of this.scopes) {
      if (scope.has(name)) return true;
    }
    return false;
  }

  private declare(name: string): void {
    const scope = this.scopes[this.scopes.length - 1];
    if (scope) scope.add(name);
  }

  private push(): void {
    this.scopes.push(new Set());
  }

  private pop(): void {
    this.scopes.pop();
  }

  private pattern(p: Pattern): void {
    if (p.kind === "variant" && p.binding !== undefined) this.declare(p.binding);
  }

  private block(b: BlockStatement): void {
    this.push();
    for (const s of b.statements) this.statement(s);
    this.pop();
  }

  private expression(e: Expression): void {
    switch (e.kind) {
      case "identifier":
        if (!this.isBound(e.name) && !this.free.has(e.name)) this.free.set(e.name, e);
        return;
      case "binary":
        this.expression(e.left);
        this.expression(e.right);
        return;
      case "unary":
        this.expression(e.operand);
        return;
      case "call":
        this.expression(e.callee);
        for (const arg of e.args) this.expression(arg);
        return;
      case "member":
        this.expression(e.object);
        return;
      case "object":
        for (const field of e.fields) this.expression(field.value);
        return;
      case "match":
        this.expression(e.value);
        for (const arm of e.arms) {
          this.push();
          this.pattern(arm.pattern);
          if (arm.body.kind === "block") this.block(arm.body);
          else this.expression(arm.body);
          this.pop();
        }
        return;
      case "try":
        this.expression(e.value);
        return;
      case "arrow":
        this.push();
        for (const param of e.params) this.declare(param.name);
        if (e.body.kind === "block") this.block(e.body);
        else this.expression(e.body);
        this.pop();
        return;
      default:
        return;
    }
  }

  private statement(s: Statement): void {
    switch (s.kind) {
      case "let":
        if (s.value) this.expression(s.value);
        this.declare(s.name);
        return;
      case "fn":
        this.push();
        this.declare(s.name);
        for (const param of s.params) this.declare(param.name);
        this.block(s.body);
        this.pop();
        return;
      case "return":
        if (s.value) this.expression(s.value);
        return;
      case "if":
        this.expression(s.condition);
        this.block(s.thenBranch);
        if (s.elseBranch) {
          if (s.elseBranch.kind === "block") this.block(s.elseBranch);
          else this.statement(s.elseBranch);
        }
        return;
      case "while":
        this.expression(s.condition);
        this.block(s.body);
        return;
      case "forEach":
        this.expression(s.iterable);
        this.push();
        this.declare(s.name);
        this.block(s.body);
        this.pop();
        return;
      case "block":
        this.block(s);
        return;
      case "expression":
        this.expression(s.expression);
        return;
      default:
        return;
    }
  }
}

/** Names an arrow body uses but does not bind itself, first occurrence each. */
export function freeIdentifiers(arrow: ArrowFunction): Map<string, IdentifierExpression> {
  return new CaptureAnalyzer(arrow).analyze();
}
