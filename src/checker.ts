import type { Diagnostic, Span } from "./diagnostics";
import { diagnostic } from "./diagnostics";
import type {
  BlockStatement,
  Expression,
  FunctionDeclaration,
  LetStatement,
  Program,
  ReturnStatement,
  Statement,
  TypeNode,
  TypeParameter,
} from "./ast";

/** The static type of a Vela expression or symbol. */
export type Type =
  | PrimitiveType
  | InterfaceType
  | EnumType
  | FunctionType
  | ReferenceType
  | TypeParamType
  | ThreadType
  | MutexType
  | ArcType
  | ChannelType
  | VecType
  | MapType
  | SetType
  | SocketType
  | ProcessType
  | WindowType
  | PtyType
  | FileStatType
  | RegexType
  | UnionType
  | LiteralType
  | JsonType
  | ErrorType;

export interface PrimitiveType {
  kind: "number" | "string" | "bool" | "void";
}

export interface InterfaceType {
  kind: "interface";
  name: string;
  args: Type[];
}

/** A sum type declared with `enum`. */
export interface EnumType {
  kind: "enum";
  name: string;
  args: Type[];
}

export interface FunctionType {
  kind: "function";
  params: Type[];
  returnType: Type;
  /** Type parameters of a generic function, instantiated at call sites. */
  typeParams?: string[];
}

/** A borrowed view of a value, written `&T`. */
export interface ReferenceType {
  kind: "reference";
  to: Type;
}

/** A type parameter such as `T`, before instantiation. */
export interface TypeParamType {
  kind: "typeParam";
  name: string;
}

/** Handle to an OS thread created by `thread.spawn`. */
export interface ThreadType {
  kind: "thread";
}

/** A pthread mutex guarding shared state. */
export interface MutexType {
  kind: "mutex";
}

/** An atomically reference-counted pointer to a value. */
export interface ArcType {
  kind: "arc";
  inner: Type;
}

/** A single-slot channel carrying values of one type between threads. */
export interface ChannelType {
  kind: "channel";
  inner: Type;
}

/** A heap-backed growable list of one element type. */
export interface VecType {
  kind: "vec";
  inner: Type;
}

/** An associative collection from one key type to one value type. */
export interface MapType {
  kind: "map";
  key: Type;
  value: Type;
}

/** A collection of unique values. */
export interface SetType {
  kind: "set";
  inner: Type;
}

/** A TCP socket file descriptor. */
export interface SocketType {
  kind: "socket";
}

/** A child process handle (pid). */
export interface ProcessType {
  kind: "process";
}

/** An SDL-backed UI window handle. */
export interface WindowType {
  kind: "window";
}

/** A pseudo-terminal master/slave pair. */
export interface PtyType {
  kind: "pty";
}

/** Metadata for one filesystem path. */
export interface FileStatType {
  kind: "fileStat";
}

/** A compiled regular expression. */
export interface RegexType {
  kind: "regex";
}

/** `A | B`: one of several types. */
export interface UnionType {
  kind: "union";
  types: Type[];
}

/** `"read"`, `42` or `true` as a type. */
export interface LiteralType {
  kind: "literal";
  literalKind: "number" | "string" | "bool";
  value: number | string | boolean;
}

/** A parsed JSON value handle. */
export interface JsonType {
  kind: "json";
}

/** Sentinel that suppresses cascading errors. */
export interface ErrorType {
  kind: "error";
}

const NUMBER: Type = { kind: "number" };
const STRING: Type = { kind: "string" };
const BOOL: Type = { kind: "bool" };
const VOID: Type = { kind: "void" };
const THREAD: Type = { kind: "thread" };
const MUTEX: Type = { kind: "mutex" };
const SOCKET: Type = { kind: "socket" };
const PROCESS: Type = { kind: "process" };
const WINDOW: Type = { kind: "window" };
const PTY: Type = { kind: "pty" };
const JSON: Type = { kind: "json" };
const FILE_STAT: Type = { kind: "fileStat" };
const REGEX: Type = { kind: "regex" };
const ERROR: Type = { kind: "error" };

/** Map keys and Set elements need equality, which only these provide. */
function comparableKey(type: Type): boolean {
  return (
    type.kind === "number" ||
    type.kind === "bool" ||
    type.kind === "string" ||
    type.kind === "typeParam" ||
    type.kind === "error"
  );
}

/** The primitive a literal type belongs to. */
function primitiveFor(kind: "number" | "string" | "bool"): Type {
  if (kind === "number") return NUMBER;
  if (kind === "string") return STRING;
  return BOOL;
}

export function typeToString(type: Type): string {
  switch (type.kind) {
    case "number":
    case "string":
    case "bool":
    case "void":
      return type.kind;
    case "interface":
      return type.args.length > 0
        ? `${type.name}<${type.args.map(typeToString).join(", ")}>`
        : type.name;
    case "enum":
      return type.args.length > 0
        ? `${type.name}<${type.args.map(typeToString).join(", ")}>`
        : type.name;
    case "function":
      return `(${type.params.map(typeToString).join(", ")}) -> ${typeToString(type.returnType)}`;
    case "reference":
      return `&${typeToString(type.to)}`;
    case "typeParam":
      return type.name;
    case "thread":
      return "Thread";
    case "mutex":
      return "Mutex";
    case "arc":
      return `Arc<${typeToString(type.inner)}>`;
    case "channel":
      return `Channel<${typeToString(type.inner)}>`;
    case "vec":
      return `Vec<${typeToString(type.inner)}>`;
    case "map":
      return `Map<${typeToString(type.key)}, ${typeToString(type.value)}>`;
    case "set":
      return `Set<${typeToString(type.inner)}>`;
    case "socket":
      return "Socket";
    case "process":
      return "Process";
    case "window":
      return "Window";
    case "pty":
      return "Pty";
    case "union":
      return type.types.map(typeToString).join(" | ");
    case "literal":
      return type.literalKind === "string" ? `"${String(type.value)}"` : String(type.value);
    case "json":
      return "Json";
    case "fileStat":
      return "FileStat";
    case "regex":
      return "Regex";
    case "error":
      return "<error>";
  }
}

/** Replaces type parameters by their instantiation mapping. */
export function substitute(type: Type, mapping: ReadonlyMap<string, Type>): Type {  switch (type.kind) {
    case "typeParam":
      return mapping.get(type.name) ?? type;
    case "interface":
      return {
        kind: "interface",
        name: type.name,
        args: type.args.map((arg) => substitute(arg, mapping)),
      };
    case "enum":
      return {
        kind: "enum",
        name: type.name,
        args: type.args.map((arg) => substitute(arg, mapping)),
      };
    case "function": {
      const result: FunctionType = {
        kind: "function",
        params: type.params.map((param) => substitute(param, mapping)),
        returnType: substitute(type.returnType, mapping),
      };
      if (type.typeParams) result.typeParams = type.typeParams;
      return result;
    }
    case "reference":
      return { kind: "reference", to: substitute(type.to, mapping) };
    case "union":
      return { kind: "union", types: type.types.map((member) => substitute(member, mapping)) };
    case "literal":
      return type;
    case "arc":
      return { kind: "arc", inner: substitute(type.inner, mapping) };
    case "channel":
      return { kind: "channel", inner: substitute(type.inner, mapping) };
    case "vec":
      return { kind: "vec", inner: substitute(type.inner, mapping) };
    case "map":
      return {
        kind: "map",
        key: substitute(type.key, mapping),
        value: substitute(type.value, mapping),
      };
    case "set":
      return { kind: "set", inner: substitute(type.inner, mapping) };
    default:
      return type;
  }
}

/** Collects type parameters of `pattern` that appear in `actual`. */
export function inferType(pattern: Type, actual: Type, mapping: Map<string, Type>): void {
  if (pattern.kind === "typeParam") {
    if (!mapping.has(pattern.name)) mapping.set(pattern.name, actual);
    return;
  }
  if (pattern.kind === "interface" && actual.kind === "interface" && pattern.name === actual.name) {
    pattern.args.forEach((arg, i) => {
      const other = actual.args[i];
      if (other) inferType(arg, other, mapping);
    });
    return;
  }
  if (pattern.kind === "enum" && actual.kind === "enum" && pattern.name === actual.name) {
    pattern.args.forEach((arg, i) => {
      const other = actual.args[i];
      if (other) inferType(arg, other, mapping);
    });
    return;
  }
  if (pattern.kind === "vec" && actual.kind === "vec") {
    inferType(pattern.inner, actual.inner, mapping);
    return;
  }
  if (pattern.kind === "arc" && actual.kind === "arc") {
    inferType(pattern.inner, actual.inner, mapping);
    return;
  }
  if (pattern.kind === "channel" && actual.kind === "channel") {
    inferType(pattern.inner, actual.inner, mapping);
    return;
  }
  if (pattern.kind === "map" && actual.kind === "map") {
    inferType(pattern.key, actual.key, mapping);
    inferType(pattern.value, actual.value, mapping);
    return;
  }
  if (pattern.kind === "set" && actual.kind === "set") {
    inferType(pattern.inner, actual.inner, mapping);
    return;
  }
  if (pattern.kind === "reference" && actual.kind === "reference") {
    inferType(pattern.to, actual.to, mapping);
    return;
  }
  if (pattern.kind === "function" && actual.kind === "function") {
    pattern.params.forEach((param, i) => {
      const other = actual.params[i];
      if (other) inferType(param, other, mapping);
    });
    inferType(pattern.returnType, actual.returnType, mapping);
  }
}

