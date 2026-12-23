import { ExceptionName, GuestRaise } from "../exceptions";
import { PredicateClass, PrivateExpression, UTILITIES } from "../predicates/classes";
import { scopeFor } from "../predicates/evaluation";
import { ExpressionType, expressionType, SET_TYPES } from "../predicates/expression-types";
import { isFunctionName } from "../predicates/function-names";
import type { Element, Operand, SetOperation } from "../predicates/nodes";
import type { PredicateObjects } from "../predicates/objects";
import { ArchiveFormatError } from "./graph";
import {
  installObjectCoding,
  type CodingHost,
  type ObjectReader,
  type ObjectWriter,
} from "./object-coding";

const { Expression: EXPRESSION } = PredicateClass;
const Key = {
  Type: "NSExpressionType",
  Constant: "NSConstantValue",
  ConstantClass: "NSConstantValueClassName",
  Variable: "NSVariable",
  Operand: "NSOperand",
  Selector: "NSSelectorName",
  Arguments: "NSArguments",
  Path: "NSKeyPath",
  Collection: "NSCollection",
  Left: "NSLeftExpression",
  Right: "NSRightExpression",
  Searched: "NSExpression",
  Subpredicate: "NSSubpredicate",
  Token: "NSToken",
} as const;
const PathSelector = { Key: "valueForKey:", KeyPath: "valueForKeyPath:" } as const;
/** A path that is more than the name of one property. */
const COMPOUND_PATH = /^@|\./u;
const ELEMENTS: readonly Element[] = ["FIRST", "LAST", "SIZE"];
const SELF: Operand = { kind: "self" };
const SET_OPERATIONS: readonly SetOperation[] = ["UNION", "INTERSECT", "MINUS"];

function unarchivable(what: string): GuestRaise {
  return new GuestRaise(ExceptionName.InvalidArchiveOperation, `${what} cannot be archived`);
}

class ExpressionWriter {
  constructor(private readonly objects: PredicateObjects) {}
  private child(writer: ObjectWriter, key: string, node: Operand): Promise<void> {
    return writer.object(key, this.objects.expression(node));
  }
  private utilities(): Operand {
    return { kind: "object", pointer: this.objects.ctx.h.classPointer(UTILITIES) };
  }
  private specifier(path: string): number {
    const { ctx } = this.objects;
    const object = ctx.autorelease(
      ctx.alloc(ctx.h.classPointer(PrivateExpression.KeyPathSpecifier)),
    );
    return this.objects.setOperand(object, { kind: "path", path });
  }
  async write(node: Operand, writer: ObjectWriter): Promise<void> {
    if (node.kind === "block") throw unarchivable("An NSExpression with a block");
    if (node.kind === "element") throw unarchivable(`The index ${node.name} of an NSExpression`);
    await writer.integer(Key.Type, expressionType(node));
    switch (node.kind) {
      case "literal":
      case "object":
        return this.constant(node, writer);
      case "variable":
        return writer.plain(Key.Variable, node.name);
      case "path":
        await this.child(writer, Key.Operand, node.target ?? SELF);
        await writer.plain(
          Key.Selector,
          COMPOUND_PATH.test(node.path) ? PathSelector.KeyPath : PathSelector.Key,
        );
        return writer.object(Key.Arguments, writer.host.array([this.specifier(node.path)]));
      case "function":
        await this.child(writer, Key.Operand, node.target ?? this.utilities());
        await writer.plain(Key.Selector, node.name);
        return writer.object(Key.Arguments, this.objects.expressions(node.items));
      case "list":
        return writer.object(Key.Collection, this.objects.expressions(node.items));
      case "set":
        await this.child(writer, Key.Left, node.left);
        return this.child(writer, Key.Right, node.right);
      case "subquery":
        await this.child(writer, Key.Searched, node.collection);
        await writer.plain(Key.Variable, node.variable);
        return writer.object(Key.Subpredicate, this.objects.predicate(node.predicate));
    }
  }
  async writeSpecifier(node: Operand, writer: ObjectWriter): Promise<void> {
    await writer.integer(Key.Type, ExpressionType.KeyPathSpecifier);
    if (node.kind === "path") await writer.plain(Key.Path, node.path);
  }
  private async constant(node: Operand, writer: ObjectWriter): Promise<void> {
    const { ctx, evaluator } = this.objects;
    const value = await evaluator.value(node, scopeFor(ctx, 0, 0));
    const className = [...ctx.names].find(([, cls]) => cls === value)?.[0];
    if (className === undefined) await writer.object(Key.Constant, value);
    else await writer.plain(Key.ConstantClass, className);
  }
}

