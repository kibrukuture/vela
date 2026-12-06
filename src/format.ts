import type {
  ArrowFunction,
  BlockStatement,
  Expression,
  IfStatement,
  MatchExpression,
  ObjectLiteral,
  Pattern,
  Program,
  Statement,
  TypeNode,
  TypeParameter,
} from "./ast";

const INDENT = "  ";

/** Infix binding powers, mirrored from the parser. */
const PRECEDENCE: Readonly<Record<string, number>> = {
  "=": 1,
  "||": 2,
  "&&": 3,
  "==": 4,
  "!=": 4,
  "<": 5,
  "<=": 5,
  ">": 5,
  ">=": 5,
  "+": 6,
  "-": 6,
  "*": 7,
  "/": 7,
  "%": 7,
};

const UNARY = 8;
const POSTFIX = 9;

/** Renders a Vela string value as a Vela string literal. */
function stringLiteral(value: string): string {
  let out = '"';
  for (const ch of value) {
    switch (ch) {
      case '"':
        out += '\\"';
        break;
      case "\\":
        out += "\\\\";
        break;
      case "\n":
        out += "\\n";
        break;
      case "\t":
        out += "\\t";
        break;
      case "\r":
        out += "\\r";
        break;
      case "\0":
        out += "\\0";
        break;
      default:
        out += ch;
    }
  }
  return `${out}"`;
}

/** Pretty-prints a parsed Vela program. */
export function formatProgram(program: Program): string {
  return new Formatter().format(program);
}

export class Formatter {
  private readonly lines: string[] = [];
  private depth = 0;

  format(program: Program): string {
    for (const statement of program.statements) this.statement(statement);
    return this.lines.length > 0 ? `${this.lines.join("\n")}\n` : "";
  }

  private line(text = ""): void {
    const prefix = INDENT.repeat(this.depth);
    for (const part of text.split("\n")) this.lines.push(prefix + part);
  }

  private typeParams(params: TypeParameter[] | undefined): string {
    return params && params.length > 0 ? `<${params.map((param) => param.name).join(", ")}>` : "";
  }

  // ------------------------------------------------------------ statements

  private statement(statement: Statement): void {
    switch (statement.kind) {
      case "let": {
        const keyword = statement.mutable ? "let" : "const";
        const type = statement.typeAnnotation ? `: ${this.type(statement.typeAnnotation)}` : "";
        const value = statement.value ? ` = ${this.expression(statement.value, 0)}` : "";
        this.line(`${keyword} ${statement.name}${type}${value};`);
        return;
      }
      case "fn": {
        const params = statement.params
          .map(
            (param) =>
              `${param.name}${param.typeAnnotation ? `: ${this.type(param.typeAnnotation)}` : ""}`,
          )
          .join(", ");
        const returns = statement.returnType ? `: ${this.type(statement.returnType)}` : "";
        this.line(
          `fn ${statement.name}${this.typeParams(statement.typeParams)}(${params})${returns} {`,
        );
        this.depth += 1;
        for (const inner of statement.body.statements) this.statement(inner);
        this.depth -= 1;
        this.line("}");
        return;
      }
      case "interface": {
        this.line(`interface ${statement.name}${this.typeParams(statement.typeParams)} {`);
        this.depth += 1;
        for (const field of statement.fields) {
          const readonly = field.readonly ? "readonly " : "";
          const optional = field.optional ? "?" : "";
          this.line(`${readonly}${field.name}${optional}: ${this.type(field.typeAnnotation)};`);
        }
        this.depth -= 1;
        this.line("}");
        return;
      }
      case "enum": {
        this.line(`enum ${statement.name}${this.typeParams(statement.typeParams)} {`);
        this.depth += 1;
        for (const variant of statement.variants) {
          const payload = variant.payload ? `(${this.type(variant.payload)})` : "";
          this.line(`${variant.name}${payload},`);
        }
        this.depth -= 1;
        this.line("}");
        return;
      }
      case "import":
        this.line(
          `import { ${statement.names.join(", ")} } from ${stringLiteral(statement.source)};`,
        );
        return;
      case "typeAlias":
        this.line(
          `type ${statement.name}${this.typeParams(statement.typeParams)} = ${this.type(statement.value)};`,
        );
        return;
      case "return":
        this.line(statement.value ? `return ${this.expression(statement.value, 0)};` : "return;");
        return;
      case "if":
        this.ifStatement(statement);
        return;
      case "while":
        this.line(`while (${this.expression(statement.condition, 0)}) {`);
        this.depth += 1;
        for (const inner of statement.body.statements) this.statement(inner);
        this.depth -= 1;
        this.line("}");
        return;
      case "forEach":
        this.line(`for (let ${statement.name} of ${this.expression(statement.iterable, 0)}) {`);
        this.depth += 1;
        for (const inner of statement.body.statements) this.statement(inner);
        this.depth -= 1;
        this.line("}");
        return;
      case "block":
        this.line("{");
        this.depth += 1;
        for (const inner of statement.statements) this.statement(inner);
        this.depth -= 1;
        this.line("}");
        return;
      case "expression":
        this.line(`${this.expression(statement.expression, 0)};`);
        return;
    }
  }