interface SymbolInfo {
  name: string;
  type: Type;
  mutable: boolean;
  span: Span;
}

/** Lexical scope: a map of symbols with a parent chain. */
class Scope {
  private readonly symbols = new Map<string, SymbolInfo>();
  private readonly parent: Scope | null;

  constructor(parent: Scope | null = null) {
    this.parent = parent;
  }

  /** Declares a symbol. Returns the existing symbol when the name is taken. */
  declare(symbol: SymbolInfo): SymbolInfo | undefined {
    const existing = this.symbols.get(symbol.name);
    if (existing) return existing;
    this.symbols.set(symbol.name, symbol);
    return undefined;
  }

  lookup(name: string): SymbolInfo | undefined {
    const own = this.symbols.get(name);
    if (own) return own;
    return this.parent?.lookup(name);
  }
}

interface FunctionContext {
  /** Declared return type, when the function has an annotation. */
  expected: Type | undefined;
  /** Types of returned expressions, used to infer a return type. */
  returns: Type[];
}

export interface CheckResult {
  diagnostics: Diagnostic[];
}

/** Declared interface: its type parameters and fields (which may use them). */
interface FieldInfo {
  type: Type;
  optional: boolean;
  readonly: boolean;
}

interface InterfaceInfo {
  typeParams: TypeParameter[];
  fields: Map<string, FieldInfo>;
}

/** Declared enum: its type parameters and payload variants. */
interface VariantInfo {
  name: string;
  enumName: string;
  payload?: Type;
  span: Span;
}

interface EnumInfo {
  typeParams: TypeParameter[];
  variants: Map<string, VariantInfo>;
}

/** Declared type alias, expanded on use. */
interface AliasInfo {
  typeParams: TypeParameter[];
  value: TypeNode;
}

/** Resolves names and checks the types of a parsed Vela program. */
export class Checker {
  private readonly diagnostics: Diagnostic[] = [];
  private readonly interfaces = new Map<string, InterfaceInfo>();
  private readonly enums = new Map<string, EnumInfo>();
  private readonly aliases = new Map<string, AliasInfo>();
  private readonly aliasStack = new Set<string>();
  private readonly variants = new Map<string, VariantInfo>();
  private readonly functions: FunctionContext[] = [];
  /** Type parameters visible in the declaration being checked. */
  private typeParams = new Map<string, Type>();
  /** Types of checked nodes, consumed by later passes such as the ownership checker. */
  readonly types = new Map<object, Type>();

  check(program: Program): CheckResult {
    this.registerDeclarations(program.statements);
    this.resolveInterfaces(program.statements);
    this.resolveEnums(program.statements);
    const scope = new Scope();
    this.declareVariantConstructors(scope);
    for (const statement of program.statements) {
      this.checkStatement(statement, scope);
    }
    return { diagnostics: this.diagnostics };
  }

  // --------------------------------------------------------------- helpers

  private error(message: string, span: Span): void {
    this.diagnostics.push(diagnostic("error", message, span));
  }

  /** Makes `params` visible as opaque type parameters while `run` executes. */
  private withTypeParams<T>(params: readonly TypeParameter[], run: () => T): T {
    const saved = this.typeParams;
    const next = new Map(saved);
    for (const param of params) next.set(param.name, { kind: "typeParam", name: param.name });
    this.typeParams = next;
    try {
      return run();
    } finally {
      this.typeParams = saved;
    }
  }

  /** Collects type parameters of `pattern` that appear in `actual`. */
  private infer(pattern: Type, actual: Type, mapping: Map<string, Type>): void {
    inferType(pattern, actual, mapping);
  }

  private resolveType(node: TypeNode): Type {
    if (node.kind === "union") {
      const members: Type[] = [];
      for (const member of node.types) {
        const resolved = this.resolveType(member);
        if (resolved.kind === "union") members.push(...resolved.types);
        else members.push(resolved);
      }
      const unique: Type[] = [];
      for (const member of members) {
        if (!unique.some((existing) => typeToString(existing) === typeToString(member))) {
          unique.push(member);
        }
      }
      return { kind: "union", types: unique };
    }
    if (node.kind === "literalType") {
      return { kind: "literal", literalKind: node.literalKind, value: node.value };
    }
    if (node.kind === "reference") {
      return { kind: "reference", to: this.resolveType(node.to) };
    }
    switch (node.name) {
      case "number":
        return NUMBER;
      case "string":
        return STRING;
      case "bool":
        return BOOL;
      case "void":
        return VOID;
      default: {
        const param = this.typeParams.get(node.name);
        if (param) {
          if (node.args && node.args.length > 0) {
            this.error(`type parameter '${node.name}' cannot take type arguments`, node.span);
          }
          return param;
        }
        const alias = this.aliases.get(node.name);
        if (alias) {
          if (this.aliasStack.has(node.name)) {
            this.error(`recursive type alias '${node.name}'`, node.span);
            return ERROR;
          }
          const args = (node.args ?? []).map((arg) => this.resolveType(arg));
          if (args.length !== alias.typeParams.length) {
            this.error(
              `type alias '${node.name}' expects ${alias.typeParams.length} type argument(s), got ${args.length}`,
              node.span,
            );
          }
          this.aliasStack.add(node.name);
          const saved = this.typeParams;
          const next = new Map(saved);
          alias.typeParams.forEach((paramNode, i) => next.set(paramNode.name, args[i] ?? ERROR));
          this.typeParams = next;
          const resolved = this.resolveType(alias.value);
          this.typeParams = saved;
          this.aliasStack.delete(node.name);
          return resolved;
        }
        if (node.name === "Channel" || node.name === "Arc" || node.name === "Vec") {
          const args = (node.args ?? []).map((arg) => this.resolveType(arg));
          if (args.length !== 1) {
            this.error(
              `type '${node.name}' expects 1 type argument(s), got ${args.length}`,
              node.span,
            );
          }
          const inner = args[0] ?? ERROR;
          if (node.name === "Channel") return { kind: "channel", inner };
          if (node.name === "Arc") return { kind: "arc", inner };
          return { kind: "vec", inner };
        }
        if (node.name === "Map" || node.name === "Set") {
          const args = (node.args ?? []).map((arg) => this.resolveType(arg));
          const expected = node.name === "Map" ? 2 : 1;
          if (args.length !== expected) {
            this.error(
              `type '${node.name}' expects ${expected} type argument(s), got ${args.length}`,
              node.span,
            );
          }
          if (node.name === "Map") {
            if (!comparableKey(args[0] ?? ERROR)) {
              this.error("'Map' keys must be number, bool or string", node.span);
            }
            return { kind: "map", key: args[0] ?? ERROR, value: args[1] ?? ERROR };
          }
          if (!comparableKey(args[0] ?? ERROR)) {
            this.error("'Set' elements must be number, bool or string", node.span);
          }
          return { kind: "set", inner: args[0] ?? ERROR };
        }
        const simpleTypes: Record<string, Type> = {
          Mutex: MUTEX,
          Thread: THREAD,
          Window: WINDOW,
          Socket: SOCKET,
          Process: PROCESS,
          Pty: PTY,
          Json: JSON,
          FileStat: FILE_STAT,
          Regex: REGEX,
        };
        const simpleType = simpleTypes[node.name];
        if (simpleType) {
          if (node.args && node.args.length > 0) {
            this.error(`type '${node.name}' takes no type arguments`, node.span);
          }
          return simpleType;
        }
        const info = this.interfaces.get(node.name);
        if (info) {
          const args = (node.args ?? []).map((arg) => this.resolveType(arg));
          if (args.length !== info.typeParams.length) {
            this.error(
              `type '${node.name}' expects ${info.typeParams.length} type argument(s), got ${args.length}`,
              node.span,
            );
          }
          return {
            kind: "interface",
            name: node.name,
            args: info.typeParams.map((_, i) => args[i] ?? ERROR),
          };
        }
        const enumInfo = this.enums.get(node.name);
        if (enumInfo) {
          const args = (node.args ?? []).map((arg) => this.resolveType(arg));
          if (args.length !== enumInfo.typeParams.length) {
            this.error(
              `type '${node.name}' expects ${enumInfo.typeParams.length} type argument(s), got ${args.length}`,
              node.span,
            );
          }
          return {
            kind: "enum",
            name: node.name,
            args: enumInfo.typeParams.map((_, i) => args[i] ?? ERROR),
          };
        }
        this.error(`unknown type '${node.name}'`, node.span);
        return ERROR;
      }
    }
  }

  /** The literal value of a literal expression, when it is one. */
  private literalOf(
    expression: Expression,
  ): { literalKind: "number" | "string" | "bool"; value: number | string | boolean } | null {
    if (expression.kind === "number") return { literalKind: "number", value: expression.value };
    if (expression.kind === "string") return { literalKind: "string", value: expression.value };
    if (expression.kind === "boolean") return { literalKind: "bool", value: expression.value };
    return null;
  }

