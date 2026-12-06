import type { Diagnostic, Span } from "./diagnostics";
import { diagnostic } from "./diagnostics";
import { freeIdentifiers } from "./captures";
import type { Type } from "./checker";
import type {
  ArrowFunction,
  BlockStatement,
  Expression,
  FunctionDeclaration,
  Identifier,
  IfStatement,
  LetStatement,
  Program,
  ReturnStatement,
  Statement,
  WhileStatement,
} from "./ast";

export interface OwnershipResult {
  diagnostics: Diagnostic[];
}

/** What the ownership checker knows about one binding. */
interface VariableState {
  name: string;
  type: Type | undefined;
  moved: boolean;
  /** Number of live borrows taken in the current statement. */
  borrows: number;
}

/** Lexical scope of ownership states, mirroring the checker's scopes. */
class OwnershipScope {
  private readonly variables = new Map<string, VariableState>();
  private readonly parent: OwnershipScope | null;

  constructor(parent: OwnershipScope | null = null) {
    this.parent = parent;
  }

  declare(state: VariableState): void {
    this.variables.set(state.name, state);
  }

  lookup(name: string): VariableState | undefined {
    const own = this.variables.get(name);
    if (own) return own;
    return this.parent?.lookup(name);
  }

  /** Every visible state, innermost binding per name. */
  flatten(): VariableState[] {
    return [...(this.parent?.flatten() ?? []), ...this.variables.values()];
  }
}

/** Builtin functions that only read their arguments. */
const BORROWING_BUILTINS: ReadonlySet<string> = new Set([
  "print",
  "eprint",
  "readFile",
  "readDir",
  "writeFile",
  "exists",
  "isDir",
  "readLine",
  "readAll",
  "write",
  "ewrite",
  "flush",
  "stringLength",
  "substring",
  "find",
  "trim",
  "parseNumber",
  "getenv",
  "setEnv",
  "toString",
  "lowercase",
  "argCount",
  "args",
  "now",
  "sleep",
  "exit",
  "spawn",
  "wait",
  "kill",
  "listen",
  "connect",
  "accept",
  "send",
  "receive",
  "close",
  "ptyOpen",
  "ptySpawn",
  "ptyRead",
  "ptyWrite",
  "ptyClose",
  "parseJson",
  "stringifyJson",
  "jsonKind",
  "jsonGet",
  "jsonAt",
  "jsonLength",
  "jsonString",
  "jsonNumber",
  "jsonBool",
  "jsonText",
  "jsonNumberValue",
  "jsonBoolValue",
  "jsonNullValue",
  "jsonArrayValue",
  "jsonObjectValue",
  "jsonAppend",
  "jsonInsert",
  "abs",
  "min",
  "max",
  "floor",
  "ceil",
  "round",
  "sqrt",
  "pow",
  "random",
  "sha256",
  "randomBytes",
  "panic",
  "append",
  "mkdir",
  "remove",
  "rename",
  "stat",
  "statExists",
  "statIsDir",
  "statSize",
  "statModified",
  "compileRegex",
  "regexValid",
  "regexMatches",
  "regexFind",
  "regexReplace",
]);

/**
 * Copy types are duplicated on use; everything else is moved.
 * Strings and interfaces own memory, so they are move-only.
 */
export function isCopy(type: Type | undefined): boolean {
  if (!type) return true;
  switch (type.kind) {
    case "number":
    case "bool":
    case "void":
    case "function":
    case "reference":
    case "typeParam":
    case "thread":
    case "socket":
    case "process":
    case "window":
    case "json":
    case "error":
      return true;
    case "string":
    case "interface":
    case "enum":
    case "mutex":
    case "arc":
    case "channel":
    case "vec":
    case "map":
    case "set":
    case "pty":
      return false;
    case "union":
      return type.types.every((member) => isCopy(member));
    case "literal":
      return type.literalKind !== "string";
  }
}

/**
 * Checks move and borrow usage of a type-checked program.
 *
 * Moves happen at let initializers, assignment right-hand sides, call
 * arguments and returned values. Reads elsewhere only require the value to
 * still be alive. Borrows (`&x`) are tracked for the duration of the
 * enclosing statement: moving or assigning to a borrowed variable is
 * rejected, as is borrowing a moved one.
 */
export class OwnershipChecker {
  private readonly diagnostics: Diagnostic[] = [];
  private readonly types: ReadonlyMap<object, Type>;
  private scope = new OwnershipScope();
  private borrowed: VariableState[] = [];

  constructor(types: ReadonlyMap<object, Type>) {
    this.types = types;
  }

