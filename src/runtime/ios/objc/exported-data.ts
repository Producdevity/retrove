import { WORD_BYTES } from "../abi/scalars";
import type { CoreFoundation } from "../foundation/corefoundation";
import { GameKitIntervals } from "../gamekit/constants";
import { IOSPlatform } from "../platform";
import {
  COORDINATE_CONSTANTS,
  LocationAccuracy,
  LocationFilters,
  LocationLimits,
} from "../services/core-location";
import { DOWNLOAD_TIME_REMAINING_UNKNOWN } from "../storekit/constants";
import { CORE_MEDIA_CONSTANTS } from "../media/core-media-time";
import { PasteboardTypeLists } from "../uikit/pasteboard";
import { UIKIT_TIME_INTERVALS } from "../uikit/exported-symbols";
import type { ObjcCore } from "./core";
import { LONG_CONSTANTS } from "../foundation/service-symbols";
import { BEGIN_TIME_AT_ZERO } from "../avfoundation/symbols/exported";
import { exportedStringNames } from "./exported-strings";
import type { FoundationObjects } from "./late-bindings";
import { SQLITE_VERSION } from "../../sqlite/engine";
import { MINIMUM_INSTANCE_SIZE } from "./class-registry";
import { BLOCK_KINDS } from "./root-object";
import { CALLBACK_SYMBOLS } from "../foundation/pointer-tables/callbacks";
import { corePointerTables } from "./pointer-tables";

