import type { GuestArguments, HostResult } from "../objc/host";
import {
  Keychain,
  KeychainError,
  persistentReference,
  type KeychainAttributes,
  type KeychainValue,
} from "./keychain";
import {
  AttributeKeys,
  BinaryKeys,
  NumericKeys,
  PasswordClasses,
  SecurityKey,
  SecurityStatus,
  SecurityValue,
} from "./constants";
interface SecurityHost {
  entries(pointer: number): ReadonlyArray<readonly [number, number]>;
  isKind(pointer: number, name: string): boolean;
  text(pointer: number): string;
  bytes(pointer: number): Uint8Array;
  send(self: number, selector: string, args?: number[]): Promise<HostResult>;
  property(value: unknown): number;
  retain(pointer: number): number;
  release(pointer: number): Promise<void>;
  write(pointer: number, value: number): void;
  read(): Promise<unknown>;
  save(items: readonly KeychainAttributes[]): Promise<boolean>;
}
interface Query {
  readonly attributes: KeychainAttributes;
  readonly data: boolean;
  readonly attributesResult: boolean;
  readonly all: boolean;
  readonly persistentRef: boolean;
  /** The item a kSecValuePersistentRef names. */
  readonly reference: Uint8Array | undefined;
}
async function query(host: SecurityHost, pointer: number, partial = false): Promise<Query> {
  if (!host.isKind(pointer, "NSDictionary")) throw new KeychainError(SecurityStatus.Parameter);
  const attributes: Record<string, KeychainValue> = {};
  let data = false,
    attributesResult = false,
    persistentRef = false,
    all = false,
    reference: Uint8Array | undefined;
  for (const [keyPointer, value] of host.entries(pointer)) {
    const key = host.text(keyPointer);
    if (RETURN_KEYS.has(key)) {
      if (!host.isKind(value, "NSNumber")) throw new KeychainError(SecurityStatus.Parameter);
      const enabled = Boolean(await host.send(value, "boolValue"));
      if (key === SecurityKey.ReturnData) data = enabled;
      else if (key === SecurityKey.ReturnAttributes) attributesResult = enabled;
      else if (key === SecurityKey.ReturnPersistentRef) persistentRef = enabled;
      else if (enabled) throw new KeychainError(SecurityStatus.Unimplemented);
    } else if (key === SecurityKey.ValuePersistentRef) {
      if (!host.isKind(value, "NSData")) throw new KeychainError(SecurityStatus.Parameter);
      reference = host.bytes(value);
    } else if (key === SecurityKey.Synchronizable && isAnySynchronizable(host, value)) {
      continue;
    } else if (key === SecurityKey.MatchLimit) {
      const limit = host.text(value);
      if (limit !== SecurityValue.One && limit !== SecurityValue.All)
        throw new KeychainError(SecurityStatus.Parameter);
      all = limit === SecurityValue.All;
    } else {
      if (!AttributeKeys.has(key)) throw new KeychainError(SecurityStatus.Unimplemented);
      attributes[key] = await attribute(host, key, value);
    }
  }
  const itemClass = attributes[SecurityKey.Class];
  const classless = partial || reference !== undefined;
  if (!classless && (typeof itemClass !== "string" || !PasswordClasses.has(itemClass)))
    throw new KeychainError(SecurityStatus.Unimplemented);
  return { attributes, data, attributesResult, all, persistentRef, reference };
}
const RETURN_KEYS = new Set<string>([
  SecurityKey.ReturnData,
  SecurityKey.ReturnAttributes,
  SecurityKey.ReturnPersistentRef,
  SecurityKey.ReturnRef,
]);
function isAnySynchronizable(host: SecurityHost, value: number): boolean {
  return host.isKind(value, "NSString") && host.text(value) === SecurityValue.SynchronizableAny;
}
async function attribute(host: SecurityHost, key: string, value: number): Promise<KeychainValue> {
  const kind = BinaryKeys.has(key) ? "NSData" : NumericKeys.has(key) ? "NSNumber" : "NSString";
  if (key === SecurityKey.Generic && host.isKind(value, "NSString")) return host.text(value);
  if (!host.isKind(value, kind)) throw new KeychainError(SecurityStatus.Parameter);
  if (kind === "NSData") return host.bytes(value);
  if (kind === "NSString") return host.text(value);
  const number = await host.send(value, "intValue");
  if (typeof number !== "number") throw new KeychainError(SecurityStatus.Parameter);
  return number | 0;
}
function entry(item: KeychainAttributes, options: Query): KeychainValue | KeychainAttributes {
  const reference = persistentReference(item);
  const wanted = [options.data, options.attributesResult, options.persistentRef];
  if (wanted.filter(Boolean).length === 1) {
    if (options.persistentRef) return reference;
    if (!options.attributesResult) return item[SecurityKey.Data] ?? new Uint8Array();
  }
  const copy: Record<string, KeychainValue> = options.attributesResult ? { ...item } : {};
  if (options.data) copy[SecurityKey.Data] = item[SecurityKey.Data] ?? new Uint8Array();
  else delete copy[SecurityKey.Data];
  if (options.persistentRef) copy[SecurityKey.ValuePersistentRef] = reference;
  return copy;
}
function result(
  host: SecurityHost,
  items: readonly KeychainAttributes[],
  options: Query,
  out: number,
): void {
  if (!out) return;
  if (!options.data && !options.attributesResult && !options.persistentRef) {
    host.write(out, 0);
    return;
  }
  const values = items.map((item) => entry(item, options));
  host.write(out, host.retain(host.property(options.all ? values : values[0])));
}
export function securityImports(host: SecurityHost) {
  const store = new Keychain({ read: () => host.read(), write: (items) => host.save(items) });
  const execute =
    (operation: (args: GuestArguments) => Promise<void>) => async (args: GuestArguments) => {
      try {
        await operation(args);
        return SecurityStatus.Success;
      } catch (error) {
        if (error instanceof KeychainError) return error.status;
        throw error;
      }
    };
  return {
    _sec_retain: (args: GuestArguments) => host.retain(args(0)),
    _sec_release: (args: GuestArguments) => host.release(args(0)),
    _SecItemCopyMatching: execute(async (args) => {
      const options = await query(host, args(0)),
        items = await store.query(options.attributes, options.reference);
      if (!items.length) throw new KeychainError(SecurityStatus.NotFound);
      result(host, options.all ? items : items.slice(0, 1), options, args(1));
    }),
    _SecItemAdd: execute(async (args) => {
      const options = await query(host, args(0));
      await store.add(options.attributes);
      result(host, [options.attributes], options, args(1));
    }),
    _SecItemUpdate: execute(async (args) => {
      const options = await query(host, args(0));
      await store.update(
        options.attributes,
        (await query(host, args(1), true)).attributes,
        options.reference,
      );
    }),
    _SecItemDelete: execute(async (args) => {
      const options = await query(host, args(0));
      await store.delete(options.attributes, options.reference);
    }),
  };
}
