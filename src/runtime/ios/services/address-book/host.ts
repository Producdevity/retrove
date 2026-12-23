import type { FoundationHost } from "../../objc/host";
import type { ServiceHost } from "../host";

export type AddressBookFunctions = Record<string, (a: (index: number) => number) => unknown>;
/** What the address book needs from the runtime. */
export interface AddressBookHost
  extends
    Pick<
      FoundationHost,
      | "hostClass"
      | "method"
      | "alloc"
      | "destroy"
      | "retain"
      | "release"
      | "text"
      | "string"
      | "write"
    >,
    Pick<ServiceHost, "later" | "callBlock" | "copyBlock" | "releaseBlock"> {
  send(pointer: number, selector: string, args: number[]): Promise<number>;
  /** A new NSArray owning references to `values`; the caller owns the array. */
  array(values: readonly number[]): number;
  /** An autoreleased NSError. */
  error(code: number, domain: string): number;
  /** The objects in an NSArray. */
  items(array: number): readonly number[];
  /** A new NSData the caller owns. */
  data(bytes: Uint8Array): number;
  dataBytes(data: number): Uint8Array;
  /** An autoreleased NSDictionary of texts. */
  dictionary(entries: Readonly<Record<string, string>>): number;
  /** The texts in an NSDictionary by their keys. */
  texts(dictionary: number): Promise<ReadonlyMap<string, string>>;
  /** An autoreleased NSDate for the seconds since 1970, and those of one. */
  date(seconds: number): number;
  seconds(date: number): Promise<number>;
  isKind(pointer: number, className: string): boolean;
}
