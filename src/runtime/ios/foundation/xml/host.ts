import type { FoundationHost, HostResult } from "../../objc/host";
import type { XMLEvent, XMLSettings } from "./types";
export interface XMLHost extends FoundationHost {
  responds(pointer: number, selector: string): boolean;
  dataLength(pointer: number): number;
  readData(pointer: number, length: number): Uint8Array;
  data(bytes: Uint8Array): number;
  /** The bytes a file URL names, or undefined for any other URL. */
  contents(url: number): Promise<Uint8Array | undefined>;
  /** Everything an NSInputStream still holds, or undefined when it fails. */
  streamContents(stream: number): Promise<Uint8Array | undefined>;
  dictionary(attributes: Readonly<Record<string, string>>): number;
  error(code: number, domain: string): number;
  send(pointer: number, selector: string, args: number[], optional?: boolean): Promise<HostResult>;
  diagnostic(message: string, code: number): void;
}
export type XMLBackend = (bytes: Uint8Array, settings: XMLSettings) => Iterable<XMLEvent>;
