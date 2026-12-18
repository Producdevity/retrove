import type { GuestAccess } from "./guest-access";

/** Weak variables registered per referent, zeroed as the referent starts deallocating. */
export interface WeakReferences {
  /** Points the weak slot at `object`; a nil or deallocating object leaves it nil. */
  readonly store: (location: number, object: number) => number;
  /** The object a weak slot holds, or nil once it was cleared. */
  readonly load: (location: number) => number;
  readonly unregister: (location: number) => void;
  /** Zeroes every weak slot that still points at `object`. */
  readonly clear: (object: number) => void;
}
export function weakReferences(
  { read, write }: Pick<GuestAccess, "read" | "write">,
  isDeallocating: (object: number) => boolean,
): WeakReferences {
  const referents = new Map<number, number>();
  const slots = new Map<number, Set<number>>();
  const unregister = (location: number): void => {
    const object = referents.get(location);
    if (object === undefined) return;
    referents.delete(location);
    const registered = slots.get(object);
    registered?.delete(location);
    if (!registered?.size) slots.delete(object);
  };
  return {
    unregister,
    store: (location, object) => {
      unregister(location);
      const target = object && !isDeallocating(object) ? object : 0;
      if (target) {
        referents.set(location, target);
        const registered = slots.get(target) ?? new Set<number>();
        registered.add(location);
        slots.set(target, registered);
      }
      write(location, target);
      return target;
    },
    load: (location) => {
      const object = read(location);
      return object && !isDeallocating(object) ? object : 0;
    },
    clear: (object) => {
      const registered = slots.get(object);
      if (!registered) return;
      slots.delete(object);
      for (const location of registered) {
        referents.delete(location);
        if (read(location) === object) write(location, 0);
      }
    },
  };
}
