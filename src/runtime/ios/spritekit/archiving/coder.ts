import type { SkHost } from "../host";
import { isFields, type Fields } from "./fields";

const FIELDS_KEY = "retrove.fields";
const ENDLESS = "endless";

/**
 * Reads and writes one object in a keyed archive. SpriteKit's own keys are not documented, so
 * archives made here use other keys, and those made by Xcode are refused instead of half read.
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
  async fields(className: string): Promise<Fields> {
    const text = await this.object(FIELDS_KEY);
    if (!text)
      throw new Error(
        `This ${className} archive was not made by Retrove; .sks files are not supported`,
      );
    const fields: unknown = JSON.parse(this.host.text(text), (_, value: unknown) =>
      value === ENDLESS ? Infinity : value,
    );
    if (!isFields(fields)) throw new Error(`The ${className} archive is damaged`);
    return fields;
  }
}
