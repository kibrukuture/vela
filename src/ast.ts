import type { Span } from "./diagnostics";

/** Everything in the AST carries the source span it was parsed from. */
export interface BaseNode {
  span: Span;
}

export interface Program extends BaseNode {
  kind: "program";
  statements: Statement[];
}

export type Statement =
  | LetStatement
  | FunctionDeclaration
  | InterfaceDeclaration
  | EnumDeclaration
  | ImportDeclaration
  | TypeAliasDeclaration
  | ReturnStatement
  | IfStatement
  | WhileStatement
  | ForEachStatement
  | BlockStatement
  | ExpressionStatement;

export interface BlockStatement extends BaseNode {
  kind: "block";
  statements: Statement[];
}

export interface LetStatement extends BaseNode {
  kind: "let";
  name: string;
  /** `let` is mutable, `const` is not. */
  mutable: boolean;
  typeAnnotation?: TypeNode;
  value?: Expression;
}

export interface Parameter extends BaseNode {
  name: string;
  typeAnnotation?: TypeNode;
}

export interface TypeParameter extends BaseNode {
  name: string;
}

export interface FunctionDeclaration extends BaseNode {
  kind: "fn";
  name: string;
  typeParams?: TypeParameter[];
  params: Parameter[];
  returnType?: TypeNode;
  body: BlockStatement;
}

export interface InterfaceField {
  name: string;
  typeAnnotation: TypeNode;
  optional?: boolean;
  readonly?: boolean;
  span: Span;
}

export interface InterfaceDeclaration extends BaseNode {
  kind: "interface";
  name: string;
  typeParams?: TypeParameter[];
  fields: InterfaceField[];
}

export interface EnumVariant extends BaseNode {
  name: string;
  /** Payload type, when the variant carries data. */
  payload?: TypeNode;
}

export interface EnumDeclaration extends BaseNode {
  kind: "enum";
  name: string;
  typeParams?: TypeParameter[];
  variants: EnumVariant[];
}

/** `import { a, b } from "./file.vela";` */
export interface ImportDeclaration extends BaseNode {
  kind: "import";
  names: string[];
  source: string;
}

/** `type Name<T> = A | B;` */
export interface TypeAliasDeclaration extends BaseNode {
  kind: "typeAlias";
  name: string;
  typeParams?: TypeParameter[];
  value: TypeNode;
}

export interface ReturnStatement extends BaseNode {
  kind: "return";
  value?: Expression;
}

export interface IfStatement extends BaseNode {
  kind: "if";
  condition: Expression;
  thenBranch: BlockStatement;
  elseBranch?: BlockStatement | IfStatement;
}

export interface WhileStatement extends BaseNode {
  kind: "while";
  condition: Expression;
  body: BlockStatement;
}

/** `for (let x of collection) { ... }` */
export interface ForEachStatement extends BaseNode {
  kind: "forEach";
  name: string;
  iterable: Expression;
  body: BlockStatement;
}

export interface ExpressionStatement extends BaseNode {
  kind: "expression";
  expression: Expression;
}

export type Expression =
  | NumberLiteral
  | StringLiteral
  | BooleanLiteral
  | Identifier
  | BinaryExpression
  | UnaryExpression
  | CallExpression
  | MemberExpression
  | ObjectLiteral
  | MatchExpression
  | TryExpression
  | ArrowFunction
  | ErrorExpression;

export interface NumberLiteral extends BaseNode {
  kind: "number";
  value: number;
}

export interface StringLiteral extends BaseNode {
  kind: "string";
  value: string;
}

export interface BooleanLiteral extends BaseNode {
  kind: "boolean";
  value: boolean;
}

export interface Identifier extends BaseNode {
  kind: "identifier";
  name: string;
}

export interface BinaryExpression extends BaseNode {
  kind: "binary";
  operator: string;
  left: Expression;
  right: Expression;
}

export interface UnaryExpression extends BaseNode {
  kind: "unary";
  operator: string;
  operand: Expression;
}

export interface CallExpression extends BaseNode {
  kind: "call";
  callee: Expression;
  args: Expression[];
}

export interface MemberExpression extends BaseNode {
  kind: "member";
  object: Expression;
  property: string;
}

export interface ObjectField {
  name: string;
  value: Expression;
  span: Span;
}

export interface ObjectLiteral extends BaseNode {
  kind: "object";
  typeName: string;
  fields: ObjectField[];
}

export type Pattern = WildcardPattern | LiteralPattern | VariantPattern;

export interface WildcardPattern extends BaseNode {
  kind: "wildcard";
}

export interface LiteralPattern extends BaseNode {
  kind: "literal";
  type: "number" | "string" | "bool";
  value: number | string | boolean;
}

export interface VariantPattern extends BaseNode {
  kind: "variant";
  name: string;
  /** Name the payload is bound to, as in `Some(value)`. */
  binding?: string;
}

export interface MatchArm {
  pattern: Pattern;
  body: Expression | BlockStatement;
  span: Span;
}

export interface MatchExpression extends BaseNode {
  kind: "match";
  value: Expression;
  arms: MatchArm[];
}

/** Postfix `?`: propagates None/Err from the enclosing function. */
export interface TryExpression extends BaseNode {
  kind: "try";
  value: Expression;
}

export interface ArrowFunction extends BaseNode {
  kind: "arrow";
  params: Parameter[];
  returnType?: TypeNode;
  body: BlockStatement | Expression;
}

/** Placeholder produced when the parser cannot make sense of an expression. */
export interface ErrorExpression extends BaseNode {
  kind: "error";
}

export type TypeNode = NamedType | ReferenceTypeNode | UnionTypeNode | LiteralTypeNode;

export interface NamedType extends BaseNode {
  kind: "named";
  name: string;
  /** Type arguments, as in `Box<number>`. */
  args?: TypeNode[];
}

export interface ReferenceTypeNode extends BaseNode {
  kind: "reference";
  to: TypeNode;
}

/** `A | B` */
export interface UnionTypeNode extends BaseNode {
  kind: "union";
  types: TypeNode[];
}

/** `"read"`, `42` or `true` used as a type. */
export interface LiteralTypeNode extends BaseNode {
  kind: "literalType";
  literalKind: "number" | "string" | "bool";
  value: number | string | boolean;
}
