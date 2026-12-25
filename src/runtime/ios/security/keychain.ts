import { isRecord } from "../../../domain/validation";
import {
  AttributeKeys,
  BinaryKeys,
  NumericKeys,
  PasswordClasses,
  PrimaryKeys,
  SecurityKey,
  SecurityStatus,
} from "./constants";
export type KeychainValue = string | number | Uint8Array;
export type KeychainAttributes = Readonly<Record<string, KeychainValue>>;
interface KeychainStorage {
  read(): Promise<unknown>;
  write(items: readonly KeychainAttributes[]): Promise<boolean>;
}
export class KeychainError extends Error {
  constructor(readonly status: number) {
    super("Keychain error " + status);
  }
}
const MAX_ITEMS = 4096;
const MAX_ITEM_BYTES = 1_048_576;
function attributes(value: unknown): KeychainAttributes {
  if (!isRecord(value)) throw new KeychainError(SecurityStatus.Decode);
  const result: Record<string, KeychainValue> = {};
  for (const [key, item] of Object.entries(value)) {
    if (!AttributeKeys.has(key)) throw new KeychainError(SecurityStatus.Decode);
    const isText = key === SecurityKey.Generic && typeof item === "string";
    if (
      !isText &&
      (BinaryKeys.has(key) ? !(item instanceof Uint8Array) : typeof item !== attributeType(key))
    )
      throw new KeychainError(SecurityStatus.Decode);
    if (typeof item === "number") {
      if (!Number.isInteger(item)) throw new KeychainError(SecurityStatus.Decode);
      result[key] = item;
      continue;
    }
    if (typeof item !== "string" && !(item instanceof Uint8Array))
      throw new KeychainError(SecurityStatus.Decode);
    if (item.length > MAX_ITEM_BYTES) throw new KeychainError(SecurityStatus.Parameter);
    result[key] = item;
  }
  const itemClass = result[SecurityKey.Class];
  if (typeof itemClass !== "string" || !PasswordClasses.has(itemClass))
    throw new KeychainError(SecurityStatus.Unimplemented);
  return result;
}
function attributeType(key: string): "number" | "string" {
  return NumericKeys.has(key) ? "number" : "string";
}
function same(left: KeychainValue | undefined, right: KeychainValue): boolean {
  if (!(left instanceof Uint8Array) || !(right instanceof Uint8Array)) return left === right;
  return left.length === right.length && left.every((value, index) => value === right[index]);
}
function matches(item: KeychainAttributes, query: KeychainAttributes): boolean {
  return Object.entries(query).every(([key, value]) => same(item[key], value));
}
function duplicate(left: KeychainAttributes, right: KeychainAttributes): boolean {
  const itemClass = left[SecurityKey.Class];
  const keys = typeof itemClass === "string" ? PrimaryKeys[itemClass] : undefined;
  return (keys ?? []).every((key) => (left[key] ?? "") === (right[key] ?? ""));
}
function selects(item: KeychainAttributes, query: KeychainAttributes, reference?: Uint8Array) {
  return matches(item, query) && (!reference || same(persistentReference(item), reference));
}
const REFERENCE_PREFIX = "retrove-keychain:";
/** An item's persistent reference: opaque bytes naming the attributes that identify it. */
export function persistentReference(item: KeychainAttributes): Uint8Array {
  const itemClass = item[SecurityKey.Class];
  const keys = typeof itemClass === "string" ? (PrimaryKeys[itemClass] ?? []) : [];
  const identity = keys.map((key) => item[key] ?? "").map(String);
  return new TextEncoder().encode(REFERENCE_PREFIX + JSON.stringify(identity));
}
export class Keychain {
  private pending: Promise<void> = Promise.resolve();
  constructor(private readonly storage: KeychainStorage) {}
  transaction<T>(operation: (items: KeychainAttributes[]) => Promise<T>): Promise<T> {
    const result = this.pending.then(async () => {
      let value: unknown;
      try {
        value = await this.storage.read();
      } catch {
        throw new KeychainError(SecurityStatus.Decode);
      }
      if (!Array.isArray(value) || value.length > MAX_ITEMS)
        throw new KeychainError(SecurityStatus.Decode);
      const items: readonly unknown[] = value;
      return operation(items.map(attributes));
    });
    this.pending = result.then(
      () => {},
      () => {},
    );
    return result;
  }
  query(query: KeychainAttributes, reference?: Uint8Array): Promise<KeychainAttributes[]> {
    return this.transaction((items) =>
      Promise.resolve(items.filter((item) => selects(item, query, reference))),
    );
  }
  async add(value: KeychainAttributes): Promise<void> {
    const item = attributes(value);
    return this.transaction(async (items) => {
      if (items.length >= MAX_ITEMS) throw new KeychainError(SecurityStatus.IO);
      if (items.some((other) => duplicate(item, other)))
        throw new KeychainError(SecurityStatus.Duplicate);
      if (!(await this.storage.write([...items, item]))) throw new KeychainError(SecurityStatus.IO);
    });
  }
  async update(
    query: KeychainAttributes,
    changes: KeychainAttributes,
    reference?: Uint8Array,
  ): Promise<void> {
    return this.transaction(async (items) => {
      let changed = false;
      const result = items.map((item) => {
        if (!selects(item, query, reference)) return item;
        changed = true;
        return attributes({ ...item, ...changes });
      });
      if (!changed) throw new KeychainError(SecurityStatus.NotFound);
      if (
        result.some((item, index) =>
          result.some((other, otherIndex) => index !== otherIndex && duplicate(item, other)),
        )
      )
        throw new KeychainError(SecurityStatus.Duplicate);
      if (!(await this.storage.write(result))) throw new KeychainError(SecurityStatus.IO);
    });
  }
  async delete(query: KeychainAttributes, reference?: Uint8Array): Promise<void> {
    return this.transaction(async (items) => {
      const remaining = items.filter((item) => !selects(item, query, reference));
      if (remaining.length === items.length) throw new KeychainError(SecurityStatus.NotFound);
      if (!(await this.storage.write(remaining))) throw new KeychainError(SecurityStatus.IO);
    });
  }
}