  check(program: Program): OwnershipResult {
    for (const statement of program.statements) {
      this.checkStatement(statement);
    }
    return { diagnostics: this.diagnostics };
  }

  // --------------------------------------------------------------- helpers

  private error(message: string, span: Span): void {
    this.diagnostics.push(diagnostic("error", message, span));
  }

  private releaseBorrows(mark: number): void {
    while (this.borrowed.length > mark) {
      const state = this.borrowed.pop();
      if (state) state.borrows = Math.max(0, state.borrows - 1);
    }
  }

  /** Runs a branch, then restores moved flags and reports what it moved. */
  private checkBranch(run: () => void): Set<VariableState> {
    const states = this.scope.flatten();
    const before = new Map(states.map((state) => [state, state.moved] as const));
    run();
    const moved = new Set(states.filter((state) => state.moved));
    for (const [state, wasMoved] of before) state.moved = wasMoved;
    return moved;
  }

  // ------------------------------------------------------------ statements

  private checkStatement(statement: Statement): void {
    const mark = this.borrowed.length;
    switch (statement.kind) {
      case "let":
        this.checkLet(statement);
        break;
      case "fn":
        this.checkFunction(statement);
        break;
      case "interface":
        break;
      case "enum":
        break;
      case "import":
        break;
      case "typeAlias":
        break;
      case "return":
        this.checkReturn(statement);
        break;
      case "if":
        this.checkIf(statement);
        break;
      case "while":
        this.checkWhile(statement);
        break;
      case "forEach": {
        this.checkExpression(statement.iterable, true);
        const saved = this.scope;
        this.scope = new OwnershipScope(saved);
        const iterableType = this.types.get(statement.iterable);
        let element: Type | undefined;
        if (iterableType?.kind === "vec" || iterableType?.kind === "set") {
          element = iterableType.inner;
        } else if (iterableType?.kind === "map") {
          element = iterableType.key;
        }
        this.scope.declare({ name: statement.name, type: element, moved: false, borrows: 0 });
        this.checkBlock(statement.body);
        this.scope = saved;
        break;
      }
      case "block":
        this.checkBlock(statement);
        break;
      case "expression":
        this.checkExpression(statement.expression, false);
        break;
    }
    this.releaseBorrows(mark);
  }

  private checkLet(statement: LetStatement): void {
    if (statement.value) this.checkExpression(statement.value, true);
    this.scope.declare({
      name: statement.name,
      type: this.types.get(statement),
      moved: false,
      borrows: 0,
    });
  }

  private checkReturn(statement: ReturnStatement): void {
    if (statement.value) this.checkExpression(statement.value, true);
  }

  private checkIf(statement: IfStatement): void {
    this.checkExpression(statement.condition, false);
    const elseBranch = statement.elseBranch;
    const movedThen = this.checkBranch(() => this.checkBlock(statement.thenBranch));
    const movedElse = elseBranch
      ? this.checkBranch(() => {
          if (elseBranch.kind === "block") this.checkBlock(elseBranch);
          else this.checkStatement(elseBranch);
        })
      : new Set<VariableState>();
    // Conservative merge: moved in any branch means possibly moved after.
    for (const state of [...movedThen, ...movedElse]) state.moved = true;
  }

  private checkWhile(statement: WhileStatement): void {
    this.checkExpression(statement.condition, false);
    const moved = this.checkBranch(() => this.checkBlock(statement.body));
    for (const state of moved) state.moved = true;
  }

  private checkBlock(block: BlockStatement): void {
    const saved = this.scope;
    this.scope = new OwnershipScope(saved);
    for (const statement of block.statements) this.checkStatement(statement);
    this.scope = saved;
  }

  private checkFunction(statement: FunctionDeclaration): void {
    const savedScope = this.scope;
    const savedBorrowed = this.borrowed;
    // A function body is checked in isolation: the ownership of its
    // parameters is local to the call.
    this.scope = new OwnershipScope();
    this.borrowed = [];
    for (const param of statement.params) {
      this.scope.declare({
        name: param.name,
        type: this.types.get(param),
        moved: false,
        borrows: 0,
      });
    }
    this.checkBlock(statement.body);
    this.scope = savedScope;
    this.borrowed = savedBorrowed;
  }