  /** Whether a pattern of this type can match the value type. */
  private canMatch(value: Type, pattern: Type): boolean {
    if (value.kind === "union") {
      return value.types.some((member) => this.canMatch(member, pattern));
    }
    if (pattern.kind === "literal" && value.kind === "literal") {
      return pattern.literalKind === value.literalKind && pattern.value === value.value;
    }
    return this.isAssignable(value, pattern) || this.isAssignable(pattern, value);
  }

  private unionMemberCovered(member: Type, seen: Set<string>, variants: Set<string>): boolean {
    if (member.kind === "literal") {
      return seen.has(`${member.literalKind}:${String(member.value)}`);
    }
    if (member.kind === "bool") {
      return seen.has("bool:true") && seen.has("bool:false");
    }
    if (member.kind === "enum") {
      const info = this.enums.get(member.name);
      if (!info) return false;
      return [...info.variants.keys()].every((name) => variants.has(name));
    }
    return false;
  }

  private isAssignable(target: Type, source: Type): boolean {
    if (target.kind === "error" || source.kind === "error") return true;
    if (target.kind === "union") {
      if (source.kind === "union") {
        return source.types.every((member) => this.isAssignable(target, member));
      }
      return target.types.some((member) => this.isAssignable(member, source));
    }
    if (source.kind === "union") {
      return source.types.every((member) => this.isAssignable(target, member));
    }
    if (target.kind === "literal" && source.kind === "literal") {
      return target.literalKind === source.literalKind && target.value === source.value;
    }
    if (target.kind === "literal") {
      return false;
    }
    if (source.kind === "literal") {
      return this.isAssignable(target, primitiveFor(source.literalKind));
    }
    if (target.kind !== source.kind) return false;
    if (target.kind === "interface" && source.kind === "interface") {
      if (target.name !== source.name || target.args.length !== source.args.length) return false;
      return target.args.every((arg, i) => this.isAssignable(arg, source.args[i] ?? ERROR));
    }
    if (target.kind === "enum" && source.kind === "enum") {
      if (target.name !== source.name || target.args.length !== source.args.length) return false;
      return target.args.every((arg, i) => this.isAssignable(arg, source.args[i] ?? ERROR));
    }
    if (target.kind === "typeParam" && source.kind === "typeParam") {
      return target.name === source.name;
    }
    if (target.kind === "function" && source.kind === "function") {
      if (target.params.length !== source.params.length) return false;
      const paramsMatch = target.params.every((param, i) =>
        this.isAssignable(param, source.params[i] ?? ERROR),
      );
      return paramsMatch && this.isAssignable(target.returnType, source.returnType);
    }
    if (target.kind === "reference" && source.kind === "reference") {
      return this.isAssignable(target.to, source.to);
    }
    if (target.kind === "arc" && source.kind === "arc") {
      return this.isAssignable(target.inner, source.inner);
    }
    if (target.kind === "channel" && source.kind === "channel") {
      return this.isAssignable(target.inner, source.inner);
    }
    if (target.kind === "vec" && source.kind === "vec") {
      return this.isAssignable(target.inner, source.inner);
    }
    if (target.kind === "map" && source.kind === "map") {
      return (
        this.isAssignable(target.key, source.key) &&
        this.isAssignable(target.value, source.value)
      );
    }
    if (target.kind === "set" && source.kind === "set") {
      return this.isAssignable(target.inner, source.inner);
    }
    return true;
  }

  private requireBool(type: Type, span: Span, what: string): void {
    if (type.kind === "error" || type.kind === "bool") return;
    this.error(`expected ${what} to be 'bool', got '${typeToString(type)}'`, span);
  }

  /** Members of Option and Result, implemented by the backend. */
  private enumMember(object: EnumType, property: string): FunctionType | null {
    if (object.name === "Option" && object.args.length >= 1) {
      const inner = object.args[0] ?? ERROR;
      const u: Type = { kind: "typeParam", name: "U" };
      const optionU: Type = { kind: "enum", name: "Option", args: [u] };
      if (property === "map") {
        return {
          kind: "function",
          typeParams: ["U"],
          params: [{ kind: "function", params: [inner], returnType: u }],
          returnType: optionU,
        };
      }
      if (property === "andThen") {
        return {
          kind: "function",
          typeParams: ["U"],
          params: [{ kind: "function", params: [inner], returnType: optionU }],
          returnType: optionU,
        };
      }
      if (property === "unwrapOr") {
        return { kind: "function", params: [inner], returnType: inner };
      }
      if (property === "okOr") {
        const e: Type = { kind: "typeParam", name: "E" };
        return {
          kind: "function",
          typeParams: ["E"],
          params: [e],
          returnType: { kind: "enum", name: "Result", args: [inner, e] },
        };
      }
    }
    if (object.name === "Result" && object.args.length >= 2) {
      const ok = object.args[0] ?? ERROR;
      const err = object.args[1] ?? ERROR;
      const u: Type = { kind: "typeParam", name: "U" };
      const resultU: Type = { kind: "enum", name: "Result", args: [u, err] };
      if (property === "map") {
        return {
          kind: "function",
          typeParams: ["U"],
          params: [{ kind: "function", params: [ok], returnType: u }],
          returnType: resultU,
        };
      }
      if (property === "andThen") {
        return {
          kind: "function",
          typeParams: ["U"],
          params: [{ kind: "function", params: [ok], returnType: resultU }],
          returnType: resultU,
        };
      }
      if (property === "unwrapOr") {
        return { kind: "function", params: [ok], returnType: ok };
      }
      if (property === "okOr") {
        return { kind: "function", params: [ok], returnType: ok };
      }
      if (property === "mapErr") {
        const f: Type = { kind: "typeParam", name: "F" };
        return {
          kind: "function",
          typeParams: ["F"],
          params: [{ kind: "function", params: [err], returnType: f }],
          returnType: { kind: "enum", name: "Result", args: [ok, f] },
        };
      }
      if (property === "isOk" || property === "isErr") {
        return { kind: "function", params: [], returnType: BOOL };
      }
    }
    return null;
  }

  /** Members of the builtin `ui` namespace (SDL shim). */
  private uiMember(name: string): FunctionType | null {
    switch (name) {
      case "window":
        return { kind: "function", params: [NUMBER, NUMBER, STRING], returnType: WINDOW };
      case "frame":
        return { kind: "function", params: [WINDOW, NUMBER], returnType: VOID };
      case "rect":
        return {
          kind: "function",
          params: [WINDOW, NUMBER, NUMBER, NUMBER, NUMBER, NUMBER],
          returnType: VOID,
        };
      case "rectA":
        return {
          kind: "function",
          params: [WINDOW, NUMBER, NUMBER, NUMBER, NUMBER, NUMBER, NUMBER],
          returnType: VOID,
        };
      case "circle":
        return {
          kind: "function",
          params: [WINDOW, NUMBER, NUMBER, NUMBER, NUMBER],
          returnType: VOID,
        };
      case "roundRect":
        return {
          kind: "function",
          params: [WINDOW, NUMBER, NUMBER, NUMBER, NUMBER, NUMBER, NUMBER],
          returnType: VOID,
        };
      case "text":
        return { kind: "function", params: [WINDOW], returnType: STRING };
      case "drawText":
        return {
          kind: "function",
          params: [WINDOW, NUMBER, NUMBER, STRING, NUMBER],
          returnType: VOID,
        };
      case "present":
        return { kind: "function", params: [WINDOW], returnType: VOID };
      case "poll":
        return { kind: "function", params: [WINDOW], returnType: NUMBER };
      case "pixel":
        return { kind: "function", params: [WINDOW, NUMBER, NUMBER], returnType: NUMBER };
      case "save":
        return { kind: "function", params: [WINDOW, STRING], returnType: BOOL };
      case "mouseX":
      case "mouseY":
      case "mouseDown":
        return { kind: "function", params: [], returnType: NUMBER };
      case "width":
      case "height":
        return { kind: "function", params: [WINDOW], returnType: NUMBER };
      case "key":
        return { kind: "function", params: [WINDOW], returnType: NUMBER };
      default:
        return null;
    }
  }

