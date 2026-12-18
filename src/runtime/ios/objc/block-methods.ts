import type { ObjcCore } from "./core";

/** -[NSBlock copy] and copyWithZone: are _Block_copy: global blocks return themselves. */
export function installBlockMethods(core: ObjcCore): void {
  const { registry, late } = core;
  for (const name of ["copy", "copyWithZone:"])
    registry.method("NSBlock", false, name, (self) => late.dispatch().copy(self));
}
