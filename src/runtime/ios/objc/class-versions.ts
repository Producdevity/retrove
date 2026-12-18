import type { ClassRegistry } from "./class-registry";

/** objc4 starts a class at version 0 and its metaclass at 7. */
const METACLASS_VERSION = 7;
export interface ClassVersions {
  readonly get: (cls: number) => number;
  readonly set: (cls: number, version: number) => void;
}
export function classVersions(registry: ClassRegistry): ClassVersions {
  const versions = new Map<number, number>();
  return {
    get: (cls) => versions.get(cls) ?? (registry.classes.get(cls)?.isMeta ? METACLASS_VERSION : 0),
    set: (cls, version) => {
      if (registry.classes.has(cls)) versions.set(cls, version | 0);
    },
  };
}