  /** Types of the stdlib-free builtin functions, unless shadowed. */
  private ioBuiltin(name: string, scope: Scope): FunctionType | null {
    if (scope.lookup(name) !== undefined) return null;
    switch (name) {
      case "readFile":
        return { kind: "function", params: [STRING], returnType: STRING };
      case "readDir":
        return {
          kind: "function",
          params: [STRING],
          returnType: { kind: "vec", inner: STRING },
        };
      case "writeFile":
        return { kind: "function", params: [STRING, STRING], returnType: BOOL };
      case "exists":
        return { kind: "function", params: [STRING], returnType: BOOL };
      case "isDir":
        return { kind: "function", params: [STRING], returnType: BOOL };
      case "readLine":
        return { kind: "function", params: [], returnType: STRING };
      case "readAll":
        return { kind: "function", params: [], returnType: STRING };
      case "write":
      case "ewrite":
        return { kind: "function", params: [STRING], returnType: VOID };
      case "flush":
        return { kind: "function", params: [], returnType: VOID };
      case "eprint":
        return { kind: "function", params: [STRING], returnType: VOID };
      case "exit":
        return { kind: "function", params: [NUMBER], returnType: VOID };
      case "argCount":
        return { kind: "function", params: [], returnType: NUMBER };
      case "args":
        return { kind: "function", params: [NUMBER], returnType: STRING };
      case "now":
        return { kind: "function", params: [], returnType: NUMBER };
      case "sleep":
        return { kind: "function", params: [NUMBER], returnType: VOID };
      case "listen":
        return { kind: "function", params: [NUMBER], returnType: SOCKET };
      case "connect":
        return { kind: "function", params: [NUMBER], returnType: SOCKET };
      case "accept":
        return { kind: "function", params: [SOCKET], returnType: SOCKET };
      case "send":
        return { kind: "function", params: [SOCKET, STRING], returnType: BOOL };
      case "receive":
        return { kind: "function", params: [SOCKET], returnType: STRING };
      case "close":
        return { kind: "function", params: [SOCKET], returnType: VOID };
      case "spawn":
        return { kind: "function", params: [STRING], returnType: PROCESS };
      case "wait":
        return { kind: "function", params: [PROCESS], returnType: NUMBER };
      case "kill":
        return { kind: "function", params: [PROCESS], returnType: BOOL };
      case "stringLength":
        return { kind: "function", params: [STRING], returnType: NUMBER };
      case "substring":
        return { kind: "function", params: [STRING, NUMBER, NUMBER], returnType: STRING };
      case "find":
        return { kind: "function", params: [STRING, STRING], returnType: NUMBER };
      case "trim":
        return { kind: "function", params: [STRING], returnType: STRING };
      case "parseNumber":
        return { kind: "function", params: [STRING], returnType: NUMBER };
      case "getenv":
        return { kind: "function", params: [STRING], returnType: STRING };
      case "setEnv":
        return { kind: "function", params: [STRING, STRING], returnType: BOOL };
      case "toString":
        return { kind: "function", params: [NUMBER], returnType: STRING };
      case "lowercase":
        return { kind: "function", params: [STRING], returnType: STRING };
      case "ptyOpen":
        return { kind: "function", params: [], returnType: PTY };
      case "ptySpawn":
        return { kind: "function", params: [PTY, STRING], returnType: PROCESS };
      case "ptyRead":
        return { kind: "function", params: [PTY], returnType: STRING };
      case "ptyWrite":
        return { kind: "function", params: [PTY, STRING], returnType: BOOL };
      case "ptyClose":
        return { kind: "function", params: [PTY], returnType: VOID };
      case "parseJson":
        return { kind: "function", params: [STRING], returnType: JSON };
      case "stringifyJson":
        return { kind: "function", params: [JSON], returnType: STRING };
      case "jsonKind":
        return { kind: "function", params: [JSON], returnType: STRING };
      case "jsonGet":
        return { kind: "function", params: [JSON, STRING], returnType: JSON };
      case "jsonAt":
        return { kind: "function", params: [JSON, NUMBER], returnType: JSON };
      case "jsonLength":
        return { kind: "function", params: [JSON], returnType: NUMBER };
      case "jsonString":
        return { kind: "function", params: [JSON], returnType: STRING };
      case "jsonNumber":
        return { kind: "function", params: [JSON], returnType: NUMBER };
      case "jsonBool":
        return { kind: "function", params: [JSON], returnType: BOOL };
      case "jsonText":
        return { kind: "function", params: [STRING], returnType: JSON };
      case "jsonNumberValue":
        return { kind: "function", params: [NUMBER], returnType: JSON };
      case "jsonBoolValue":
        return { kind: "function", params: [BOOL], returnType: JSON };
      case "jsonNullValue":
        return { kind: "function", params: [], returnType: JSON };
      case "jsonArrayValue":
        return { kind: "function", params: [], returnType: JSON };
      case "jsonObjectValue":
        return { kind: "function", params: [], returnType: JSON };
      case "jsonAppend":
        return { kind: "function", params: [JSON, JSON], returnType: VOID };
      case "jsonInsert":
        return { kind: "function", params: [JSON, STRING, JSON], returnType: VOID };
      case "abs":
        return { kind: "function", params: [NUMBER], returnType: NUMBER };
      case "min":
      case "max":
      case "pow":
        return { kind: "function", params: [NUMBER, NUMBER], returnType: NUMBER };
      case "floor":
      case "ceil":
      case "round":
      case "sqrt":
        return { kind: "function", params: [NUMBER], returnType: NUMBER };
      case "random":
        return { kind: "function", params: [], returnType: NUMBER };
      case "sha256":
        return { kind: "function", params: [STRING], returnType: STRING };
      case "randomBytes":
        return { kind: "function", params: [NUMBER], returnType: STRING };
      case "panic":
        return { kind: "function", params: [STRING], returnType: VOID };
      case "append":
        return { kind: "function", params: [STRING, STRING], returnType: BOOL };
      case "mkdir":
      case "remove":
        return { kind: "function", params: [STRING], returnType: BOOL };
      case "rename":
        return { kind: "function", params: [STRING, STRING], returnType: BOOL };
      case "stat":
        return { kind: "function", params: [STRING], returnType: FILE_STAT };
      case "statExists":
      case "statIsDir":
        return { kind: "function", params: [FILE_STAT], returnType: BOOL };
      case "statSize":
      case "statModified":
        return { kind: "function", params: [FILE_STAT], returnType: NUMBER };
      case "compileRegex":
        return { kind: "function", params: [STRING], returnType: REGEX };
      case "regexValid":
        return { kind: "function", params: [REGEX], returnType: BOOL };
      case "regexMatches":
        return { kind: "function", params: [REGEX, STRING], returnType: BOOL };
      case "regexFind":
        return { kind: "function", params: [REGEX, STRING], returnType: STRING };
      case "regexReplace":
        return { kind: "function", params: [REGEX, STRING, STRING], returnType: STRING };
      default:
        return null;
    }
  }

  /** Narrows a unit variant's open type using the expected type of its context. */
  private refine(expression: Expression, actual: Type, expected: Type | undefined): Type {
    if (!expected) return actual;
    if (expected.kind === "union") {
      const literal = this.literalOf(expression);
      if (literal) {
        for (const member of expected.types) {
          if (
            member.kind === "literal" &&
            member.literalKind === literal.literalKind &&
            member.value === literal.value
          ) {
            this.types.set(expression, member);
            return member;
          }
        }
      }
    }
    if (actual.kind === "channel" && expected.kind === "channel") {
      this.types.set(expression, expected);
      return expected;
    }
    if (actual.kind === "vec" && expected.kind === "vec") {
      this.types.set(expression, expected);
      return expected;
    }
    if (actual.kind === "map" && expected.kind === "map") {
      this.types.set(expression, expected);
      return expected;
    }
    if (actual.kind === "set" && expected.kind === "set") {
      this.types.set(expression, expected);
      return expected;
    }
    if (
      actual.kind === "enum" &&
      expected.kind === "enum" &&
      actual.name === expected.name &&
      actual.args.some((arg) => arg.kind === "error")
    ) {
      this.types.set(expression, expected);
      return expected;
    }
    return actual;
  }

  // ---------------------------------------------------------------- types

  /** Registers interface and enum names before any member is resolved. */
  private registerDeclarations(statements: Statement[]): void {
    for (const statement of statements) {
      if (statement.kind === "interface") {
        if (
          this.interfaces.has(statement.name) ||
          this.enums.has(statement.name) ||
          this.aliases.has(statement.name)
        ) {
          this.error(`'${statement.name}' is already declared in this scope`, statement.span);
          continue;
        }
        this.interfaces.set(statement.name, {
          typeParams: statement.typeParams ?? [],
          fields: new Map(),
        });
      } else if (statement.kind === "enum") {
        if (
          this.enums.has(statement.name) ||
          this.interfaces.has(statement.name) ||
          this.aliases.has(statement.name)
        ) {
          this.error(`'${statement.name}' is already declared in this scope`, statement.span);
          continue;
        }
        this.enums.set(statement.name, {
          typeParams: statement.typeParams ?? [],
          variants: new Map(),
        });
      } else if (statement.kind === "typeAlias") {
        if (
          this.aliases.has(statement.name) ||
          this.interfaces.has(statement.name) ||
          this.enums.has(statement.name)
        ) {
          this.error(`'${statement.name}' is already declared in this scope`, statement.span);
          continue;
        }
        this.aliases.set(statement.name, {
          typeParams: statement.typeParams ?? [],
          value: statement.value,
        });
      }
    }
  }

  private resolveInterfaces(statements: Statement[]): void {
    const seen = new Set<string>();
    for (const statement of statements) {
      if (statement.kind !== "interface" || seen.has(statement.name)) continue;
      seen.add(statement.name);
      const info = this.interfaces.get(statement.name);
      if (!info) continue;
      this.withTypeParams(info.typeParams, () => {
        for (const field of statement.fields) {
          if (info.fields.has(field.name)) {
            this.error(`duplicate field '${field.name}' in '${statement.name}'`, field.span);
            continue;
          }
          const resolved = this.resolveType(field.typeAnnotation);
          info.fields.set(field.name, {
            type: resolved,
            optional: field.optional === true,
            readonly: field.readonly === true,
          });
          this.types.set(field, resolved);
        }
      });
    }
  }

