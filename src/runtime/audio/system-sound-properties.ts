import type { GuestMemory } from "../memory/guest-memory";
import { read32, write32 } from "../memory/guest-memory";
import type { GuestArguments } from "../ios/objc/host";
import { tag } from "./files/audio-file-format";

const Property = {
  IsUISound: tag("isui"),
  CompletePlaybackIfAppDies: tag("ifdi"),
} as const;
const Status = {
  Unsupported: tag("pty?"),
  BadPropertySize: tag("!siz"),
  BadSpecifierSize: tag("!spc"),
  BadSound: -1500,
} as const;
const WORD_BYTES = 4;
/** The first built-in system sound; built-in ids take properties like the app's own. */
const FIRST_BUILT_IN = 1000;
const Info = { Id: 0, SpecifierSize: 1, Specifier: 2, Size: 3, Writable: 4 } as const;
const Data = { Size: 3, Value: 4 } as const;

type PropertyImport = (args: GuestArguments) => number;

export interface SoundFlags {
  isUISound: boolean;
  completeIfAppDies: boolean;
}
const defaults = (): SoundFlags => ({ isUISound: true, completeIfAppDies: false });
const key = (property: number): keyof SoundFlags | undefined =>
  property === Property.IsUISound
    ? "isUISound"
    : property === Property.CompletePlaybackIfAppDies
      ? "completeIfAppDies"
      : undefined;

/** AudioServicesGet/SetProperty: per-sound flags that have no audible effect in a browser. */
export function soundPropertyImports(
  cpu: GuestMemory,
  exists: (id: number) => boolean,
): { funcs: Record<string, PropertyImport>; forget(id: number): void } {
  const flags = new Map<number, SoundFlags>();
  /** The sound the specifier names, or the status that explains why none. */
  const target = (args: GuestArguments, specifierSize: number, specifier: number) => {
    const name = key(args(Info.Id));
    if (!name) return Status.Unsupported;
    if (specifierSize !== WORD_BYTES || !specifier) return Status.BadSpecifierSize;
    const id = read32(cpu, specifier);
    if (!exists(id) && id < FIRST_BUILT_IN) return Status.BadSound;
    return { name, id };
  };
  const funcs: Record<string, PropertyImport> = {
    _AudioServicesGetPropertyInfo: (args) => {
      const found = target(args, args(Info.SpecifierSize), args(Info.Specifier));
      if (typeof found === "number") return found;
      if (args(Info.Size)) write32(cpu, args(Info.Size), WORD_BYTES);
      if (args(Info.Writable)) cpu.write(args(Info.Writable), new Uint8Array([1]));
      return 0;
    },
    _AudioServicesGetProperty: (args) => {
      const found = target(args, args(Info.SpecifierSize), args(Info.Specifier));
      if (typeof found === "number") return found;
      if (!args(Data.Size) || read32(cpu, args(Data.Size)) < WORD_BYTES || !args(Data.Value))
        return Status.BadPropertySize;
      const value = (flags.get(found.id) ?? defaults())[found.name];
      write32(cpu, args(Data.Value), Number(value));
      write32(cpu, args(Data.Size), WORD_BYTES);
      return 0;
    },
    _AudioServicesSetProperty: (args) => {
      const found = target(args, args(Info.SpecifierSize), args(Info.Specifier));
      if (typeof found === "number") return found;
      if (args(Data.Size) !== WORD_BYTES || !args(Data.Value)) return Status.BadPropertySize;
      const next = flags.get(found.id) ?? defaults();
      next[found.name] = read32(cpu, args(Data.Value)) !== 0;
      flags.set(found.id, next);
      return 0;
    },
  };
  return { funcs, forget: (id) => void flags.delete(id) };
}
