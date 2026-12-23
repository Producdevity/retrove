import type { FoundationHost } from "../../objc/host";
import type { CodingContext } from "./coding-context";
import type { ArchiveEncoder } from "./encoder";
import type { ArchiveFields } from "./graph";
import { archiveKey } from "./graph";

export const ARCHIVER = "NSKeyedArchiver";
export interface ArchiverHost extends FoundationHost {
  classes(pointer: number): string[];
  scalar(pointer: number): string | number | boolean | bigint | undefined;
  builtin(
    pointer: number,
    name: string,
    fields: ArchiveFields,
    encoder: ArchiveEncoder,
  ): Promise<boolean>;
  send(pointer: number, selector: string, args: number[]): Promise<number>;
  data(bytes: Uint8Array): number;
  replaceData(pointer: number, bytes: Uint8Array): void;
  /** The property list a Foundation object stands for. */
  propertyList(pointer: number): unknown;
  writeFile(path: number, bytes: Uint8Array): Promise<boolean>;
  responds(pointer: number, selector: string): boolean;
  /** The name of the class object at `classPointer`. */
  className(classPointer: number): string;
  hasClass(name: string): boolean;
  classNamed(name: string): number;
  read(address: number): number;
  bytes(address: number, length: number): Uint8Array;
  cString(address: number): string;
}
export interface EncoderState {
  graph: ArchiveEncoder;
  contexts: CodingContext[];
  data: number;
  finished: boolean;
  /** Not retained, as for every Cocoa delegate. */
  delegate: number;
  /** Archived class names by the name of the class they replace. */
  names: Map<string, string>;
  format: number;
  secure: boolean;
}
export type EncoderStates = (pointer: number) => EncoderState;

function context(state: EncoderState): CodingContext {
  const current = state.contexts.at(-1);
  if (!current) throw Error("Missing archive encoding context");
  return current;
}
/** Stores a value under a name in the dictionary of the object being encoded. */
export function store(state: EncoderState, name: string, value: unknown): void {
  const { fields } = context(state);
  if (Object.hasOwn(fields, name)) throw Error("Duplicate keyed archive key " + name);
  Object.defineProperty(fields, name, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
}
export function storeKeyed(
  host: Pick<FoundationHost, "text">,
  state: EncoderState,
  key: number,
  value: unknown,
): void {
  store(state, archiveKey(host.text(key)), value);
}
/** Stores a value under the next key NSCoder's unkeyed methods use. */
export function storeNext(state: EncoderState, value: unknown): string {
  const name = context(state).nextKey();
  store(state, name, value);
  return name;
}
export function currentFields(state: EncoderState): ArchiveFields {
  return context(state).fields;
}