  private resolveEnums(statements: Statement[]): void {
    const seen = new Set<string>();
    for (const statement of statements) {
      if (statement.kind !== "enum" || seen.has(statement.name)) continue;
      seen.add(statement.name);
      const info = this.enums.get(statement.name);
      if (!info) continue;
      this.withTypeParams(info.typeParams, () => {
        for (const variant of statement.variants) {
          if (info.variants.has(variant.name)) {
            this.error(`duplicate variant '${variant.name}' in '${statement.name}'`, variant.span);
            continue;
          }
          const payload = variant.payload ? this.resolveType(variant.payload) : undefined;
          if (payload) this.types.set(variant, payload);
          const entry: VariantInfo = {
            name: variant.name,
            enumName: statement.name,
            span: variant.span,
          };
          if (payload) entry.payload = payload;
          info.variants.set(variant.name, entry);
        }
      });
    }
  }

  /** Makes payload variants generic functions and unit variants values. */
  private declareVariantConstructors(scope: Scope): void {
    for (const [enumName, info] of this.enums) {
      const enumArgs = info.typeParams.map(
        (param): Type => ({ kind: "typeParam", name: param.name }),
      );
      for (const variant of info.variants.values()) {
        let type: Type;
        if (variant.payload) {
          type = {
            kind: "function",
            params: [variant.payload],
            returnType: { kind: "enum", name: enumName, args: enumArgs },
            typeParams: info.typeParams.map((param) => param.name),
          };
        } else {
          type = { kind: "enum", name: enumName, args: info.typeParams.map(() => ERROR) };
        }
        const existing = scope.declare({
          name: variant.name,
          type,
          mutable: false,
          span: variant.span,
        });
        if (existing) {
          this.error(`'${variant.name}' is already declared in this scope`, variant.span);
          continue;
        }
        this.variants.set(variant.name, variant);
      }
    }
  }

  // ------------------------------------------------------------ statements

  private checkStatement(statement: Statement, scope: Scope): void {
    switch (statement.kind) {
      case "let":
        this.checkLet(statement, scope);
        return;
      case "fn":
        this.checkFunction(statement, scope);
        return;
      case "interface":
        return; // collected up front
      case "enum":
        return; // collected up front
      case "import":
        return; // resolved by the module linker
      case "typeAlias":
        return; // expanded on use
      case "return":
        this.checkReturn(statement, scope);
        return;
      case "if": {
        const condition = this.checkExpression(statement.condition, scope);
        this.requireBool(condition, statement.condition.span, "'if' condition");
        this.checkBlock(statement.thenBranch, scope);
        if (statement.elseBranch) {
          if (statement.elseBranch.kind === "block") {
            this.checkBlock(statement.elseBranch, scope);
          } else {
            this.checkStatement(statement.elseBranch, scope);
          }
        }
        return;
      }
      case "while": {
        const condition = this.checkExpression(statement.condition, scope);
        this.requireBool(condition, statement.condition.span, "'while' condition");
        this.checkBlock(statement.body, scope);
        return;
      }
      case "forEach": {
        const iterable = this.checkExpression(statement.iterable, scope);
        let element: Type = ERROR;
        if (iterable.kind === "vec" || iterable.kind === "set") {
          element = iterable.inner;
        } else if (iterable.kind === "map") {
          element = iterable.key;
        } else if (iterable.kind !== "error") {
          this.error(`cannot iterate over '${typeToString(iterable)}'`, statement.iterable.span);
        }
        const inner = new Scope(scope);
        inner.declare({ name: statement.name, type: element, mutable: false, span: statement.span });
        this.checkBlock(statement.body, inner);
        return;
      }
      case "block":
        this.checkBlock(statement, scope);
        return;
      case "expression":
        this.checkExpression(statement.expression, scope);
        return;
    }
  }

  private checkLet(statement: LetStatement, scope: Scope): void {
    const declared = statement.typeAnnotation
      ? this.resolveType(statement.typeAnnotation)
      : undefined;
    let initial = statement.value ? this.checkExpression(statement.value, scope) : undefined;
    if (declared && statement.value && initial) {
      initial = this.refine(statement.value, initial, declared);
    }

    let type: Type;
    if (declared && initial) {
      if (!this.isAssignable(declared, initial)) {
        this.error(
          `type mismatch: expected '${typeToString(declared)}', got '${typeToString(initial)}'`,
          statement.value?.span ?? statement.span,
        );
      }
      type = declared;
    } else if (declared) {
      type = declared;
    } else if (initial) {
      type = initial;
    } else {
      this.error(
        `variable '${statement.name}' needs a type annotation or an initializer`,
        statement.span,
      );
      type = ERROR;
    }

    if (!statement.mutable && !statement.value) {
      this.error(`const '${statement.name}' must be initialized`, statement.span);
    }

    this.types.set(statement, type);

    const existing = scope.declare({
      name: statement.name,
      type,
      mutable: statement.mutable,
      span: statement.span,
    });
    if (existing) {
      this.error(`'${statement.name}' is already declared in this scope`, statement.span);
    }
  }

  private checkFunction(statement: FunctionDeclaration, scope: Scope): void {
    this.withTypeParams(statement.typeParams ?? [], () => {
      this.checkFunctionBody(statement, scope);
    });
  }

  private checkFunctionBody(statement: FunctionDeclaration, scope: Scope): void {
    const fnScope = new Scope(scope);
    const paramTypes: Type[] = [];
    for (const param of statement.params) {
      let type: Type = ERROR;
      if (param.typeAnnotation) {
        type = this.resolveType(param.typeAnnotation);
      } else {
        this.error(`parameter '${param.name}' needs a type annotation`, param.span);
      }
      const existing = fnScope.declare({
        name: param.name,
        type,
        mutable: true,
        span: param.span,
      });
      if (existing) {
        this.error(`parameter '${param.name}' is already declared`, param.span);
      }
      this.types.set(param, type);
      paramTypes.push(type);
    }

    const expected = statement.returnType
      ? this.resolveType(statement.returnType)
      : undefined;
    const fnType: FunctionType = {
      kind: "function",
      params: paramTypes,
      returnType: expected ?? VOID,
    };
    if (statement.typeParams && statement.typeParams.length > 0) {
      fnType.typeParams = statement.typeParams.map((param) => param.name);
    }
    this.types.set(statement, fnType);
    // Declared before the body so the function can call itself.
    const existing = scope.declare({
      name: statement.name,
      type: fnType,
      mutable: false,
      span: statement.span,
    });
    if (existing) {
      this.error(`'${statement.name}' is already declared in this scope`, statement.span);
    }

    this.functions.push({ expected, returns: [] });
    this.checkBlock(statement.body, fnScope);
    const context = this.functions.pop();
    if (!context) return;

    if (!expected && context.returns.length > 0) {
      const inferred = context.returns[0] ?? VOID;
      for (const other of context.returns.slice(1)) {
        if (!this.isAssignable(inferred, other)) {
          this.error(
            `inconsistent return types: '${typeToString(inferred)}' and '${typeToString(other)}'`,
            statement.span,
          );
        }
      }
      fnType.returnType = inferred;
    }
  }

  private checkReturn(statement: ReturnStatement, scope: Scope): void {
    const context = this.functions.at(-1);
    if (!context) {
      this.error("return outside of a function", statement.span);
      return;
    }
    let valueType = statement.value
      ? this.checkExpression(statement.value, scope)
      : VOID;
    if (statement.value && context.expected) {
      valueType = this.refine(statement.value, valueType, context.expected);
    }
    if (context.expected) {
      if (!statement.value) {
        if (context.expected.kind !== "void") {
          this.error(
            `expected a return value of type '${typeToString(context.expected)}'`,
            statement.span,
          );
        }
      } else {
        valueType = this.refine(statement.value, valueType, context.expected);
        if (!this.isAssignable(context.expected, valueType)) {
          this.error(
            `return type mismatch: expected '${typeToString(context.expected)}', got '${typeToString(valueType)}'`,
            statement.value.span,
          );
        }
      }
      return;
    }
    context.returns.push(valueType);
  }

  private checkBlock(block: BlockStatement, scope: Scope): void {
    const inner = new Scope(scope);
    for (const statement of block.statements) {
      this.checkStatement(statement, inner);
    }
  }

  // ----------------------------------------------------------- expressions

  private checkExpression(expression: Expression, scope: Scope): Type {
    const type = this.checkExpressionInner(expression, scope);
    this.types.set(expression, type);
    return type;
  }

