import type { ObjcCore } from "./core";
import type { GuestArguments } from "./host";
import type { GuestFunctions } from "./runtime-functions";

const ISA_BYTES = 4;
const Arg = { Object: 0, Extra: 1, Class: 0, Bytes: 1 } as const;
/** object_setClass, object_copy and the construct and destruct entry points of the runtime. */
export function objectRuntimeFunctions({
  memory,
  registry,
  ownership,
  root,
}: ObjcCore): GuestFunctions {
  const copyObject = (a: GuestArguments): number => {
    const original = a(Arg.Object);
    if (!original) return 0;
    const cls = memory.read(original),
      size = registry.record(cls).size;
    const copy = ownership.alloc(cls, a(Arg.Extra));
    const payload = memory.bytes(original + ISA_BYTES, size + a(Arg.Extra) - ISA_BYTES);
    memory.writeBytes(copy + ISA_BYTES, payload);
    return copy;
  };
  return {
    _object_setClass: (a) => {
      const object = a(Arg.Object);
      if (!object) return 0;
      const previous = memory.read(object);
      memory.write(object, a(Arg.Extra));
      return previous;
    },
    _object_copy: copyObject,
    _NSCopyObject: copyObject,
    _objc_removeAssociatedObjects: (a) =>
      a(Arg.Object) ? root.removeAssociations(a(Arg.Object)) : 0,
    _objc_constructInstance: async (a) => {
      const cls = a(Arg.Class),
        bytes = a(Arg.Bytes);
      if (!cls || !bytes) return 0;
      memory.writeBytes(bytes, new Uint8Array(registry.record(cls).size));
      memory.write(bytes, cls);
      return (await root.construct(bytes)) ? bytes : 0;
    },
    _objc_destructInstance: async (a) => {
      if (a(Arg.Object)) await root.destruct(a(Arg.Object));
    },
  };
}
