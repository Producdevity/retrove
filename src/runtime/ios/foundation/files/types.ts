import type { GuestMemory } from "../../../memory/guest-memory";
import type { GuestHeap } from "../../libc/guest-imports";
import type { FileServices } from "../../libc/files/index";
import type { DescriptorDevice } from "../../libc/files/types";
import type { CallGuest, SystemImport } from "../../libc/system/types";
import type { FoundationHost, HostResult } from "../../objc/host";
import type { DispatchService, HostGate } from "../../objc/runtime-types";
import type { FileMetadata } from "../file-attributes";
import type { ThreadService } from "../host/types";
import type { LoopSource } from "../loop-sources";

export interface FileSystemServices extends Pick<
  FileServices,
  "readFile" | "replaceFile" | "checkWritable"
> {
  readonly funcs: Readonly<Record<string, SystemImport>>;
  readonly setMetadata: (path: string, update: FileMetadata) => Promise<number>;
  /** The data protection class recorded for a saved file, if one was. */
  readonly protection: (path: string) => Promise<string | undefined>;
  /** What a descriptor that is not a file reads from and writes to. */
  readonly device?: (descriptor: number) => DescriptorDevice | undefined;
}
export interface FileManagerHost {
  readonly cpu: GuestMemory;
  readonly heap: GuestHeap;
  readonly sys: FileSystemServices;
  readonly hostClass: FoundationHost["hostClass"];
  readonly method: FoundationHost["method"];
  readonly names: ReadonlyMap<string, number>;
  readonly alloc: (classPointer: number) => number;
  readonly destroy: (pointer: number) => void;
  readonly retain: (pointer: number) => number;
  readonly release: (pointer: number) => Promise<void>;
  readonly autorelease: (pointer: number) => number;
  readonly string: (value: string, mutable?: boolean) => number;
  readonly text: (pointer: number) => string;
  readonly utf8: (pointer: number) => number;
  readonly write: (address: number, value: number) => void;
  readonly read: (address: number) => number;
  readonly array: (values: number[], mutable?: boolean) => number;
  readonly items: (pointer: number) => number[];
  readonly send: (self: number, selector: string, args?: number[]) => Promise<HostResult>;
  readonly property: (value: unknown, mutability?: number) => number;
  readonly plist: (pointer: number) => unknown;
  readonly dataFrom: (source: number, count: number, target?: number) => number;
  readonly decodeText: (bytes: Uint8Array, encoding: number) => string | null;
  readonly makeString: (value: string, target?: number) => number;
  readonly entries: (dictionary: number) => ReadonlyArray<readonly [number, number]>;
  readonly isKind: (self: number, className: string) => boolean;
  readonly currentLoop: () => number;
  /** Whether something registered in these modes takes part in a run of the loop in `mode`. */
  readonly inMode: (loop: number, registered: ReadonlySet<string>, mode: string) => boolean;
  readonly addLoopSource: (source: LoopSource) => void;
  readonly blocks: () => DispatchService;
  readonly threads?: ThreadService | undefined;
  readonly hostGate: HostGate;
  readonly threadId: () => number;
  readonly onMainThread: () => boolean;
  readonly responds: (self: number, selector: string) => boolean;
  readonly callGuest: CallGuest;
  readonly callBlock: (block: number, args: number[]) => Promise<number>;
}
export interface FileObjects {
  /** The bytes of the file at an NSString path, or undefined when it does not exist. */
  contents(path: number): Promise<Uint8Array | undefined>;
  /** An autoreleased NSError. */
  error(code: number, domain: string): number;
  writeArchive(path: number, bytes: Uint8Array): Promise<boolean>;
}
