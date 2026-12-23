import { ExceptionName, GuestRaise } from "../exceptions";
import { PREDICATE_CLASSES, PredicateClass, PrivatePredicate } from "../predicates/classes";
import type { Expression } from "../predicates/nodes";
import type { PredicateObjects } from "../predicates/objects";
import { compoundOf, CompoundType } from "../predicates/operator-types";
import { installExpressionCoding } from "./expression-coding";
import { ArchiveFormatError } from "./graph";
import {
  installObjectCoding,
  type CodingHost,
  type ObjectReader,
  type ObjectWriter,
} from "./object-coding";
import { OperatorObjects } from "./operator-coding";

const Key = {
  Type: "NSCompoundPredicateType",
  Children: "NSSubpredicates",
  Left: "NSLeftExpression",
  Right: "NSRightExpression",
  Operator: "NSPredicateOperator",
} as const;

/** NSCoding of predicates, their expressions and their operators. */
export function installPredicateCoding(host: CodingHost, objects: PredicateObjects): void {
  const operators = new OperatorObjects(host);
  /** A decoded predicate inside another; only an app's own subclass may lack a node. */
  const child = async (key: string, predicate: number): Promise<number> => {
    if (objects.nodeOf(predicate)) return predicate;
    const cls = await host.send(predicate, "class");
    if (!PREDICATE_CLASSES.some(([name]) => host.classNamed(name) === cls)) return predicate;
    throw new ArchiveFormatError(`Archived value for key '${key}' is not a complete predicate`);
  };
  const operand = installExpressionCoding(host, objects, child);
  const write = async (node: Expression, writer: ObjectWriter): Promise<void> => {
    switch (node.kind) {
      case "test":
        throw new GuestRaise(
          ExceptionName.InvalidArchiveOperation,
          "An NSPredicate with a block cannot be archived",
        );
      case "compare":
        await writer.object(Key.Left, objects.expression(node.left));
        await writer.object(Key.Right, objects.expression(node.right));
        return writer.object(Key.Operator, operators.create(node));
      case "not":
        return compound(CompoundType.Not, [node.child], writer);
      case "and":
        return compound(CompoundType.And, node.children, writer);
      case "or":
        return compound(CompoundType.Or, node.children, writer);
    }
  };
  const compound = async (type: number, nodes: readonly Expression[], writer: ObjectWriter) => {
    await writer.integer(Key.Type, type);
    await writer.object(Key.Children, host.array(nodes.map((node) => objects.predicate(node))));
  };
  const install = (name: string, decode: (reader: ObjectReader) => Promise<Expression>) =>
    installObjectCoding(host, name, {
      /** An app's own subclass of NSPredicate has no node, and codes its own state. */
      async encode(self, writer) {
        const node = objects.nodeOf(self);
        if (node) await write(node, writer);
      },
      decode: async (self, reader) => objects.setPredicate(self, await decode(reader)),
    });
  install(PredicateClass.Comparison, async (reader) => ({
    kind: "compare",
    left: await operand(reader, Key.Left),
    right: await operand(reader, Key.Right),
    ...operators.get(await reader.required(Key.Operator, "NSPredicateOperator")),
  }));
  install(PredicateClass.Compound, async (reader) => {
    const type = await reader.requiredInteger(Key.Type),
      children: Expression[] = [];
    for (const pointer of await reader.members(Key.Children, PredicateClass.Base))
      children.push({ kind: "guest", pointer: await child(Key.Children, pointer) });
    const node = compoundOf(type, children);
    if (node) return node;
    throw new ArchiveFormatError(
      `Archived compound predicate has type ${type} and ${children.length} subpredicates`,
    );
  });
  install(PrivatePredicate.True, async () => ({ kind: "constant", value: true }));
  install(PrivatePredicate.False, async () => ({ kind: "constant", value: false }));
  install(PrivatePredicate.Block, async () => {
    throw new ArchiveFormatError("Archived NSPredicate with a block cannot be read");
  });
  installObjectCoding(host, PredicateClass.Base, {
    async encode(self, writer) {
      const node = objects.nodeOf(self);
      if (node) await write(node, writer);
    },
    async decode(self) {
      if ((await host.send(self, "class")) !== host.classNamed(PredicateClass.Base)) return self;
      throw new ArchiveFormatError("Archived NSPredicate has no contents");
    },
  });
}
