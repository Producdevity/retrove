import { ClassField, type ClassRegistry } from "./class-registry";
import type { ClassVersions } from "./class-versions";
import type { GuestAccess } from "./guest-access";
import type { GuestArguments } from "./host";
import { imageNames } from "./image-names";
import type { MethodValue } from "./implementations";
import type { GuestFunctions } from "./runtime-functions";
import { guestArray } from "./runtime-methods";

const DATA_FLAGS = 3;
const WEAK_IVAR_LAYOUT = 32;
const Arg = { Target: 0, Selector: 1, Count: 1 } as const;
interface ClassInformationHost {
  readonly memory: GuestAccess;
  readonly registry: ClassRegistry;
  readonly versions: ClassVersions;
  readonly created: ReadonlySet<number>;
  readonly appImage: string;
  readonly permanentString: (value: string) => number;
  readonly address: (value: MethodValue, name: string) => number;
}
/** Class versions, image names, method lookups and layouts the runtime reports on request. */
export function classInformationImports(host: ClassInformationHost): GuestFunctions {
  const { memory, registry, versions } = host;
  const images = imageNames(registry, host.created, host.appImage);
  const implementation = (a: GuestArguments): number => {
    const name = a(Arg.Selector) ? memory.cString(a(Arg.Selector)) : "";
    const value = a(Arg.Target) && name ? registry.lookup(a(Arg.Target), name) : null;
    return value ? host.address(value, name) : 0;
  };
  const strings = (items: readonly string[], count: number): number =>
    guestArray(
      { write: memory.write, allocate: memory.zero },
      items.map(host.permanentString),
      count,
    );
  return {
    _class_getVersion: (a) => (a(Arg.Target) ? versions.get(a(Arg.Target)) : 0),
    _class_setVersion: (a) => {
      if (a(Arg.Target)) versions.set(a(Arg.Target), a(Arg.Selector));
    },
    _class_getClassVariable: () => 0,
    _class_lookupMethod: implementation,
    _class_respondsToMethod: (a) => Number(Boolean(implementation(a))),
    _class_getWeakIvarLayout: (a) => {
      const readOnly = a(Arg.Target)
        ? memory.read(a(Arg.Target) + ClassField.Data) & ~DATA_FLAGS
        : 0;
      return readOnly ? memory.read(readOnly + WEAK_IVAR_LAYOUT) : 0;
    },
    _sel_isMapped: (a) => Number(registry.isSelector(a(Arg.Target))),
    _class_getImageName: (a) => {
      const image = a(Arg.Target) ? images.of(a(Arg.Target)) : null;
      return image === null ? 0 : host.permanentString(image);
    },
    _objc_copyImageNames: (a) => strings(images.all(), a(Arg.Target)),
    _objc_copyClassNamesForImage: (a) =>
      strings(images.classNames(memory.cString(a(Arg.Target))), a(Arg.Count)),
  };
}