  private ifStatement(statement: IfStatement): void {
    this.line(`if (${this.expression(statement.condition, 0)}) {`);
    this.depth += 1;
    for (const inner of statement.thenBranch.statements) this.statement(inner);
    this.depth -= 1;
    const elseBranch = statement.elseBranch;
    if (!elseBranch) {
      this.line("}");
      return;
    }
    this.line("} else {");
    this.depth += 1;
    if (elseBranch.kind === "block") {
      for (const inner of elseBranch.statements) this.statement(inner);
    } else {
      this.statement(elseBranch);
    }
    this.depth -= 1;
    this.line("}");
  }

  // ----------------------------------------------------------- expressions

  private expression(expression: Expression, minPrecedence: number): string {
    switch (expression.kind) {
      case "number":
        return String(expression.value);
      case "string":
        return stringLiteral(expression.value);
      case "boolean":
        return expression.value ? "true" : "false";
      case "identifier":
        return expression.name;
      case "binary": {
        const precedence = PRECEDENCE[expression.operator] ?? 1;
        const left = this.expression(
          expression.left,
          expression.operator === "=" ? precedence + 1 : precedence,
        );
        const right = this.expression(
          expression.right,
          expression.operator === "=" ? precedence : precedence + 1,
        );
        const text = `${left} ${expression.operator} ${right}`;
        return precedence < minPrecedence ? `(${text})` : text;
      }
      case "unary": {
        const operand = this.expression(expression.operand, UNARY);
        const text = `${expression.operator}${operand}`;
        return UNARY < minPrecedence ? `(${text})` : text;
      }
      case "call": {
        const args = expression.args.map((arg) => this.expression(arg, 0)).join(", ");
        return `${this.expression(expression.callee, POSTFIX)}(${args})`;
      }
      case "member":
        return `${this.expression(expression.object, POSTFIX)}.${expression.property}`;
      case "try": {
        const text = `${this.expression(expression.value, POSTFIX)}?`;
        return POSTFIX < minPrecedence ? `(${text})` : text;
      }
      case "object":
        return this.object(expression);
      case "match":
        return this.match(expression);
      case "arrow":
        return this.arrow(expression);
      case "error":
        return "<error>";
    }
  }

  private object(expression: ObjectLiteral): string {
    const fields = expression.fields
      .map((field) => `${field.name}: ${this.expression(field.value, 0)}`)
      .join(", ");
    return `${expression.typeName} { ${fields} }`;
  }

  private match(expression: MatchExpression): string {
    const arms = expression.arms.map((arm) => {
      const pattern = this.pattern(arm.pattern);
      const body =
        arm.body.kind === "block" ? this.blockText(arm.body) : this.expression(arm.body, 0);
      return `  ${pattern} => ${body},`;
    });
    return `match ${this.expression(expression.value, 0)} {\n${arms.join("\n")}\n}`;
  }

  private arrow(expression: ArrowFunction): string {
    const single =
      expression.params.length === 1 && expression.params[0]?.typeAnnotation === undefined;
    const params = single
      ? expression.params[0]?.name ?? "_"
      : `(${expression.params
          .map(
            (param) =>
              `${param.name}${param.typeAnnotation ? `: ${this.type(param.typeAnnotation)}` : ""}`,
          )
          .join(", ")})`;
    const returns = expression.returnType ? `: ${this.type(expression.returnType)}` : "";
    const body =
      expression.body.kind === "block"
        ? this.blockText(expression.body)
        : this.expression(expression.body, 0);
    return `${params}${returns} => ${body}`;
  }

  /** Formats a nested block on its own, then indents it one level. */
  private blockText(block: BlockStatement): string {
    const formatter = new Formatter();
    for (const statement of block.statements) formatter.statement(statement);
    if (formatter.lines.length === 0) return "{ }";
    return `{\n${formatter.lines.map((line) => `  ${line}`).join("\n")}\n}`;
  }

  // ---------------------------------------------------------------- pieces

  private type(node: TypeNode): string {
    if (node.kind === "reference") return `&${this.type(node.to)}`;
    if (node.kind === "union") return node.types.map((member) => this.type(member)).join(" | ");
    if (node.kind === "literalType") {
      return node.literalKind === "string" ? stringLiteral(String(node.value)) : String(node.value);
    }
    const args =
      node.args && node.args.length > 0
        ? `<${node.args.map((arg) => this.type(arg)).join(", ")}>`
        : "";
    return `${node.name}${args}`;
  }

  private pattern(pattern: Pattern): string {
    if (pattern.kind === "wildcard") return "_";
    if (pattern.kind === "variant") {
      return pattern.binding === undefined
        ? pattern.name
        : `${pattern.name}(${pattern.binding})`;
    }
    switch (pattern.type) {
      case "number":
        return String(pattern.value);
      case "string":
        return stringLiteral(String(pattern.value));
      case "bool":
        return pattern.value ? "true" : "false";
    }
  }
}
