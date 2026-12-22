import type { ObjcCore } from "./core";
import type { HostResult } from "./host";

export interface ObjectIdentity {
  readonly equalObjects: (first: number, second: number) => Promise<number>;
  readonly hashObject: (pointer: number) => number | Promise<HostResult>;
}
/** Equality and hashes of Quartz objects, and of everything else through its class. */
export function objectIdentity({ ownership, messenger }: ObjcCore): ObjectIdentity {
  const quartz = () => ownership.coreGraphics;
  return {
    equalObjects: async (first, second) =>
      first === second
        ? 1
        : Number(
            quartz()?.equal?.(first, second) ?? (await messenger.send(first, "isEqual:", [second])),
          ),
    hashObject: (pointer) => quartz()?.hash?.(pointer) ?? messenger.send(pointer, "hash"),
  };
}
