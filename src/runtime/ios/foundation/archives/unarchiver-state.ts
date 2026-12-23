import type { FoundationHost } from "../../objc/host";
import type { CodingContext } from "./coding-context";
import { archiveKey, type ArchiveFields, type ArchiveGraph } from "./graph";

export const UNARCHIVER = "NSKeyedUnarchiver";
export interface UnarchiverHost extends FoundationHost {
  parse(bytes: Uint8Array): unknown;
  data(pointer: number): Uint8Array;
  contents(path: number): Promise<Uint8Array | undefined>;
  scalar(value: unknown): number;
  classNamed(name: string): number;
  /** The name of the class object at `classPointer`. */
  className(classPointer: number): string;
  hasClass(name: string): boolean;
  /** Loads the framework of a class the runtime does not have yet. */
  loadClass(name: string): Promise<void>;
  send(pointer: number, selector: string, args: number[]): Promise<number>;
  responds(pointer: number, selector: string): boolean;
  error(code: number, domain: string): number;
  cString(address: number): string;
  /** A C string the caller frees again. */
  cStringOf(text: string): number;
  freeCString(pointer: number): void;
  writeBytes(address: number, bytes: Uint8Array): void;
  initializeBuiltin(
    pointer: number,
    name: string,
    fields: ArchiveFields,
    graph: ArchiveGraph,
  ): Promise<number | undefined>;
}
export interface Decoder {
  graph: ArchiveGraph;
  contexts: CodingContext[];
  finished: boolean;
  secure: boolean;
  /** Not retained, as for every Cocoa delegate. */
  delegate: number;
  /** Classes to instantiate in place of archived class names. */
  classes: Map<string, number>;
  /** Retained NSData for inline bytes, so returned pointers stay valid until the decoder dies. */
  buffers: Map<Uint8Array, number>;
}
export type DecoderStates = (pointer: number) => Decoder;

function current(decoder: Decoder): CodingContext {
  const context = decoder.contexts.at(-1);
  if (!context) throw Error("Missing archive decoding context");
  return context;
}
/** The value archived under a key in the dictionary of the object being decoded. */
export function keyedField(
  host: Pick<FoundationHost, "text">,
  decoder: Decoder,
  key: number,
): unknown {
  const { fields } = current(decoder);
  const name = archiveKey(host.text(key));
  return Object.hasOwn(fields, name) ? fields[name] : undefined;
}
/** The value under the next key NSCoder's unkeyed methods use. */
export function nextField(decoder: Decoder): unknown {
  const context = current(decoder);
  const name = context.nextKey();
  return Object.hasOwn(context.fields, name) ? context.fields[name] : undefined;
}
