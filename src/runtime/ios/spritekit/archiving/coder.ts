import { floatFromBits } from "../../abi/scalars";
import { geometryValues } from "../../foundation/archives/geometry-coding";
import { ArchiveFormatError } from "../../foundation/archives/graph";
import type { Point } from "../../uikit/touch/view-data";
import type { SkHost } from "../host";
import type { Box } from "../nodes/node-state";
import { isFields, type Fields } from "./fields";

const FIELDS_KEY = "retrove.fields";
const ENDLESS = "endless";
const POINT_NUMBERS = 2;
const RECT_NUMBERS = 4;

/**
 * Reads and writes one object in a keyed archive. SpriteKit's own keys are not documented, so
 * archives made here use other keys. Of those made by Xcode only emitters can be read.
 */
export class SkCoder {
  constructor(
    private readonly host: SkHost,
    private readonly coder: number,
  ) {}
  async setObject(key: string, object: number): Promise<void> {
    if (object)
      await this.host.send(this.coder, "encodeObject:forKey:", [object, this.host.string(key)]);
  }
  setArray(key: string, objects: readonly number[]): Promise<void> {
    return this.setObject(key, objects.length ? this.host.array(objects) : 0);
  }
  setFields(fields: Fields): Promise<void> {
    const text = JSON.stringify(fields, (_, value: unknown) =>
      value === Infinity ? ENDLESS : value,
    );
    return this.setObject(FIELDS_KEY, this.host.string(text));
  }
  /** An autoreleased object, or nil. */
  object(key: string): Promise<number> {
    return this.host.object(this.coder, "decodeObjectForKey:", [this.host.string(key)]);
  }
  async array(key: string): Promise<readonly number[]> {
    return this.host.items(await this.object(key));
  }
  /** Whether this runtime wrote the object. */
  native(): Promise<boolean> {
    return this.#has(FIELDS_KEY);
  }
  async #has(key: string): Promise<boolean> {
    const { host, coder } = this;
    return Boolean(await host.object(coder, "containsValueForKey:", [host.string(key)]));
  }
  /** A number that is archived either by itself or as an NSNumber; undefined without one. */
  async number(key: string): Promise<number | undefined> {
    const { host, coder } = this;
    if (!(await this.#has(key))) return undefined;
    try {
      return floatFromBits(await host.object(coder, "decodeFloatForKey:", [host.string(key)]));
    } catch (error) {
      if (!(error instanceof ArchiveFormatError)) throw error;
    }
    const object = await this.object(key);
    return object ? floatFromBits(await host.object(object, "floatValue")) : undefined;
  }
  async text(key: string): Promise<string | undefined> {
    const object = await this.object(key);
    return object ? this.host.text(object) : undefined;
  }
  /** A point or size that is archived as text or as an NSValue; undefined without one. */
  async point(key: string): Promise<Point | undefined> {
    const values = await this.#geometry(key, "CGPointValue", POINT_NUMBERS);
    if (!values) return undefined;
    const [x = 0, y = 0] = values;
    return [x, y];
  }
  async rect(key: string): Promise<Box | undefined> {
    const values = await this.#geometry(key, "CGRectValue", RECT_NUMBERS);
    if (!values) return undefined;
    const [x = 0, y = 0, width = 0, height = 0] = values;
    return [x, y, width, height];
  }
  async #geometry(key: string, getter: string, count: number): Promise<number[] | undefined> {
    const { host } = this,
      object = await this.object(key);
    if (!object) return undefined;
    return host.isKind(object, "NSString")
      ? geometryValues(host.text(object), count)
      : host.floats(object, getter, [], count);
  }
  /** How many objects an archived collection has. */
  async count(key: string): Promise<number> {
    const object = await this.object(key);
    return object && this.host.object(object, "count");
  }
  async fields(className: string): Promise<Fields> {
    const text = await this.object(FIELDS_KEY);
    if (!text)
      throw new Error(
        `This ${className} archive was not made by Retrove; only emitters can be read from other .sks files`,
      );
    const fields: unknown = JSON.parse(this.host.text(text), (_, value: unknown) =>
      value === ENDLESS ? Infinity : value,
    );
    if (!isFields(fields)) throw new Error(`The ${className} archive is damaged`);
    return fields;
  }
}
