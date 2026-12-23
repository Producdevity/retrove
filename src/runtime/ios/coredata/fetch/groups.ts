import type { CdHost } from "../host";
import type { ModelObjects } from "../model/objects";
import { newAttribute, type EntityState } from "../model/state";
import type { Objects } from "../object/objects";
import { ObjectId, type Row } from "../store/cells";
import type { StoreState } from "../store/state";
import { scopeFor } from "../../foundation/predicates/evaluation";
import type { Operand } from "../../foundation/predicates/nodes";
import { followPath } from "./paths";
import { invalid } from "../host";
import { AttributeType, VALUE_CLASSES } from "../constants";

const AGGREGATES: ReadonlySet<string> = new Set([
  ...["average:", "count:", "max:", "median:", "min:", "mode:", "stddev:", "sum:"],
]);
const OPERATORS: ReadonlyMap<string, string> = new Map([
  ...([
    ["@avg", "average:"],
    ["@max", "max:"],
    ["@min", "min:"],
    ["@sum", "sum:"],
  ] as const),
]);

/** One entry of the dictionaries a request returns. */
export interface ResultColumn {
  readonly name: string;
  readonly operand: Operand;
  readonly aggregate: boolean;
  /** The attribute type the value should have, or 0. */
  readonly type: number;
}
/** `@max.price` is the function applied to every price. */
function operatorCall({ path }: Operand & { kind: "path" }): Operand | undefined {
  const dot = path.indexOf("."),
    name = OPERATORS.get(path.slice(0, dot));
  if (!name) return undefined;
  return { kind: "function", name, items: [{ kind: "path", path: path.slice(dot + 1) }] };
}
function aggregates(operand: Operand): boolean {
  if (operand.kind === "path") return Boolean(operatorCall(operand));
  if (operand.kind !== "function") return false;
  return AGGREGATES.has(operand.name) || operand.items.some(aggregates);
}

/** Works out expressions over stored records, alone or in groups. */
export class RowValues {
  readonly #host: CdHost;
  constructor(
    private readonly objects: Objects,
    private readonly entity: EntityState,
    private readonly stores: readonly StoreState[],
  ) {
    this.#host = objects.host;
  }
  /** What an entry of propertiesToFetch or propertiesToGroupBy names. */
  column(models: ModelObjects, item: number): ResultColumn {
    if (this.#host.isKind(item, "NSString")) return this.#path(this.#host.text(item));
    const property = models.properties.of(item);
    if (property.kind !== "expression") return this.#path(property.name);
    const operand = this.#host.predicates.operandOf(property.expression);
    return {
      ...{ name: property.name, operand },
      ...{ aggregate: aggregates(operand), type: property.resultType },
    };
  }
  #path(path: string): ResultColumn {
    const found = followPath(this.entity, path);
    if (!found || "missing" in found || found.steps.some(({ maxCount }) => maxCount !== 1))
      throw invalid(`Invalid keypath ${path} passed to setPropertiesToFetch:`);
    return { name: path, operand: { kind: "path", path }, aggregate: false, type: 0 };
  }
  #related(row: Row, path: string): Row | undefined {
    const cell = row.cells.get(path);
    return cell instanceof ObjectId
      ? this.stores.find((store) => store === cell.store)?.records.row(cell)
      : undefined;
  }
  /** The value at the end of a key path from a record, an id where that is an object. */
  async #value(row: Row, path: string): Promise<number> {
    const found = followPath(this.entity, path);
    if (!found || "missing" in found) throw invalid(`keypath ${path} not found in entity`);
    const { steps, attribute, counted } = found;
    let at: Row | undefined = row;
    for (const [index, step] of steps.entries()) {
      if (counted && index === steps.length - 1) {
        const { id }: Row = at,
          store = this.stores.find((candidate) => candidate === id.store);
        return this.#host.number(store?.records.related(id, step).length ?? 0);
      }
      at = this.#related(at, step.name);
      if (!at) return 0;
    }
    if (!attribute) return this.objects.stores.id(at.id);
    return this.objects.codec.guest(attribute, at.cells.get(attribute.name));
  }
  /** Puts the values of a group in the place of its key paths. */
  async #bound(operand: Operand, rows: readonly Row[]): Promise<Operand> {
    const [row] = rows;
    if (operand.kind === "self")
      return { kind: "object", pointer: row ? this.objects.stores.id(row.id) : 0 };
    if (operand.kind === "path" && !operand.target) {
      const call = operatorCall(operand);
      if (call) return this.#bound(call, rows);
      return { kind: "object", pointer: row ? await this.#value(row, operand.path) : 0 };
    }
    if (operand.kind !== "function") return operand;
    const [first] = operand.items;
    if (AGGREGATES.has(operand.name) && first && first.kind !== "list") {
      const values: number[] = [];
      for (const member of rows) values.push(await this.evaluate(first, [member]));
      return {
        ...operand,
        items: [{ kind: "object", pointer: this.#host.array(values.filter(Boolean)) }],
      };
    }
    const items: Operand[] = [];
    for (const item of operand.items) items.push(await this.#bound(item, rows));
    return { ...operand, items };
  }
  async evaluate(operand: Operand, rows: readonly Row[]): Promise<number> {
    const { ctx, predicates } = this.#host;
    return predicates.evaluator.value(await this.#bound(operand, rows), scopeFor(ctx, 0, 0));
  }
  async result({ operand, type, name }: ResultColumn, rows: readonly Row[]): Promise<number> {
    const value = await this.evaluate(operand, rows),
      wanted = VALUE_CLASSES.get(type);
    const isNumber = value !== 0 && this.#host.isKind(value, "NSNumber");
    if (!isNumber || (wanted !== "NSNumber" && type !== AttributeType.Decimal)) return value;
    const attribute = { ...newAttribute(name), type },
      { codec } = this.objects;
    return codec.guest(attribute, await codec.cell(attribute, value));
  }
  /** A text that equal values share. */
  same(value: number): string {
    const { ctx, text, isKind } = this.#host,
      id = this.objects.stores.ids.find(value);
    if (!value) return "";
    if (id) return this.objects.stores.uri(id);
    if (isKind(value, "NSString")) return `s${text(value)}`;
    if (isKind(value, "NSNumber")) return `n${ctx.h.numberText(value)}`;
    if (isKind(value, "NSDate")) return `d${ctx.late.dates.get().referenceTime(value)}`;
    return ctx.h.description(value);
  }
}
