import {
  comparisonOf,
  CUSTOM_SELECTOR,
  isModifier,
  modifierOf,
  OperatorType,
  quantifierOf,
} from "../predicates/operator-types";
import type { Comparison, CompareExpression } from "../predicates/nodes";
import { ArchiveFormatError } from "./graph";
import {
  installObjectCoding,
  type CodingHost,
  type ObjectReader,
  type ObjectWriter,
} from "./object-coding";

/** What an operator object adds to the two sides of a comparison. */
export type PredicateOperator = Pick<CompareExpression, "operator" | "quantifier" | "options">;

const Key = {
  Type: "NSOperatorType",
  Modifier: "NSModifier",
  Options: "NSOptions",
  Variant: "NSVariant",
  Flags: "NSFlags",
  Negate: "NSNegate",
  Position: "NSPosition",
  Selector: "NSSelectorName",
} as const;
const Class = {
  Base: "NSPredicateOperator",
  Comparison: "NSComparisonPredicateOperator",
  Equality: "NSEqualityPredicateOperator",
  In: "NSInPredicateOperator",
  Between: "NSBetweenPredicateOperator",
  Custom: "NSCustomPredicateOperator",
  String: "NSStringPredicateOperator",
  Substring: "NSSubstringPredicateOperator",
  Matching: "NSMatchingPredicateOperator",
  Like: "NSLikePredicateOperator",
} as const;
/** Every operator class with its superclass, which comes first. */
const CLASSES = [
  [Class.Base, "NSObject"],
  [Class.Comparison, Class.Base],
  [Class.Equality, Class.Base],
  [Class.In, Class.Base],
  [Class.Between, Class.Base],
  [Class.Custom, Class.Base],
  [Class.String, Class.Base],
  [Class.Substring, Class.String],
  [Class.Matching, Class.String],
  [Class.Like, Class.Matching],
] as const;
/** The class of each operator, and the key of its options when it has any. */
const LAYOUTS: Readonly<Record<Comparison, readonly [name: string, options?: string]>> = {
  "<": [Class.Comparison, Key.Options],
  "<=": [Class.Comparison, Key.Options],
  ">": [Class.Comparison, Key.Options],
  ">=": [Class.Comparison, Key.Options],
  "==": [Class.Equality, Key.Options],
  "!=": [Class.Equality, Key.Options],
  BEGINSWITH: [Class.Substring, Key.Flags],
  ENDSWITH: [Class.Substring, Key.Flags],
  MATCHES: [Class.Matching, Key.Flags],
  LIKE: [Class.Like, Key.Flags],
  IN: [Class.In, Key.Flags],
  CONTAINS: [Class.In, Key.Flags],
  BETWEEN: [Class.Between],
};
/** NSSubstringPredicateOperator's position. */
const Position = { Start: 0, End: 1 } as const;

async function writeOperator(node: PredicateOperator, writer: ObjectWriter): Promise<void> {
  const { operator, options } = node;
  await writer.integer(Key.Modifier, modifierOf(node.quantifier));
  if (typeof operator === "object") {
    await writer.integer(Key.Type, CUSTOM_SELECTOR);
    return writer.plain(Key.Selector, operator.selector);
  }
  const type = OperatorType[operator],
    [name, optionsKey] = LAYOUTS[operator];
  await writer.integer(Key.Type, type);
  if (optionsKey) await writer.integer(optionsKey, options);
  if (name === Class.Comparison) await writer.integer(Key.Variant, type);
  if (name === Class.Equality) await writer.words("flag", Key.Negate, [Number(operator === "!=")]);
  if (name === Class.Substring)
    await writer.integer(Key.Position, operator === "ENDSWITH" ? Position.End : Position.Start);
}
async function readOperator(reader: ObjectReader): Promise<PredicateOperator> {
  const type = await reader.requiredInteger(Key.Type),
    modifier = await reader.requiredInteger(Key.Modifier);
  if (!isModifier(modifier))
    throw new ArchiveFormatError(`Archived predicate has the unknown modifier ${modifier}`);
  const quantifier = quantifierOf(modifier);
  if (type === CUSTOM_SELECTOR)
    return {
      operator: { selector: await reader.requiredText(Key.Selector) },
      quantifier,
      options: 0,
    };
  const operator = comparisonOf(type);
  if (!operator)
    throw new ArchiveFormatError(`Archived predicate has the unknown operator ${type}`);
  const [, optionsKey] = LAYOUTS[operator];
  // An integer that is not there reads as 0, as in decodeIntegerForKey:.
  const options = optionsKey ? await reader.integer(optionsKey) : 0;
  return { operator, quantifier, options };
}

/** The operator objects that stand in archived comparisons, and nowhere else. */
export class OperatorObjects {
  private readonly operators = new Map<number, PredicateOperator>();
  constructor(private readonly host: CodingHost) {
    for (const [name, parent] of CLASSES) host.hostClass(name, parent);
    installObjectCoding(host, Class.Base, {
      encode: (self, writer) => writeOperator(this.get(self), writer),
      decode: async (self, reader) => {
        this.operators.set(self, await readOperator(reader));
        return self;
      },
    });
    host.method(Class.Base, false, "dealloc", (self) => {
      this.operators.delete(self);
      host.destroy(self);
    });
  }
  /** An autoreleased object for an operator. */
  create(node: PredicateOperator): number {
    const { operator } = node;
    const [name] = typeof operator === "object" ? [Class.Custom] : LAYOUTS[operator];
    const object = this.host.alloc(this.host.classNamed(name));
    this.operators.set(object, node);
    return this.host.autorelease(object);
  }
  get(object: number): PredicateOperator {
    const operator = this.operators.get(object);
    if (operator) return operator;
    throw new ArchiveFormatError("Archived comparison predicate has no complete operator");
  }
}