  private checkExpressionInner(expression: Expression, scope: Scope): Type {
    switch (expression.kind) {
      case "number":
        return NUMBER;
      case "string":
        return STRING;
      case "boolean":
        return BOOL;
      case "identifier": {
        const symbol = scope.lookup(expression.name);
        if (!symbol) {
          this.error(`unknown name '${expression.name}'`, expression.span);
          return ERROR;
        }
        return symbol.type;
      }
      case "binary":
        return this.checkBinary(expression, scope);
      case "unary": {
        const operand = this.checkExpression(expression.operand, scope);
        if (operand.kind === "error") return ERROR;
        if (expression.operator === "&") {
          return { kind: "reference", to: operand };
        }
        if (expression.operator === "-") {
          if (operand.kind !== "number") {
            this.error(`operator '-' expects 'number', got '${typeToString(operand)}'`, expression.span);
            return ERROR;
          }
          return NUMBER;
        }
        if (expression.operator === "!") {
          if (operand.kind !== "bool") {
            this.error(`operator '!' expects 'bool', got '${typeToString(operand)}'`, expression.span);
            return ERROR;
          }
          return BOOL;
        }
        this.error(`unknown unary operator '${expression.operator}'`, expression.span);
        return ERROR;
      }
      case "call": {
        // `print` is a builtin that accepts any single value.
        if (expression.callee.kind === "identifier" && expression.callee.name === "print") {
          if (expression.args.length !== 1) {
            this.error(`print expects 1 argument, got ${expression.args.length}`, expression.span);
          }
          for (const arg of expression.args) this.checkExpression(arg, scope);
          return VOID;
        }
        // `mutex()` constructs a mutex.
        if (
          expression.callee.kind === "identifier" &&
          expression.callee.name === "mutex" &&
          scope.lookup("mutex") === undefined
        ) {
          if (expression.args.length !== 0) {
            this.error(`mutex expects 0 arguments, got ${expression.args.length}`, expression.span);
          }
          for (const arg of expression.args) this.checkExpression(arg, scope);
          return MUTEX;
        }
        // `arc(value)` constructs an atomically reference-counted value.
        if (
          expression.callee.kind === "identifier" &&
          expression.callee.name === "arc" &&
          scope.lookup("arc") === undefined
        ) {
          if (expression.args.length !== 1) {
            this.error(`arc expects 1 argument, got ${expression.args.length}`, expression.span);
          }
          const inner = expression.args[0]
            ? this.checkExpression(expression.args[0], scope)
            : ERROR;
          return { kind: "arc", inner };
        }
        // `channel()` constructs a single-slot channel; its element type is
        // refined from the surrounding annotation.
        if (
          expression.callee.kind === "identifier" &&
          expression.callee.name === "channel" &&
          scope.lookup("channel") === undefined
        ) {
          if (expression.args.length !== 0) {
            this.error(`channel expects 0 arguments, got ${expression.args.length}`, expression.span);
          }
          for (const arg of expression.args) this.checkExpression(arg, scope);
          return { kind: "channel", inner: ERROR };
        }
        // `vec()` constructs a growable list; its element type is refined from
        // the surrounding annotation.
        if (
          expression.callee.kind === "identifier" &&
          expression.callee.name === "vec" &&
          scope.lookup("vec") === undefined
        ) {
          if (expression.args.length !== 0) {
            this.error(`vec expects 0 arguments, got ${expression.args.length}`, expression.span);
          }
          for (const arg of expression.args) this.checkExpression(arg, scope);
          return { kind: "vec", inner: ERROR };
        }
        // `map()` and `set()` construct collections refined from context.
        if (
          expression.callee.kind === "identifier" &&
          expression.callee.name === "map" &&
          scope.lookup("map") === undefined
        ) {
          if (expression.args.length !== 0) {
            this.error(`map expects 0 arguments, got ${expression.args.length}`, expression.span);
          }
          for (const arg of expression.args) this.checkExpression(arg, scope);
          return { kind: "map", key: ERROR, value: ERROR };
        }
        if (
          expression.callee.kind === "identifier" &&
          expression.callee.name === "set" &&
          scope.lookup("set") === undefined
        ) {
          if (expression.args.length !== 0) {
            this.error(`set expects 0 arguments, got ${expression.args.length}`, expression.span);
          }
          for (const arg of expression.args) this.checkExpression(arg, scope);
          return { kind: "set", inner: ERROR };
        }
        if (expression.callee.kind === "identifier") {
          const builtin = this.ioBuiltin(expression.callee.name, scope);
          if (builtin) {
            const args = expression.args.map((arg) => this.checkExpression(arg, scope));
            if (args.length !== builtin.params.length) {
              this.error(
                `expected ${builtin.params.length} argument(s), got ${args.length}`,
                expression.span,
              );
            }
            const checked = Math.min(builtin.params.length, args.length);
            for (let i = 0; i < checked; i += 1) {
              const expected = builtin.params[i] ?? ERROR;
              const actual = args[i] ?? ERROR;
              if (!this.isAssignable(expected, actual)) {
                this.error(
                  `argument ${i + 1}: expected '${typeToString(expected)}', got '${typeToString(actual)}'`,
                  expression.args[i]?.span ?? expression.span,
                );
              }
            }
            return builtin.returnType;
          }
        }
        // Enum variants are constructors, checked against their payload.
        if (expression.callee.kind === "identifier") {
          const variant = this.variants.get(expression.callee.name);
          if (variant) {
            const argTypes = expression.args.map((arg) => this.checkExpression(arg, scope));
            const info = this.enums.get(variant.enumName);
            const mapping = new Map<string, Type>();
            if (variant.payload) {
              if (argTypes.length !== 1) {
                this.error(
                  `variant '${variant.name}' expects 1 payload value, got ${argTypes.length}`,
                  expression.span,
                );
              }
              const first = argTypes[0];
              if (first) inferType(variant.payload, first, mapping);
            } else if (argTypes.length > 0) {
              this.error(`variant '${variant.name}' takes no payload`, expression.span);
            }
            return {
              kind: "enum",
              name: variant.enumName,
              args: (info?.typeParams ?? []).map(
                (param) => mapping.get(param.name) ?? ERROR,
              ),
            };
          }
        }
        const callee = this.checkExpression(expression.callee, scope);
        const args = expression.args.map((arg) => this.checkExpression(arg, scope));
        if (callee.kind === "error") return ERROR;
        if (callee.kind !== "function") {
          this.error(`cannot call a value of type '${typeToString(callee)}'`, expression.callee.span);
          return ERROR;
        }
        let params = callee.params;
        let returnType = callee.returnType;
        if (callee.typeParams && callee.typeParams.length > 0) {
          const mapping = new Map<string, Type>();
          callee.params.forEach((param, i) => {
            const arg = args[i];
            if (arg) this.infer(param, arg, mapping);
          });
          for (const name of callee.typeParams) {
            if (!mapping.has(name)) {
              this.error(`cannot infer type argument '${name}'`, expression.span);
            }
          }
          params = callee.params.map((param) => substitute(param, mapping));
          returnType = substitute(callee.returnType, mapping);
        }
        if (params.length !== args.length) {
          this.error(`expected ${params.length} argument(s), got ${args.length}`, expression.span);
        }
        const checked = Math.min(params.length, args.length);
        for (let i = 0; i < checked; i += 1) {
          const expected = params[i] ?? ERROR;
          const argExpression = expression.args[i];
          const actual = argExpression
            ? this.refine(argExpression, args[i] ?? ERROR, expected)
            : (args[i] ?? ERROR);
          args[i] = actual;
          if (!this.isAssignable(expected, actual)) {
            this.error(
              `argument ${i + 1}: expected '${typeToString(expected)}', got '${typeToString(actual)}'`,
              expression.args[i]?.span ?? expression.span,
            );
          }
        }
        return returnType;
      }
      case "member": {
        // The `thread` namespace is a builtin.
        if (
          expression.object.kind === "identifier" &&
          expression.object.name === "thread" &&
          scope.lookup("thread") === undefined
        ) {
          if (expression.property === "spawn") {
            return {
              kind: "function",
              params: [{ kind: "function", params: [], returnType: VOID }],
              returnType: THREAD,
            };
          }
          if (expression.property === "join") {
            return { kind: "function", params: [THREAD], returnType: VOID };
          }
          this.error(`'thread' has no member '${expression.property}'`, expression.span);
          return ERROR;
        }
        if (
          expression.object.kind === "identifier" &&
          expression.object.name === "ui" &&
          scope.lookup("ui") === undefined
        ) {
          const type = this.uiMember(expression.property);
          if (type) return type;
          this.error(`'ui' has no member '${expression.property}'`, expression.span);
          return ERROR;
        }
        const object = this.checkExpression(expression.object, scope);
        if (object.kind === "error") return ERROR;
        if (object.kind === "mutex") {
          if (expression.property === "lock" || expression.property === "unlock") {
            return { kind: "function", params: [], returnType: VOID };
          }
          this.error(`'Mutex' has no member '${expression.property}'`, expression.span);
          return ERROR;
        }
        if (object.kind === "arc") {
          if (expression.property === "clone") {
            return { kind: "function", params: [], returnType: object };
          }
          if (expression.property === "get") {
            return { kind: "function", params: [], returnType: object.inner };
          }
          if (expression.property === "drop") {
            return { kind: "function", params: [], returnType: VOID };
          }
          this.error(`'Arc' has no member '${expression.property}'`, expression.span);
          return ERROR;
        }
        if (object.kind === "channel") {
          if (expression.property === "send") {
            return { kind: "function", params: [object.inner], returnType: VOID };
          }
          if (expression.property === "receive") {
            return { kind: "function", params: [], returnType: object.inner };
          }
          this.error(`'Channel' has no member '${expression.property}'`, expression.span);
          return ERROR;
        }
        if (object.kind === "vec") {
          if (expression.property === "push") {
            return { kind: "function", params: [object.inner], returnType: VOID };
          }
          if (expression.property === "get") {
            return { kind: "function", params: [NUMBER], returnType: object.inner };
          }
          if (expression.property === "set") {
            return { kind: "function", params: [NUMBER, object.inner], returnType: VOID };
          }
          if (expression.property === "length") {
            return { kind: "function", params: [], returnType: NUMBER };
          }
          if (expression.property === "removeAt") {
            return { kind: "function", params: [NUMBER], returnType: VOID };
          }
          if (expression.property === "join" && object.inner.kind === "string") {
            return { kind: "function", params: [STRING], returnType: STRING };
          }
          if (expression.property === "reverse") {
            return { kind: "function", params: [], returnType: VOID };
          }
          if (expression.property === "contains" || expression.property === "indexOf") {
            if (!comparableKey(object.inner)) {
              this.error(
                `'${expression.property}' needs a number, bool or string element`,
                expression.span,
              );
              return ERROR;
            }
            return {
              kind: "function",
              params: [object.inner],
              returnType: expression.property === "contains" ? BOOL : NUMBER,
            };
          }
          if (expression.property === "slice") {
            return { kind: "function", params: [NUMBER, NUMBER], returnType: object };
          }
          if (expression.property === "some" || expression.property === "every") {
            return {
              kind: "function",
              params: [{ kind: "function", params: [object.inner], returnType: BOOL }],
              returnType: BOOL,
            };
          }
          if (expression.property === "map") {
            return {
              kind: "function",
              typeParams: ["U"],
              params: [
                {
                  kind: "function",
                  params: [object.inner],
                  returnType: { kind: "typeParam", name: "U" },
                },
              ],
              returnType: { kind: "vec", inner: { kind: "typeParam", name: "U" } },
            };
          }
          if (expression.property === "filter") {
            return {
              kind: "function",
              params: [{ kind: "function", params: [object.inner], returnType: BOOL }],
              returnType: object,
            };
          }
          if (expression.property === "reduce") {
            return {
              kind: "function",
              typeParams: ["U"],
              params: [
                { kind: "typeParam", name: "U" },
                {
                  kind: "function",
                  params: [{ kind: "typeParam", name: "U" }, object.inner],
                  returnType: { kind: "typeParam", name: "U" },
                },
              ],
              returnType: { kind: "typeParam", name: "U" },
            };
          }
          if (expression.property === "find") {
            return {
              kind: "function",
              params: [{ kind: "function", params: [object.inner], returnType: BOOL }],
              returnType: object.inner,
            };
          }
          if (expression.property === "sort") {
            return {
              kind: "function",
              params: [
                {
                  kind: "function",
                  params: [object.inner, object.inner],
                  returnType: NUMBER,
                },
              ],
              returnType: VOID,
            };
          }
          this.error(`'Vec' has no member '${expression.property}'`, expression.span);
          return ERROR;
        }
        if (object.kind === "map") {
          if (expression.property == "insert") {
            return { kind: "function", params: [object.key, object.value], returnType: VOID };
          }
          if (expression.property == "get") {
            return { kind: "function", params: [object.key], returnType: object.value };
          }
          if (expression.property == "contains") {
            return { kind: "function", params: [object.key], returnType: BOOL };
          }
          if (expression.property == "remove") {
            return { kind: "function", params: [object.key], returnType: VOID };
          }
          if (expression.property == "length") {
            return { kind: "function", params: [], returnType: NUMBER };
          }
          this.error(`'Map' has no member '${expression.property}'`, expression.span);
          return ERROR;
        }
        if (object.kind == "set") {
          if (expression.property == "insert") {
            return { kind: "function", params: [object.inner], returnType: VOID };
          }
          if (expression.property == "contains") {
            return { kind: "function", params: [object.inner], returnType: BOOL };
          }
          if (expression.property == "remove") {
            return { kind: "function", params: [object.inner], returnType: VOID };
          }
          if (expression.property == "length") {
            return { kind: "function", params: [], returnType: NUMBER };
          }
          this.error(`'Set' has no member '${expression.property}'`, expression.span);
          return ERROR;
        }
        if (object.kind === "string") {
          const text = STRING;
          if (expression.property === "trim") {
            return { kind: "function", params: [], returnType: text };
          }
          if (expression.property === "contains" || expression.property === "startsWith" || expression.property === "endsWith") {
            return { kind: "function", params: [text], returnType: BOOL };
          }
          if (expression.property === "replace") {
            return { kind: "function", params: [text, text], returnType: text };
          }
          if (expression.property === "slice") {
            return { kind: "function", params: [NUMBER, NUMBER], returnType: text };
          }
          if (expression.property === "toUpper" || expression.property === "toLower") {
            return { kind: "function", params: [], returnType: text };
          }
          if (expression.property === "parseInt" || expression.property === "parseFloat") {
            return { kind: "function", params: [], returnType: NUMBER };
          }
          if (expression.property === "split") {
            return { kind: "function", params: [text], returnType: { kind: "vec", inner: text } };
          }
          this.error(`'string' has no member '${expression.property}'`, expression.span);
          return ERROR;
        }
        if (object.kind !== "interface") {
          const member = object.kind === "enum" ? this.enumMember(object, expression.property) : null;
          if (member) return member;
          this.error(`type '${typeToString(object)}' has no fields`, expression.object.span);
          return ERROR;
        }
        const info = this.interfaces.get(object.name);
        const field = info?.fields.get(expression.property);
        if (!info || !field) {
          this.error(`type '${object.name}' has no field '${expression.property}'`, expression.span);
          return ERROR;
        }
        const mapping = new Map<string, Type>(
          info.typeParams.map((param, i) => [param.name, object.args[i] ?? ERROR]),
        );
        return substitute(field.type, mapping);
      }
      case "arrow":
        return this.checkArrow(expression, scope);
      case "object": {
        const info = this.interfaces.get(expression.typeName);
        if (!info) {
          this.error(`unknown interface '${expression.typeName}'`, expression.span);
          return ERROR;
        }
        const seen = new Set<string>();
        const actualTypes = new Map<string, Type>();
        const mapping = new Map<string, Type>();
        for (const field of expression.fields) {
          if (seen.has(field.name)) {
            this.error(`duplicate field '${field.name}'`, field.span);
            continue;
          }
          seen.add(field.name);
          const actual = this.checkExpression(field.value, scope);
          actualTypes.set(field.name, actual);
          const declared = info.fields.get(field.name);
          if (!declared) {
            this.error(`type '${expression.typeName}' has no field '${field.name}'`, field.span);
            continue;
          }
          this.infer(declared.type, actual, mapping);
        }
        const args = info.typeParams.map((param) => {
          const inferred = mapping.get(param.name);
          if (!inferred) {
            this.error(
              `cannot infer type argument '${param.name}' for '${expression.typeName}'`,
              expression.span,
            );
          }
          return inferred ?? ERROR;
        });
        for (const field of expression.fields) {
          const declared = info.fields.get(field.name);
          const actual = actualTypes.get(field.name);
          if (!declared || !actual) continue;
          const expected = substitute(declared.type, mapping);
          const refined = this.refine(field.value, actual, expected);
          if (!this.isAssignable(expected, refined)) {
            this.error(
              `field '${field.name}': expected '${typeToString(expected)}', got '${typeToString(actual)}'`,
              field.value.span,
            );
          }
        }
        for (const [name, field] of info.fields) {
          if (!seen.has(name) && !field.optional) {
            this.error(`missing field '${name}' in '${expression.typeName}'`, expression.span);
          }
        }
        return { kind: "interface", name: expression.typeName, args };
      }
      case "match": {
        const valueType = this.checkExpression(expression.value, scope);
        let resultType: Type | undefined;
        let wildcard = false;
        const seen = new Set<string>();
        const matchedVariants = new Set<string>();
        for (const arm of expression.arms) {
          if (wildcard) this.error("unreachable match arm after wildcard", arm.span);
          const armScope = new Scope(scope);
          if (arm.pattern.kind === "wildcard") {
            wildcard = true;
          } else if (arm.pattern.kind === "literal") {
            const patternType: Type = {
              kind: "literal",
              literalKind: arm.pattern.type,
              value: arm.pattern.value,
            };
            if (!this.canMatch(valueType, patternType)) {
              this.error(
                `pattern '${String(arm.pattern.value)}' cannot match value of type '${typeToString(valueType)}'`,
                arm.pattern.span,
              );
            }
            const key = `${arm.pattern.type}:${String(arm.pattern.value)}`;
            if (seen.has(key)) {
              this.error(`duplicate pattern '${String(arm.pattern.value)}'`, arm.pattern.span);
            }
            seen.add(key);
            // Narrow the matched variable inside the arm.
            if (expression.value.kind === "identifier") {
              armScope.declare({
                name: expression.value.name,
                type: patternType,
                mutable: false,
                span: expression.value.span,
              });
            }
          } else {
            const name = arm.pattern.name;
            const info = valueType.kind === "enum" ? this.enums.get(valueType.name) : undefined;
            const variant = info?.variants.get(name);
            if (valueType.kind === "enum") {
              if (!variant) {
                this.error(`enum '${valueType.name}' has no variant '${name}'`, arm.pattern.span);
              } else {
                if (matchedVariants.has(name)) {
                  this.error(`duplicate pattern '${name}'`, arm.pattern.span);
                }
                matchedVariants.add(name);
                const mapping = new Map<string, Type>(
                  (info?.typeParams ?? []).map((param, i) => [
                    param.name,
                    valueType.args[i] ?? ERROR,
                  ]),
                );
                const payload = variant.payload
                  ? substitute(variant.payload, mapping)
                  : undefined;
                if (payload) this.types.set(arm.pattern, payload);
                if (arm.pattern.binding !== undefined) {
                  if (!payload) {
                    this.error(`variant '${name}' has no payload to bind`, arm.pattern.span);
                  } else {
                    const existing = armScope.declare({
                      name: arm.pattern.binding,
                      type: payload,
                      mutable: false,
                      span: arm.pattern.span,
                    });
                    if (existing) {
                      this.error(
                        `'${arm.pattern.binding}' is already declared in this scope`,
                        arm.pattern.span,
                      );
                    }
                  }
                }
              }
            } else if (valueType.kind !== "error") {
              this.error(
                `pattern '${name}' requires an enum value, got '${typeToString(valueType)}'`,
                arm.pattern.span,
              );
            }
          }
          let bodyType: Type;
          if (arm.body.kind === "block") {
            this.checkBlock(arm.body, armScope);
            bodyType = VOID;
          } else {
            bodyType = this.checkExpression(arm.body, armScope);
          }
          if (resultType === undefined) {
            resultType = bodyType;
          } else if (!this.isAssignable(resultType, bodyType)) {
            this.error(
              `match arms have incompatible types: '${typeToString(resultType)}' and '${typeToString(bodyType)}'`,
              arm.body.span,
            );
          }
        }
        let exhaustive = wildcard;
        if (!exhaustive && valueType.kind === "bool") {
          exhaustive = seen.has("bool:true") && seen.has("bool:false");
        }
        if (!exhaustive && valueType.kind === "enum") {
          const info = this.enums.get(valueType.name);
          exhaustive =
            info !== undefined &&
            [...info.variants.keys()].every((name) => matchedVariants.has(name));
        }
        if (!exhaustive && valueType.kind === "union") {
          exhaustive = valueType.types.every((member) =>
            this.unionMemberCovered(member, seen, matchedVariants),
          );
        }
        if (!exhaustive) {
          this.error("match is not exhaustive: add a wildcard arm", expression.span);
        }
        return resultType ?? VOID;
      }
      case "try": {
        const valueType = this.checkExpression(expression.value, scope);
        if (valueType.kind === "error") return ERROR;
        if (
          valueType.kind !== "enum" ||
          (valueType.name !== "Option" && valueType.name !== "Result")
        ) {
          this.error(
            `the '?' operator requires an Option or Result value, got '${typeToString(valueType)}'`,
            expression.span,
          );
          return ERROR;
        }
        const context = this.functions.at(-1);
        if (!context || !context.expected) {
          this.error("the '?' operator requires an explicit return type", expression.span);
          return ERROR;
        }
        const expected = context.expected;
        if (expected.kind !== "enum" || expected.name !== valueType.name) {
          this.error(
            `the '?' operator on '${valueType.name}' requires the function to return '${valueType.name}'`,
            expression.span,
          );
          return ERROR;
        }
        if (valueType.name === "Result") {
          const actualError = valueType.args[1] ?? ERROR;
          const expectedError = expected.args[1] ?? ERROR;
          if (typeToString(expectedError) !== typeToString(actualError)) {
            this.error(
              `the '?' operator cannot propagate error type '${typeToString(actualError)}' from '${typeToString(expected)}'`,
              expression.span,
            );
          }
        }
        return valueType.args[0] ?? ERROR;
      }
      case "error":
        return ERROR;
    }
  }

