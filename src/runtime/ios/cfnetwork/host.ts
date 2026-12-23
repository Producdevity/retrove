import type { FoundationHost } from "../objc/host";

export interface CFNetworkHost extends FoundationHost {
  read(address: number): number;
  /** Zeroed guest memory that lives as long as the guest. */
  zero(bytes: number): number;
  readBytes(address: number, length: number): Uint8Array;
  writeBytes(address: number, bytes: Uint8Array): void;
  callGuest(fn: number, args: number[]): Promise<number>;
  /** Contents of an NSData or CFData object. */
  dataBytes(data: number): Uint8Array;
  /** Each owned* helper returns a +1 reference, as CF Create and Copy functions do. */
  ownedData(bytes: Uint8Array): number;
  /** The values are what a property list can hold. */
  ownedDictionary(entries: Readonly<Record<string, unknown>>): number;
  ownedArray(items: readonly number[]): number;
  /** An NSDictionary of string keys to objects; the dictionary retains the objects. */
  ownedObjectDictionary(entries: readonly (readonly [string, number])[]): Promise<number>;
  /** Key and value pointers of an NSDictionary, in the dictionary's own order. */
  dictionaryEntries(dictionary: number): Promise<readonly (readonly [number, number])[]>;
  isKind(object: number, className: string): boolean;
  ownedURL(address: string): Promise<number>;
  urlString(url: number): Promise<string>;
  /** A retained stream to a server that cannot be reached, which keeps the given objects. */
  networkStream(direction: "read" | "write", kept?: readonly number[]): Promise<number>;
  error(domain: string, code: number): number;
}