  private checkArrow(expression: ArrowFunction): void {
    const saved = this.scope;
    this.scope = new OwnershipScope(saved);
    for (const param of expression.params) {
      this.scope.declare({
        name: param.name,
        type: this.types.get(param),
        moved: false,
        borrows: 0,
      });
    }

    // Captured outer variables are owned by the closure: the body works on
    // fresh bindings instead of the outer ones.
    const captures: { state: VariableState; span: Span }[] = [];
    for (const [name, identifier] of freeIdentifiers(expression)) {
      const outer = saved.lookup(name);
      if (!outer) continue;
      if (outer.moved) {
        this.error(`use of moved value '${name}'`, identifier.span);
        continue;
      }
      captures.push({ state: outer, span: identifier.span });
      this.scope.declare({ name, type: outer.type, moved: false, borrows: 0 });
    }

    if (expression.body.kind === "block") this.checkBlock(expression.body);
    else this.checkExpression(expression.body, false);

    // Creating the closure moves every non-Copy capture into it.
    for (const capture of captures) {
      if (isCopy(capture.state.type)) continue;
      if (capture.state.borrows > 0) {
        this.error(`cannot move '${capture.state.name}' while it is borrowed`, capture.span);
      } else {
        capture.state.moved = true;
      }
    }
    this.scope = saved;
  }

  // ----------------------------------------------------------- expressions

  private checkExpression(expression: Expression, move: boolean): void {
    switch (expression.kind) {
      case "identifier":
        this.useVariable(expression, move);
        return;
      case "unary":
        if (expression.operator === "&") this.borrow(expression.operand);
        else this.checkExpression(expression.operand, false);
        return;
      case "binary":
        if (expression.operator === "=") {
          this.checkAssignment(expression);
        } else {
          this.checkExpression(expression.left, false);
          this.checkExpression(expression.right, false);
        }
        return;
      case "call": {
        this.checkExpression(expression.callee, false);
        const isUiCall =
          expression.callee.kind === "member" &&
          expression.callee.object.kind === "identifier" &&
          expression.callee.object.name === "ui";
        const borrowsArgs =
          isUiCall ||
          (expression.callee.kind === "identifier" &&
            BORROWING_BUILTINS.has(expression.callee.name) &&
            this.scope.lookup(expression.callee.name) === undefined);
        for (const arg of expression.args) this.checkExpression(arg, !borrowsArgs);
        return;
      }
      case "member":
        this.checkExpression(expression.object, false);
        return;
      case "object":
        for (const field of expression.fields) this.checkExpression(field.value, true);
        return;
      case "match": {
        this.checkExpression(expression.value, false);
        const moved = new Set<VariableState>();
        for (const arm of expression.arms) {
          const armMoved = this.checkBranch(() => {
            const saved = this.scope;
            this.scope = new OwnershipScope(saved);
            if (arm.pattern.kind === "variant" && arm.pattern.binding !== undefined) {
              this.scope.declare({
                name: arm.pattern.binding,
                type: this.types.get(arm.pattern),
                moved: false,
                borrows: 0,
              });
            }
            if (arm.body.kind === "block") this.checkBlock(arm.body);
            else this.checkExpression(arm.body, move);
            this.scope = saved;
          });
          for (const state of armMoved) moved.add(state);
        }
        for (const state of moved) state.moved = true;
        return;
      }
      case "arrow":
        this.checkArrow(expression);
        return;
      case "try":
        this.checkExpression(expression.value, true);
        return;
      case "number":
      case "string":
      case "boolean":
      case "error":
        return;
    }
  }

  private checkAssignment(expression: Extract<Expression, { kind: "binary" }>): void {
    this.checkExpression(expression.right, true);
    const target = expression.left;
    if (target.kind !== "identifier") {
      this.checkExpression(target, false);
      return;
    }
    const state = this.scope.lookup(target.name);
    if (!state) return;
    if (state.borrows > 0) {
      this.error(`cannot assign to '${target.name}' while it is borrowed`, target.span);
    }
    // Assigning reinitializes the variable.
    state.moved = false;
  }

  private useVariable(identifier: Identifier, move: boolean): void {
    const state = this.scope.lookup(identifier.name);
    if (!state) return;
    if (state.moved) {
      this.error(`use of moved value '${identifier.name}'`, identifier.span);
      return;
    }
    if (move && !isCopy(state.type)) {
      if (state.borrows > 0) {
        this.error(`cannot move '${identifier.name}' while it is borrowed`, identifier.span);
        return;
      }
      state.moved = true;
    }
  }

  private borrow(operand: Expression): void {
    if (operand.kind !== "identifier") {
      this.error("can only borrow a variable", operand.span);
      return;
    }
    const state = this.scope.lookup(operand.name);
    if (!state) return;
    if (state.moved) {
      this.error(`cannot borrow '${operand.name}': value was moved`, operand.span);
      return;
    }
    state.borrows += 1;
    this.borrowed.push(state);
  }
}