  private checkBinary(
    expression: Extract<Expression, { kind: "binary" }>,
    scope: Scope,
  ): Type {
    if (expression.operator === "=") {
      let value = this.checkExpression(expression.right, scope);
      if (expression.left.kind === "member") {
        const object = this.checkExpression(expression.left.object, scope);
        const field =
          object.kind === "interface"
            ? this.interfaces.get(object.name)?.fields.get(expression.left.property)
            : undefined;
        if (object.kind !== "error" && !field) {
          this.error(
            `type '${typeToString(object)}' has no field '${expression.left.property}'`,
            expression.left.span,
          );
          return value;
        }
        if (!field) return value;
        if (field.readonly) {
          this.error(
            `cannot assign to readonly field '${expression.left.property}'`,
            expression.left.span,
          );
        }
        value = this.refine(expression.right, value, field.type);
        if (!this.isAssignable(field.type, value)) {
          this.error(
            `type mismatch: expected '${typeToString(field.type)}', got '${typeToString(value)}'`,
            expression.right.span,
          );
        }
        return field.type;
      }
      if (expression.left.kind !== "identifier") {
        this.error("left side of assignment must be a variable", expression.left.span);
        return value;
      }
      const symbol = scope.lookup(expression.left.name);
      if (!symbol) {
        this.error(`unknown name '${expression.left.name}'`, expression.left.span);
        return value;
      }
      value = this.refine(expression.right, value, symbol.type);
      if (!symbol.mutable) {
        this.error(`cannot assign to immutable '${symbol.name}'`, expression.left.span);
      }
      if (!this.isAssignable(symbol.type, value)) {
        this.error(
          `type mismatch: expected '${typeToString(symbol.type)}', got '${typeToString(value)}'`,
          expression.right.span,
        );
      }
      return symbol.type;
    }

    const left = this.checkExpression(expression.left, scope);
    const right = this.checkExpression(expression.right, scope);
    if (left.kind === "error" || right.kind === "error") return ERROR;

    switch (expression.operator) {
      case "+":
        if (left.kind === "string" && right.kind === "string") return STRING;
        if (left.kind !== "number" || right.kind !== "number") {
          this.error(
            `operator '+' expects two 'number's or two 'string's, got '${typeToString(left)}' and '${typeToString(right)}'`,
            expression.span,
          );
          return ERROR;
        }
        return NUMBER;
      case "-":
      case "*":
      case "/":
      case "%":
        if (left.kind !== "number" || right.kind !== "number") {
          this.error(
            `operator '${expression.operator}' expects 'number', got '${typeToString(left)}' and '${typeToString(right)}'`,
            expression.span,
          );
          return ERROR;
        }
        return NUMBER;
      case "<":
      case "<=":
      case ">":
      case ">=":
        if (left.kind !== "number" || right.kind !== "number") {
          this.error(
            `operator '${expression.operator}' expects 'number', got '${typeToString(left)}' and '${typeToString(right)}'`,
            expression.span,
          );
          return ERROR;
        }
        return BOOL;
      case "==":
      case "!=":
        if (!this.isAssignable(left, right) && !this.isAssignable(right, left)) {
          this.error(
            `cannot compare '${typeToString(left)}' with '${typeToString(right)}'`,
            expression.span,
          );
        }
        return BOOL;
      case "&&":
      case "||":
        if (left.kind !== "bool" || right.kind !== "bool") {
          this.error(
            `operator '${expression.operator}' expects 'bool', got '${typeToString(left)}' and '${typeToString(right)}'`,
            expression.span,
          );
          return ERROR;
        }
        return BOOL;
      default:
        this.error(`unknown operator '${expression.operator}'`, expression.span);
        return ERROR;
    }
  }

