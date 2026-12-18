import type { ClassRegistry } from "./class-registry";
import { ClassField } from "./class-registry";
import type { GuestAccess } from "./guest-access";
import type { ObjectOwnership } from "./object-ownership";
import type { ObjcGuest } from "./runtime-types";

const CXX_CONSTRUCT = ".cxx_construct";
const CXX_DESTRUCT = ".cxx_destruct";
/** An objc_setAssociatedObject value; a nonzero policy means the owner holds a reference. */
export interface Association {
  readonly value: number;
  readonly policy: number;
}
interface LifecycleHost {
  readonly guest: ObjcGuest;
  readonly memory: GuestAccess;
  readonly registry: ClassRegistry;
  readonly ownership: ObjectOwnership;
}
export interface ObjectLifecycle {
  readonly associations: Map<number, Map<number, Association>>;
  readonly allocateObject: (cls: number, extraBytes?: number) => Promise<number>;
  readonly dispose: (self: number) => void | Promise<void>;
  readonly removeAssociations: (owner: number) => Promise<void>;
  /** Runs the C++ constructors of an object whose memory already holds its isa. */
  readonly construct: (self: number) => Promise<boolean>;
  /** Runs the C++ destructors and drops associations and weak references; frees nothing. */
  readonly destruct: (self: number) => Promise<void>;
}
/** Allocation with C++ constructors, and disposal with associations and C++ destructors. */
export function objectLifecycle({
  guest,
  memory,
  registry,
  ownership,
}: LifecycleHost): ObjectLifecycle {
  const { read } = memory;
  const { selector } = registry;
  const associations = new Map<number, Map<number, Association>>();
  const lineage = (cls: number): number[] => {
    const classes: number[] = [];
    for (let current = cls; current; current = read(current + ClassField.Superclass))
      classes.push(current);
    return classes;
  };
  const cxx = (self: number, name: string, superclassFirst: boolean): number[] => {
    const classes = lineage(read(self));
    if (superclassFirst) classes.reverse();
    return classes.flatMap((current) => {
      const implementation = registry.record(current).methods.get(name);
      return typeof implementation === "number" ? [implementation] : [];
    });
  };
  async function construct(self: number): Promise<boolean> {
    for (const implementation of cxx(self, CXX_CONSTRUCT, true))
      if (!(await guest.callGuest(implementation, [self, selector(CXX_CONSTRUCT)]))) return false;
    return true;
  }
  async function allocateObject(cls: number, extraBytes = 0): Promise<number> {
    const pointer = ownership.alloc(cls, extraBytes);
    if (await construct(pointer)) return pointer;
    ownership.destroy(pointer);
    return 0;
  }
  async function removeAssociations(owner: number): Promise<void> {
    const linked = associations.get(owner);
    associations.delete(owner);
    for (const object of linked?.values() ?? [])
      if (object.policy) await ownership.releaseFromHost(object.value);
  }
  async function destruct(self: number): Promise<void> {
    ownership.weak.clear(self);
    await removeAssociations(self);
    for (const implementation of cxx(self, CXX_DESTRUCT, false))
      await guest.callGuest(implementation, [self, selector(CXX_DESTRUCT)]);
  }
  function dispose(self: number): void | Promise<void> {
    if (!associations.get(self)?.size && !cxx(self, CXX_DESTRUCT, false).length) {
      associations.delete(self);
      return ownership.destroy(self);
    }
    return destruct(self).then(() => ownership.destroy(self));
  }
  return { associations, allocateObject, dispose, removeAssociations, construct, destruct };
}