const EXCEPTION_TYPE_PREFIX = "_OBJC_EHTYPE_$_";
const CLASS_SYMBOL = /^_OBJC_(CLASS|METACLASS)_\$_(.+)$/;
const DOUBLE_BYTES = 8;
const BOOLEANS = new Map([
  ["_kCFBooleanTrue", true],
  ["_kCFBooleanFalse", false],
]);
const DOUBLE_CONSTANTS = new Map<string, number>([
  ...Object.entries(LocationAccuracy),
  ...Object.entries(LocationFilters),
  ...Object.entries(LocationLimits),
  ...Object.entries(UIKIT_TIME_INTERVALS),
  ...Object.entries(GameKitIntervals),
  ["_AVCoreAnimationBeginTimeAtZero", BEGIN_TIME_AT_ZERO],
  ["_SKDownloadTimeRemainingUnknown", DOWNLOAD_TIME_REMAINING_UNKNOWN],
  ["_kCFCoreFoundationVersionNumber", IOSPlatform.CoreFoundationVersion],
  ["_NSFoundationVersionNumber", IOSPlatform.FoundationVersion],
]);
const STRUCTURE_CONSTANTS: ReadonlyMap<string, Uint8Array> = new Map([
  ...CORE_MEDIA_CONSTANTS,
  ...COORDINATE_CONSTANTS,
]);
// UIBackgroundTaskInvalid is an exported integer; apps compare task identifiers against it.
const INTEGER_CONSTANTS = new Map<string, number>([
  ["_UIBackgroundTaskInvalid", 0],
  ["_kSecRandomDefault", 0],
  ["_sqlite3_data_directory", 0],
  ["_sqlite3_temp_directory", 0],
]);
/** Data symbols that hold an NSArray of NSString constants. */
const ARRAY_DATA = new Map<string, readonly string[]>(Object.entries(PasteboardTypeLists));
/** Data symbols that are character arrays: the symbol's address holds the bytes. */
const TEXT_DATA = new Map<string, string>([["_sqlite3_version", SQLITE_VERSION]]);
const CONSTANT_STRING_CLASS = "___CFConstantStringClassReference";
const EMPTY_CLASS_DATA = ["__objc_empty_cache", "__objc_empty_vtable"];
/** The data symbols resolved by name alone; classes and geometry constants have their own tables. */
export function dataSymbolNames(): string[] {
  return [
    ...BOOLEANS.keys(),
    ...DOUBLE_CONSTANTS.keys(),
    ...INTEGER_CONSTANTS.keys(),
    ...LONG_CONSTANTS.keys(),
    ...TEXT_DATA.keys(),
    ...ARRAY_DATA.keys(),
    ...STRUCTURE_CONSTANTS.keys(),
    ...exportedStringNames().keys(),
    ...CALLBACK_SYMBOLS,
    ...BLOCK_KINDS.map((kind) => `__NSConcrete${kind}Block`),
    CONSTANT_STRING_CLASS,
    ...EMPTY_CLASS_DATA,
  ];
}
export interface DataSources {
  readonly cf: CoreFoundation;
  readonly foundation: FoundationObjects;
  readonly networkData: (name: string) => number | undefined;
  readonly blockClasses: ReadonlyMap<string, number>;
  readonly geometryConstants: ReadonlyMap<string, number>;
  /** An immutable NSArray holding `items`, owned by the caller. */
  readonly array: (items: number[]) => number;
  /** objc_empty_cache and objc_empty_vtable. */
  readonly emptyCache: number;
}
/** Guest words the runtime allocates once and hands out for every lookup of a symbol. */
function slots(core: ObjcCore) {
  const values = new Map<string, number>();
  return (name: string, size: number, fill: (slot: number) => void): number => {
    let slot = values.get(name);
    if (slot === undefined) {
      slot = core.memory.zero(size);
      fill(slot);
      values.set(name, slot);
    }
    return slot;
  };
}
const internedStrings = new WeakMap<ObjcCore, (constant: string) => number>();
/** The guest word holding each NSString constant, created once per text. */
export function internedSlots(core: ObjcCore): (constant: string) => number {
  const existing = internedStrings.get(core);
  if (existing) return existing;
  const { memory, registry, ownership, strings } = core,
    addresses = new Map<string, number>();
  const intern = (constant: string): number => {
    let address = addresses.get(constant);
    if (address === undefined) {
      const instance = strings.makeString(
        constant,
        ownership.alloc(registry.names.get("NSConstantString") ?? 0),
      );
      ownership.owned.delete(instance);
      address = memory.zero(WORD_BYTES);
      memory.write(address, instance);
      addresses.set(constant, address);
    }
    return address;
  };
  internedStrings.set(core, intern);
  return intern;
}
/** The immortal NSString an exported constant of this text holds. */
export function constantString(core: ObjcCore, text: string): number {
  return core.memory.read(internedSlots(core)(text));
}
/** Exported NSString constants live for the lifetime of the guest. */
function exportedStrings(core: ObjcCore) {
  const names = exportedStringNames(),
    intern = internedSlots(core);
  return (name: string): number | undefined => {
    const constant = names.get(name);
    return constant ? intern(constant) : undefined;
  };
}
/** Values for the scalar constants Foundation, CoreFoundation and CoreLocation export. */
function scalarData(core: ObjcCore, sources: DataSources) {
  const { memory, ownership } = core;
  const booleans = slots(core),
    integers = slots(core);
  return (name: string): number | undefined => {
    const boolean = BOOLEANS.get(name);
    if (boolean !== undefined)
      return booleans(name, WORD_BYTES, (slot) =>
        memory.write(slot, ownership.retain(sources.foundation.number(boolean))),
      );
    if (name.startsWith("_kCF")) {
      const address = sources.cf.resolveData(name);
      if (address !== null) return address;
    }
    const double = DOUBLE_CONSTANTS.get(name);
    if (double !== undefined)
      return integers(name, DOUBLE_BYTES, (slot) =>
        memory.writeBytes(slot, new Uint8Array(new Float64Array([double]).buffer)),
      );
    const long = LONG_CONSTANTS.get(name);
    if (long !== undefined)
      return integers(name, DOUBLE_BYTES, (slot) =>
        memory.writeBytes(slot, new Uint8Array(new BigInt64Array([long]).buffer)),
      );
    const integer = INTEGER_CONSTANTS.get(name);
    if (integer !== undefined)
      return integers(name, WORD_BYTES, (slot) => memory.write(slot, integer));
    const bytes = STRUCTURE_CONSTANTS.get(name);
    if (bytes !== undefined)
      return integers(name, bytes.length, (slot) => memory.writeBytes(slot, bytes));
    const strings = ARRAY_DATA.get(name);
    if (strings !== undefined)
      return integers(name, WORD_BYTES, (slot) =>
        memory.write(
          slot,
          ownership.retain(sources.array(strings.map((text) => constantString(core, text)))),
        ),
      );
    const characters = TEXT_DATA.get(name);
    if (characters !== undefined)
      return integers(name, characters.length + 1, (slot) =>
        memory.writeBytes(slot, new TextEncoder().encode(characters)),
      );
    return sources.networkData(name);
  };
}
/** dlsym for the data symbols the guest imports from the frameworks Retrove provides. */
export function dataResolver(
  core: ObjcCore,
  sources: DataSources,
): (name: string) => number | null {
  const { memory, registry, options } = core;
  const scalar = scalarData(core, sources),
    string = exportedStrings(core);
  let defaultAllocator: number | undefined;
  return (name) => {
    if (options.cxx && name.startsWith(EXCEPTION_TYPE_PREFIX)) {
      const cls = name.slice(EXCEPTION_TYPE_PREFIX.length),
        pointer = registry.names.get(cls);
      if (pointer !== undefined) return options.cxx.objcType(cls, pointer);
    }
    const value =
      scalar(name) ?? sources.blockClasses.get(name) ?? sources.geometryConstants.get(name);
    if (value !== undefined && value !== null) return value;
    if (name === "_kCFAllocatorDefault") return (defaultAllocator ??= memory.zero(WORD_BYTES));
    const constant = string(name);
    if (constant !== undefined) return constant;
    if (name === CONSTANT_STRING_CLASS) return registry.names.get("NSConstantString") ?? null;
    if (EMPTY_CLASS_DATA.includes(name)) return sources.emptyCache;
    const callbacks = corePointerTables(core, sources.array).resolve(name);
    if (callbacks !== undefined) return callbacks;
    const match = CLASS_SYMBOL.exec(name);
    if (!match) return null;
    const [, kind, className = ""] = match;
    const cls =
      registry.names.get(className) ??
      registry.hostClass(className, "NSObject", MINIMUM_INSTANCE_SIZE, false);
    return kind === "CLASS" ? cls : memory.read(cls);
  };
}