  private checkArrow(
    expression: Extract<Expression, { kind: "arrow" }>,
    scope: Scope,
  ): Type {
    const arrowScope = new Scope(scope);
    const paramTypes: Type[] = [];
    for (const param of expression.params) {
      let type: Type = ERROR;
      if (param.typeAnnotation) {
        type = this.resolveType(param.typeAnnotation);
      } else {
        this.error(`parameter '${param.name}' needs a type annotation`, param.span);
      }
      const existing = arrowScope.declare({
        name: param.name,
        type,
        mutable: true,
        span: param.span,
      });
      if (existing) {
        this.error(`parameter '${param.name}' is already declared`, param.span);
      }
      this.types.set(param, type);
      paramTypes.push(type);
    }

    const expected = expression.returnType
      ? this.resolveType(expression.returnType)
      : undefined;
    this.functions.push({ expected, returns: [] });
    let bodyType: Type = VOID;
    if (expression.body.kind === "block") {
      this.checkBlock(expression.body, arrowScope);
    } else {
      bodyType = this.checkExpression(expression.body, arrowScope);
    }
    const context = this.functions.pop();

    let returnType: Type = expected ?? VOID;
    if (expected) {
      if (expression.body.kind !== "block") {
        const refined = this.refine(expression.body, bodyType, expected);
        if (!this.isAssignable(expected, refined)) {
          this.error(
            `return type mismatch: expected '${typeToString(expected)}', got '${typeToString(refined)}'`,
            expression.body.span,
          );
        }
      }
    } else if (context) {
      const returns = expression.body.kind === "block" ? context.returns : [bodyType];
      if (returns.length > 0) returnType = returns[0] ?? VOID;
    }
    return { kind: "function", params: paramTypes, returnType };
  }
}
