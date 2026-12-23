import { archiveArray } from "../../foundation/archives/graph";
import {
  COMPARISONS,
  Option,
  type Comparison,
  type Element,
  type Expression,
  type Operand,
  type Quantifier,
} from "../../foundation/predicates/nodes";
import type { ArchiveReader, ArchivedObject } from "./archive";

/** NSPredicateOperatorType, as operator objects archive it. */
const OPERATORS: ReadonlyMap<number, Comparison> = new Map<number, Comparison>(
  Object.entries({
    0: "<",
    1: "<=",
    2: ">",
    3: ">=",
    4: "==",
    5: "!=",
    6: "MATCHES",
    7: "LIKE",
    8: "BEGINSWITH",
    9: "ENDSWITH",
    10: "IN",
    99: "CONTAINS",
    100: "BETWEEN",
  } as const).map(([type, operator]) => [Number(type), operator]),
);
const CompoundType = { Not: 0, And: 1, Or: 2 } as const;
const QUANTIFIERS: readonly (Quantifier | undefined)[] = [undefined, "ALL", "ANY"];
const ELEMENTS: readonly Element[] = ["FIRST", "LAST", "SIZE"];
const KEY_PATH_SELECTORS: readonly string[] = ["valueForKeyPath:", "valueForKey:"];
const ALL_OPTIONS = Option.Case | Option.Diacritic | Option.Normalized | Option.Locale;

/**
 * Builds the parsed form of archived NSPredicate and NSExpression objects. One this runtime cannot
 * evaluate fails when it is used, so that it does not cost the app its whole model.
 */
export class ArchivedPredicates {
  constructor(
    private readonly reader: ArchiveReader,
    /** The guest object for an archived constant. */
    private readonly constant: (field: unknown) => Promise<number>,
    /** An operand that fails with `reason` once something asks for its value. */
    private readonly unusable: (reason: string) => Operand,
  ) {}
  async predicate(field: unknown): Promise<Expression> {
    try {
      return await this.#predicate(field);
    } catch (failure) {
      return {
        ...{ kind: "compare", operator: "==", options: 0 },
        ...{ left: this.#failing(failure), right: { kind: "literal", value: true } },
      };
    }
  }
  async expression(field: unknown): Promise<Operand> {
    try {
      return await this.#expression(field);
    } catch (failure) {
      return this.#failing(failure);
    }
  }
  #failing(failure: unknown): Operand {
    if (failure instanceof Error) return this.unusable(failure.message);
    throw failure;
  }
  async #predicate(field: unknown): Promise<Expression> {
    const { reader } = this,
      object = reader.object(field);
    if (!object) throw new Error("A compiled model refers to a missing predicate");
    const { fields } = object;
    switch (object.className) {
      case "NSComparisonPredicate":
        return this.#comparison(object);
      case "NSCompoundPredicate": {
        const children: Expression[] = [];
        for (const child of reader.list(fields.NSSubpredicates))
          children.push(await this.#predicate(child));
        const type = reader.number(fields.NSCompoundPredicateType) ?? CompoundType.Not;
        const [child] = children;
        if (type === CompoundType.Not && child) return { kind: "not", child };
        return { kind: type === CompoundType.Or ? "or" : "and", children };
      }
      case "NSTruePredicate":
        return { kind: "constant", value: true };
      case "NSFalsePredicate":
        return { kind: "constant", value: false };
      default:
        throw new Error(`Compiled models with ${object.className} are not implemented`);
    }
  }
  async #comparison({ fields }: ArchivedObject): Promise<Expression> {
    const { reader } = this;
    const operator = reader.object(fields.NSPredicateOperator)?.fields ?? {};
    const type = reader.number(operator.NSOperatorType);
    const comparison = type === undefined ? undefined : OPERATORS.get(type);
    if (!comparison || !COMPARISONS.includes(comparison))
      throw new Error(`Compiled models with predicate operator ${type} are not implemented`);
    const options =
      (reader.number(operator.NSOptions) ?? 0) |
      (reader.number(operator.NSFlags) ?? 0) |
      (reader.number(fields.NSOptions) ?? 0);
    return {
      kind: "compare",
      operator: comparison,
      left: await this.#expression(fields.NSLeftExpression),
      right: await this.#expression(fields.NSRightExpression),
      quantifier: QUANTIFIERS[reader.number(operator.NSModifier) ?? 0],
      options: options & ALL_OPTIONS,
    };
  }
  async #expression(field: unknown): Promise<Operand> {
    const { reader } = this,
      object = reader.object(field);
    if (!object) throw new Error("A compiled model refers to a missing expression");
    const { fields } = object;
    switch (object.className) {
      case "NSConstantValueExpression":
        return { kind: "object", pointer: await this.constant(fields.NSConstantValue) };
      case "NSSelfExpression":
        return { kind: "self" };
      case "NSVariableExpression":
        return { kind: "variable", name: reader.text(fields.NSVariable) ?? "" };
      case "NSKeyPathSpecifierExpression":
        return { kind: "path", path: reader.text(fields.NSKeyPath) ?? "" };
      case "NSSymbolicExpression":
        return this.#element(object);
      case "NSAggregateExpression":
        return { kind: "list", items: await this.#expressions(fields.NSCollection) };
      case "NSKeyPathExpression":
      case "NSFunctionExpression":
        return this.#function(object);
      default:
        throw new Error(`Compiled models with ${object.className} are not implemented`);
    }
  }
  /** FIRST, LAST or SIZE between the brackets of `path[…]`. */
  #element({ fields }: ArchivedObject): Operand {
    const words = Object.values(fields).map((field) => this.reader.text(field)),
      name = ELEMENTS.find((element) => words.includes(element));
    if (!name) throw new Error("Compiled models with other symbols are not implemented");
    return { kind: "element", name };
  }
  async #expressions(field: unknown): Promise<Operand[]> {
    const { reader } = this;
    const listed = reader.object(field) ? reader.list(field) : archiveArray(field ?? []);
    const operands: Operand[] = [];
    for (const item of listed) operands.push(await this.#expression(item));
    return operands;
  }
  async #function({ fields }: ArchivedObject): Promise<Operand> {
    const direct = this.reader.text(fields.NSKeyPath);
    if (direct !== undefined) return { kind: "path", path: direct };
    const name = this.reader.text(fields.NSSelectorName) ?? "",
      items = await this.#expressions(fields.NSArguments),
      target =
        fields.NSOperand === undefined ? undefined : await this.#expression(fields.NSOperand);
    const [first] = items;
    if (KEY_PATH_SELECTORS.includes(name) && first?.kind === "path")
      return target && target.kind !== "self" ? { ...first, target } : first;
    const builtIn = !target || (target.kind === "object" && !target.pointer);
    return { kind: "function", name, items, ...(!builtIn && { target }) };
  }
}
