import type { Eventually } from "../../libc/files/eventually";
import type { PageNavigation } from "../../uikit/web-page";
import type { GuestMemory } from "../../../memory/guest-memory";
import type { GuestArguments, HostResult } from "../../objc/host";
import type {
  HostRegistrar,
  Implementation,
  MethodRegistrar,
  StructureRegistrar,
} from "../../objc/registrars";
import type { Diagnostic, IpaArchive } from "../../package/ipa";
import { Late } from "../../late";
import type { installDates } from "../dates";
import type { RaiseException } from "../exceptions";
import type { FastEnumeration } from "../fast-enumeration";
import type { installDecimalNumbers } from "../decimal/bindings";
import type { NumericValue } from "../numbers";

export { Late };
export interface ObjectLifetime {
  /** Runs when an object's memory is freed, after its dealloc. */
  onDestroy(listener: (pointer: number) => void): void;
  readonly owned: ReadonlyMap<number, { readonly count: number }>;
}
export interface GuestHeap {
  alloc(bytes: number): number;
  free(address: number): void;
  zero(bytes: number): number;
  string(value: string): number;
}
export interface DispatchService {
  copy(block: number): Promise<number>;
  release(block: number): Promise<void>;
}
export interface ThreadService {
  readonly funcs: { _pthread_self(): number };
  readonly onExit?: ((listener: (thread: number) => Promise<void> | void) => void) | undefined;
  spawnDetached(entry: number, args: number[], exited: () => Promise<void>): number;
}
export interface WebViewLoader {
  load(
    view: number,
    html: string,
    base: string,
    finished: () => void,
    navigate: (target: PageNavigation) => void,
  ): void;
  evaluate(view: number, code: string): Promise<string> | undefined;
}
export type HostGate = (
  info: { name: string; library: string },
  handler: (args: GuestArguments) => Promise<number>,
) => number;

export interface FoundationParams {
  cpu: GuestMemory;
  heap: GuestHeap;
  hostClass: (name: string, parent: string, size?: number) => number;
  method: MethodRegistrar;
  names: Map<string, number>;
  alloc: (classPointer: number) => number;
  destroy: (pointer: number) => void;
  autorelease: (pointer: number) => number;
  retain: (pointer: number) => number;
  release: (pointer: number) => Promise<void>;
  lifetime: ObjectLifetime;
  read: (address: number) => number;
  write: (address: number, value: number) => void;
  string: (value: string) => number;
  text: (pointer: number) => string;
  utf8: (pointer: number) => number;
  send: (
    self: number,
    selector: string,
    args?: number[],
    optional?: boolean,
  ) => Promise<HostResult>;
  /** The class of this name after loading what has it, or 0. */
  loadClass: (name: string) => Eventually<number>;
  lookup: (classPointer: number, selector: string) => Implementation;
  selector: (name: string) => number;
  array: (values: number[], mutable?: boolean) => number;
  items: (pointer: number) => number[];
  threads?: ThreadService | undefined;
  ipa: Pick<IpaArchive, "info" | "bundlePath" | "executablePath" | "has" | "read">;
  isKind: (pointer: number, className: string) => boolean;
  /** The class of an object, or which class a class object is. */
  identify: (pointer: number) => { readonly name: string; readonly isClass: boolean };
  getDispatch: () => DispatchService | undefined;
  callBlock: (entry: number, args: number[]) => Promise<HostResult>;
  dataFrom: (source: number, length: number, self?: number) => number;
  getRunLoop: (thread?: number) => number;
  makeString: (value: string, self?: number) => number;
  hostGate?: HostGate | undefined;
  returnType: (self: number, selector: string) => string;
  /** The encoding of a method's first argument, or undefined for Retrove's own methods. */
  argumentType: (self: number, selector: string) => string | undefined;
  getCFEntries?: ((pointer: number) => [number, number][] | undefined) | undefined;
  webViews: WebViewLoader;
  diagnostic?: Diagnostic | undefined;
}

export interface ResponseRecord {
  url: number;
  length: number | bigint | void;
  status?: number;
  mimeType?: string | undefined;
  encoding?: string | undefined;
  /** A retained NSDictionary of HTTP header fields. */
  headers?: number;
}
export interface FoundationState {
  dicts: Map<number, Map<string | number, [number, number]>>;
  numbers: Map<number, NumericValue>;
  urls: Map<number, URL>;
  requests: Map<number, number>;
  responses: Map<number, ResponseRecord>;
  requestProperties: Map<number, Record<string, number>>;
  mainRequests: (() => Promise<void>)[];
  enumeration: FastEnumeration;
}
export interface LateServices {
  dates: Late<ReturnType<typeof installDates>>;
  decimals: Late<ReturnType<typeof installDecimalNumbers>>;
}
export interface FoundationBase extends Omit<FoundationParams, "method"> {
  readonly method: HostRegistrar;
  readonly structureMethod: StructureRegistrar;
  readonly diagnostic: Diagnostic;
  readonly state: FoundationState;
  readonly late: LateServices;
}
export interface Helpers {
  readonly bits: DataView;
  readonly classPointer: (name: string) => number;
  readonly singleton: (name: string) => () => number;
  readonly associated: (self: number, key: number, value: number) => Promise<void> | undefined;
  readonly get: (self: number, key: number) => number;
  readonly dictionary: (cls: number, pairs: Iterable<readonly [number, number]>) => number;
  readonly number: (value: NumericValue) => number;
  readonly numberText: (pointer: number) => string;
  readonly date: (seconds: number) => number;
  readonly property: (value: unknown, mutability?: number) => number;
  readonly unbox: (pointer: number) => unknown;
  readonly plist: (pointer: number) => unknown;
  /** The text of a value or collection, with no more than the class and address of other objects. */
  readonly description: (pointer: number) => string;
  /** What "%@" prints: the same, but every other object gives its own -description. */
  readonly described: (pointer: number) => Eventually<string>;
  /** NSObject's own -description: the class and address, unless `pointer` is a value or collection. */
  readonly objectDescription: (pointer: number) => Eventually<string>;
  readonly formatted: (template: number, word: (index: number) => number) => Eventually<string>;
  readonly languages: () => string[];
  readonly primaryLanguage: () => string;
  readonly url: (value: URL, cls?: number) => number;
  readonly fileURL: (path: string) => URL;
  readonly offlineError: (code?: number, url?: number) => number;
  /** An NSUUID of a random or given value; `self` is initialized when given. */
  readonly newUUID: (value?: string, self?: number) => number;
  readonly uuidString: (pointer: number) => string;
  readonly forgetUUID: (pointer: number) => void;
  readonly entries: (pointer: number) => [number, number][];
  /** Raises a guest-catchable exception; return its result from the host method. */
  readonly raise: RaiseException;
}
export interface FoundationContext extends FoundationBase {
  readonly h: Helpers;
}
