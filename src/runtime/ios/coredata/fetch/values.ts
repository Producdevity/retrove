import { AttributeType } from "../constants";
import type { CdHost } from "../host";
import { rootOf } from "../model/structure";
import type { EntityState } from "../model/state";
import type { Objects } from "../object/objects";
import type { SqlValue } from "../store/database";
import type { StoreState } from "../store/state";
import type { Literal } from "../../foundation/predicates/nodes";

const NUMBER_TEXT = /^\s*[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?\s*$/iu;
/** The key of a record no table has. */
const NO_RECORD = -1;
const NUMERIC: ReadonlySet<number> = new Set([
  ...[AttributeType.Integer16, AttributeType.Integer32, AttributeType.Integer64],
  ...[AttributeType.Decimal, AttributeType.Double, AttributeType.Float, AttributeType.Boolean],
]);
export const isNumeric = (type: number): boolean => NUMERIC.has(type);

export const spelledNumber = (text: string): number | undefined =>
  NUMBER_TEXT.test(text) ? Number(text) : undefined;

/** The number an NSNumber holds or a string spells. */
export function numberOf(host: CdHost, value: number): number | bigint | undefined {
  if (host.isKind(value, "NSString")) return spelledNumber(host.text(value));
  if (!host.isKind(value, "NSNumber")) return undefined;
  const number = host.ctx.state.numbers.get(value);
  if (typeof number === "bigint") return number;
  return number === undefined ? Number(host.ctx.h.numberText(value)) : Number(number);
}
/** Turns a predicate's constants into values a column can be compared with. */
export class ColumnValues {
  constructor(
    private readonly objects: Objects,
    private readonly store: StoreState,
  ) {}
  /** The value of a literal; undefined when the column cannot hold one like it. */
  literal(type: number, value: Literal): SqlValue | undefined {
    if (value === null) return null;
    if (typeof value === "string") {
      if (type === AttributeType.String) return value;
      return isNumeric(type) ? spelledNumber(value) : undefined;
    }
    if (type === AttributeType.String) return undefined;
    if (!isNumeric(type) && type !== AttributeType.Date) return undefined;
    return typeof value === "boolean" ? Number(value) : value;
  }
  /** The same for a guest object. */
  object(type: number, value: number): SqlValue | undefined {
    const { host } = this.objects;
    if (!value || host.isKind(value, "NSNull")) return null;
    if (type === AttributeType.String)
      return host.isKind(value, "NSString") ? host.text(value) : undefined;
    if (isNumeric(type)) return numberOf(host, value);
    if (type === AttributeType.Date)
      return host.isKind(value, "NSDate")
        ? host.ctx.late.dates.get().referenceTime(value)
        : undefined;
    if (type === AttributeType.Binary)
      return host.isKind(value, "NSData") ? new Uint8Array(host.bytes(value)) : undefined;
    return undefined;
  }
  /** The key of an object or an id among an entity's records; null for nil. */
  key(entity: EntityState, value: number): number | null | undefined {
    const { host, states, stores } = this.objects;
    if (!value || host.isKind(value, "NSNull")) return null;
    const id = (stores.ids.find(value) ?? states.find(value)?.id)?.current;
    if (!id) return undefined;
    const mine =
      id.store?.uuid === this.store.uuid && rootOf(id.entity).name === rootOf(entity).name;
    return mine ? id.key : NO_RECORD;
  }
}