class ExpressionReader {
  constructor(
    private readonly objects: PredicateObjects,
    private readonly child: (key: string, predicate: number) => Promise<number>,
  ) {}
  /** The node of a decoded expression; one that contains itself has none yet. */
  private node(key: string, expression: number): Operand {
    if (this.objects.hasOperand(expression)) return this.objects.operandOf(expression);
    throw new ArchiveFormatError(`Archived value for key '${key}' is not a complete expression`);
  }
  async operand(reader: ObjectReader, key: string): Promise<Operand> {
    return this.node(key, await reader.required(key, EXPRESSION));
  }
  private async operands(reader: ObjectReader, key: string): Promise<Operand[]> {
    const members = await reader.members(key, EXPRESSION);
    return members.map((member) => this.node(key, member));
  }
  async constant(reader: ObjectReader): Promise<Operand> {
    if (await reader.has(Key.Constant))
      return { kind: "object", pointer: await reader.object(Key.Constant) };
    const name = await reader.requiredText(Key.ConstantClass),
      pointer = this.objects.ctx.names.get(name);
    if (pointer) return { kind: "object", pointer };
    throw new ArchiveFormatError(`Archived expression names the unknown class ${name}`);
  }
  async variable(reader: ObjectReader): Promise<Operand> {
    return { kind: "variable", name: await reader.requiredText(Key.Variable) };
  }
  async specifier(reader: ObjectReader): Promise<Operand> {
    return { kind: "path", path: await reader.requiredText(Key.Path) };
  }
  async symbol(reader: ObjectReader): Promise<Operand> {
    const token = await reader.requiredText(Key.Token),
      name = ELEMENTS.find((element) => element === token);
    if (name) return { kind: "element", name };
    throw new ArchiveFormatError(`Archived expression has the unknown symbol ${token}`);
  }
  async path(reader: ObjectReader): Promise<Operand> {
    const target = await this.operand(reader, Key.Operand),
      name = await reader.requiredText(Key.Selector),
      [specifier, ...others] = await reader.members(
        Key.Arguments,
        PrivateExpression.KeyPathSpecifier,
      );
    const node = specifier && this.node(Key.Arguments, specifier);
    if (
      !node ||
      node.kind !== "path" ||
      others.length ||
      !Object.values(PathSelector).some((known) => known === name)
    )
      throw new ArchiveFormatError(`Archived key path expression has an unknown form (${name})`);
    return target.kind === "self" ? node : { ...node, target };
  }
  async function(reader: ObjectReader): Promise<Operand> {
    const target = await this.operand(reader, Key.Operand),
      name = await reader.requiredText(Key.Selector),
      items = await this.operands(reader, Key.Arguments);
    const builtin =
      target.kind === "object" && target.pointer === this.objects.ctx.h.classPointer(UTILITIES);
    if (!builtin) return { kind: "function", name, target, items };
    if (isFunctionName(name)) return { kind: "function", name, items };
    throw new ArchiveFormatError(`Archived expression calls the unknown function ${name}`);
  }
  async list(reader: ObjectReader): Promise<Operand> {
    return { kind: "list", items: await this.operands(reader, Key.Collection) };
  }
  async set(reader: ObjectReader): Promise<Operand> {
    const type = await reader.requiredInteger(Key.Type),
      operation = SET_OPERATIONS.find((name) => SET_TYPES[name] === type);
    if (!operation) throw new ArchiveFormatError(`Archived set expression has the type ${type}`);
    return {
      kind: "set",
      operation,
      left: await this.operand(reader, Key.Left),
      right: await this.operand(reader, Key.Right),
    };
  }
  async subquery(reader: ObjectReader): Promise<Operand> {
    const predicate = await reader.required(Key.Subpredicate, PredicateClass.Base);
    return {
      kind: "subquery",
      collection: await this.operand(reader, Key.Searched),
      variable: await reader.requiredText(Key.Variable),
      predicate: { kind: "guest", pointer: await this.child(Key.Subpredicate, predicate) },
    };
  }
}

/** NSCoding of the expression classes; gives the reader of an archived operand. */
export function installExpressionCoding(
  host: CodingHost,
  objects: PredicateObjects,
  child: (key: string, predicate: number) => Promise<number>,
): (reader: ObjectReader, key: string) => Promise<Operand> {
  const written = new ExpressionWriter(objects),
    read = new ExpressionReader(objects, child);
  /** An app's own subclass of NSExpression has no node, and codes its own state. */
  const encode = async (self: number, writer: ObjectWriter) => {
    if (objects.hasOperand(self)) await written.write(objects.operandOf(self), writer);
  };
  const install = (name: string, decode: (reader: ObjectReader) => Promise<Operand> | Operand) =>
    installObjectCoding(host, name, {
      encode,
      decode: async (self, reader) => objects.setOperand(self, await decode(reader)),
    });
  installObjectCoding(host, EXPRESSION, {
    encode,
    async decode(self) {
      if ((await host.send(self, "class")) !== host.classNamed(EXPRESSION)) return self;
      throw new ArchiveFormatError("Archived NSExpression has no contents");
    },
  });
  install(PrivateExpression.Constant, (reader) => read.constant(reader));
  install(PrivateExpression.Self, () => SELF);
  install(PrivateExpression.AnyKey, () => ({ kind: "anyKey" }));
  install(PrivateExpression.Variable, (reader) => read.variable(reader));
  install(PrivateExpression.KeyPath, (reader) => read.path(reader));
  install(PrivateExpression.Function, (reader) => read.function(reader));
  install(PrivateExpression.Aggregate, (reader) => read.list(reader));
  install(PrivateExpression.Set, (reader) => read.set(reader));
  install(PrivateExpression.Subquery, (reader) => read.subquery(reader));
  install(PrivateExpression.Symbolic, (reader) => read.symbol(reader));
  install(PrivateExpression.Block, () => {
    throw new ArchiveFormatError("Archived NSExpression with a block cannot be read");
  });
  installObjectCoding(host, PrivateExpression.KeyPathSpecifier, {
    encode: (self, writer) => written.writeSpecifier(objects.operandOf(self), writer),
    decode: async (self, reader) => objects.setOperand(self, await read.specifier(reader)),
  });
  return (reader, key) => read.operand(reader, key);
}
