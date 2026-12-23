import { allocatorDenied } from "../core-foundation/allocator";
import { Argument } from "../core-foundation/types";
import type { ExtrasHost, Functions } from "./extras-host";

const CLASS = "CFPlugInInstance";
const { First, Second, Third, Fourth, Fifth } = Argument;

interface Instance {
  readonly data: number;
  readonly deallocate: number;
  readonly factory: number;
  readonly getInterface: number;
}

/** CFPlugInInstance, the older kind of instance with data and a function that finds interfaces. */
export function plugInInstanceFunctions({ cf }: ExtrasHost): Functions {
  const instances = new Map<number, Instance>();
  const kind = cf.hostClass(CLASS, "NSObject");
  cf.method(CLASS, false, "dealloc", async (self) => {
    const instance = instances.get(self);
    instances.delete(self);
    if (instance) {
      if (instance.deallocate) await cf.callGuest(instance.deallocate, [instance.data]);
      cf.heap.free(instance.data);
      if (instance.factory) await cf.release(instance.factory);
    }
    cf.destroy(self);
  });
  return {
    _CFPlugInInstanceCreateWithInstanceDataSize: (a) => {
      if (allocatorDenied(cf, a(First))) return 0;
      const self = cf.alloc(kind);
      instances.set(self, {
        data: cf.zero(Math.max(1, a(Second))),
        deallocate: a(Third),
        factory: a(Fourth) ? cf.retain(a(Fourth)) : 0,
        getInterface: a(Fifth),
      });
      return self;
    },
    _CFPlugInInstanceGetFactoryName: (a) => {
      const factory = instances.get(a(First))?.factory;
      return factory ? cf.retain(factory) : 0;
    },
    _CFPlugInInstanceGetInstanceData: (a) => instances.get(a(First))?.data ?? 0,
    _CFPlugInInstanceGetInterfaceFunctionTable: async (a) => {
      const [self, name, table] = [a(First), a(Second), a(Third)];
      const find = instances.get(self)?.getInterface;
      return find ? cf.callGuest(find, [self, name, table]) : 0;
    },
  };
}
