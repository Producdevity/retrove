import { ExceptionName, GuestRaise } from "./exceptions";
import { Argument, type FoundationHost } from "../objc/host";

const KEY_SET_CLASS = "NSSharedKeySet";

interface KeySetHost extends Pick<
  FoundationHost,
  "method" | "hostClass" | "alloc" | "destroy" | "autorelease" | "retain" | "release"
> {
  isKind(pointer: number, className: string): boolean;
  /** An empty autoreleased dictionary of the class. */
  emptyDictionary(type: number): number;
  classPointer(name: string): number;
}

/** Shared key sets are an NSDictionary memory optimisation; this one only keeps the keys it was given. */
export function installSharedKeySets(host: KeySetHost): void {
  host.hostClass(KEY_SET_CLASS, "NSObject");
  const keys = new Map<number, number>();
  host.method("NSDictionary", true, "sharedKeySetForKeys:", (_, args) => {
    const array = args(Argument.First);
    if (!array || !host.isKind(array, "NSArray"))
      throw new GuestRaise(ExceptionName.InvalidArgument, "sharedKeySetForKeys: needs an array");
    const set = host.alloc(host.classPointer(KEY_SET_CLASS));
    keys.set(set, host.retain(array));
    return host.autorelease(set);
  });
  host.method(KEY_SET_CLASS, false, "dealloc", async (self) => {
    const held = keys.get(self);
    keys.delete(self);
    if (held) await host.release(held);
    host.destroy(self);
  });
  host.method("NSMutableDictionary", true, "dictionaryWithSharedKeySet:", (type, args) => {
    if (!keys.has(args(Argument.First)))
      throw new GuestRaise(ExceptionName.InvalidArgument, "Expected a shared key set");
    return host.emptyDictionary(type);
  });
}
