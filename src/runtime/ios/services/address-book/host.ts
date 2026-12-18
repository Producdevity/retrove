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
  isKind(pointer: number, className: string): boolean;
}
