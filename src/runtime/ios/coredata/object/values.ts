import { AttributeType, VALUE_CLASSES } from "../constants";
import { invalid, type CdHost } from "../host";
import type { AttributeState } from "../model/state";
import { ObjectId, type Cell } from "../store/cells";
import { decimalText, parseDecimal } from "../../foundation/decimal/value";

const REFERENCE_SECONDS = 978_307_200;
const DEFAULT_TRANSFORMER = "NSKeyedUnarchiveFromData";
/** The first byte of a value that may be kept outside the database. */
const Storage = { Inline: 1, File: 2 } as const;
const INTEGERS: ReadonlySet<number> = new Set([
  AttributeType.Integer16,
  AttributeType.Integer32,
  AttributeType.Integer64,
]);

/** Reads a value kept in a file of its own beside the store. */
export type ReadExternal = (name: string) => Promise<Uint8Array | undefined>;

/** Turns stored cells into Foundation objects and back. */
export class ValueCodec {
  constructor(readonly host: CdHost) {}

  /** An autoreleased object for a cell; a promise only for values that take app code or files. */
  guest(
    attribute: AttributeState,
    cell: Cell | undefined,
    external?: ReadExternal,
  ): number | Promise<number> {
    if (cell === null || cell === undefined || cell instanceof ObjectId) return 0;
    const { host } = this;
    if (cell instanceof Uint8Array) return this.#fromBytes(attribute, cell, external);
    switch (attribute.type) {
      case AttributeType.Boolean:
        return host.number(Boolean(cell));
      case AttributeType.Date:
        return host.ctx.h.date(Number(cell) + REFERENCE_SECONDS);
      case AttributeType.Decimal:
        return host.ctx.late.decimals.get().make(parseDecimal(String(cell)));
      case AttributeType.String:
        return host.string(String(cell));
      default:
        return typeof cell === "string" ? host.string(cell) : host.number(Number(cell));
    }
  }
  #fromBytes(
    attribute: AttributeState,
    cell: Uint8Array,
    external: ReadExternal | undefined,
  ): number | Promise<number> {
    if (!attribute.externalStorage) return this.#decoded(attribute, cell);
    const [kind] = cell;
    if (kind === Storage.Inline) return this.#decoded(attribute, cell.subarray(1));
    if (kind !== Storage.File) return this.#decoded(attribute, cell);
    const name = new TextDecoder().decode(cell.subarray(1)).replace(/\0+$/u, "");
    return (async () => {
      const bytes = await external?.(name);
      if (!bytes) throw new Error(`The store's external data ${name} is missing`);
      return this.#decoded(attribute, bytes);
    })();
  }
  #decoded(attribute: AttributeState, bytes: Uint8Array): number | Promise<number> {
    const data = this.host.data(bytes);
    return attribute.type === AttributeType.Transformable
      ? this.#transformed(attribute, data, false)
      : data;
  }
  async #transformed(attribute: AttributeState, value: number, storing: boolean): Promise<number> {
    const { host } = this,
      name = attribute.transformer ?? DEFAULT_TRANSFORMER;
    const transformer = await host.object(
      host.classNamed("NSValueTransformer"),
      "valueTransformerForName:",
      [host.string(name)],
    );
    if (!transformer) throw invalid(`There is no value transformer named ${name}`);
    // The unarchiving transformers turn data into objects; an app's own one makes data.
    const { reversed } = this.#direction(name);
    const selector = storing === reversed ? "reverseTransformedValue:" : "transformedValue:";
    return host.object(transformer, selector, [value]);
  }
  #direction(name: string): { reversed: boolean } {
    return { reversed: name.endsWith("UnarchiveFromData") };
  }
  /** The cell a store keeps for a value. */
  cell(attribute: AttributeState, value: number): Cell | Promise<Cell> {
    if (!value) return null;
    const { host } = this;
    if (attribute.type === AttributeType.Transformable)
      return this.#transformed(attribute, value, true).then((data) =>
        data ? this.#stored(attribute, host.bytes(data)) : null,
      );
    if (attribute.type === AttributeType.Binary) return this.#stored(attribute, host.bytes(value));
    if (attribute.type === AttributeType.String) return host.text(value);
    if (attribute.type === AttributeType.Date)
      return host.ctx.late.dates.get().referenceTime(value);
    if (attribute.type === AttributeType.Decimal) {
      const decimal = host.ctx.late.decimals.get().value(value);
      return decimal ? decimalText(decimal) : host.ctx.h.numberText(value);
    }
    return this.#number(attribute, value);
  }
  #stored(attribute: AttributeState, bytes: Uint8Array): Uint8Array {
    if (!attribute.externalStorage) return new Uint8Array(bytes);
    const stored = new Uint8Array(bytes.length + 1);
    stored[0] = Storage.Inline;
    stored.set(bytes, 1);
    return stored;
  }
  #number(attribute: AttributeState, value: number): Cell {
    const number = this.host.ctx.state.numbers.get(value);
    if (number === undefined) throw invalid(`${attribute.name} does not hold a number`);
    if (typeof number === "boolean") return Number(number);
    if (attribute.type === AttributeType.Boolean) return Number(Boolean(number));
    if (attribute.type === AttributeType.Float) return Math.fround(Number(number));
    if (!INTEGERS.has(attribute.type) || typeof number === "bigint") return number;
    return Math.trunc(number);
  }
  /** Refuses a value whose class does not suit the attribute, as setting it does. */
  check(attribute: AttributeState, value: number): void {
    const wanted = VALUE_CLASSES.get(attribute.type);
    if (!value || !wanted || this.host.isKind(value, wanted)) return;
    const { host } = this,
      given = host.className(host.classOf(value));
    throw invalid(
      `Unacceptable type of value for attribute: property = "${attribute.name}"; desired type = ${wanted}; given type = ${given}; value = ${host.ctx.h.description(value)}.`,
    );
  }
}
