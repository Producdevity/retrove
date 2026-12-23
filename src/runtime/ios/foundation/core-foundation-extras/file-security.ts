import { allocatorDenied } from "../core-foundation/allocator";
import { Argument, type CoreFoundationFunction } from "../core-foundation/types";
import type { ExtrasHost, Functions } from "./extras-host";

const CLASS = "CFFileSecurity";
const { First, Second } = Argument;
const MODE_MASK = 0xffff;
const MODE_BYTES = 2;
const BYTE_BITS = 8;
/** CFFileSecurityClearOptions. */
const Clear = { Owner: 1, Group: 2, Mode: 4, OwnerUUID: 8, GroupUUID: 16 } as const;
type Property = keyof typeof Clear;
type UuidProperty = "OwnerUUID" | "GroupUUID";
type Properties = Map<Property, number>;

const modeBytes = (mode: number): Uint8Array =>
  Uint8Array.from({ length: MODE_BYTES }, (_, index) => mode >>> (index * BYTE_BITS));

/** CFFileSecurity: the owner, group and mode a file is to get. There are no access control lists. */
export function fileSecurityFunctions({ cf }: ExtrasHost): Functions {
  const all = new Map<number, Properties>();
  const kind = cf.hostClass(CLASS, "NSObject");
  const forget = async (properties: Properties, name: Property): Promise<void> => {
    const value = properties.get(name);
    properties.delete(name);
    if (value && (name === "OwnerUUID" || name === "GroupUUID")) await cf.release(value);
  };
  cf.method(CLASS, false, "dealloc", async (self) => {
    const properties = all.get(self);
    all.delete(self);
    for (const name of [...(properties?.keys() ?? [])])
      if (properties) await forget(properties, name);
    cf.destroy(self);
  });
  const create = (from?: Properties): number => {
    const self = cf.alloc(kind);
    for (const name of ["OwnerUUID", "GroupUUID"] as const) {
      const uuid = from?.get(name);
      if (uuid) cf.retain(uuid);
    }
    all.set(self, new Map(from));
    return self;
  };
  const get =
    (name: Property, write: (to: number, value: number) => void): CoreFoundationFunction =>
    (a) => {
      const value = all.get(a(First))?.get(name);
      if (value === undefined) return 0;
      write(a(Second), value);
      return 1;
    };
  const set =
    (name: Property, mask = -1): CoreFoundationFunction =>
    (a) => {
      all.get(a(First))?.set(name, (a(Second) & mask) >>> 0);
      return Number(all.has(a(First)));
    };
  const setUuid =
    (name: UuidProperty): CoreFoundationFunction =>
    async (a) => {
      const properties = all.get(a(First)),
        uuid = a(Second);
      if (!properties || !uuid) return 0;
      cf.retain(uuid);
      await forget(properties, name);
      properties.set(name, uuid);
      return 1;
    };
  const writeMode = (to: number, mode: number): void => cf.cpu.write(to, modeBytes(mode));
  const copyUuid = (to: number, uuid: number): void => cf.write(to, cf.retain(uuid));
  return {
    _CFFileSecurityCreate: (a) => (allocatorDenied(cf, a(First)) ? 0 : create()),
    _CFFileSecurityCreateCopy: (a) => {
      const from = all.get(a(Second));
      return allocatorDenied(cf, a(First)) || !from ? 0 : create(from);
    },
    _CFFileSecurityGetOwner: get("Owner", cf.write),
    _CFFileSecuritySetOwner: set("Owner"),
    _CFFileSecurityGetGroup: get("Group", cf.write),
    _CFFileSecuritySetGroup: set("Group"),
    _CFFileSecurityGetMode: get("Mode", writeMode),
    _CFFileSecuritySetMode: set("Mode", MODE_MASK),
    _CFFileSecurityCopyOwnerUUID: get("OwnerUUID", copyUuid),
    _CFFileSecuritySetOwnerUUID: setUuid("OwnerUUID"),
    _CFFileSecurityCopyGroupUUID: get("GroupUUID", copyUuid),
    _CFFileSecuritySetGroupUUID: setUuid("GroupUUID"),
    _CFFileSecurityCopyAccessControlList: () => 0,
    _CFFileSecuritySetAccessControlList: () => 0,
    _CFFileSecurityClearProperties: async (a) => {
      const properties = all.get(a(First));
      if (!properties) return 0;
      for (const name of [...properties.keys()])
        if (a(Second) & Clear[name]) await forget(properties, name);
      return 1;
    },
  };
}
