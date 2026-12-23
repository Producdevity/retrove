import { readString, write32, type GuestMemory } from "../../memory/guest-memory";
import { Errno, type ErrnoAddress } from "./bsd-errno";
import { CHARACTER_CLASSES } from "./ctype-imports";
import type { GuestImport } from "./guest-imports";
import { asciiLower, asciiUpper, runeFlags } from "./rune-locale";

const Mapping = { ToLower: 1, ToUpper: 2 } as const;
const MAPPINGS: ReadonlyMap<string, number> = new Map([
  ["tolower", Mapping.ToLower],
  ["toupper", Mapping.ToUpper],
]);

/** wctype and wctrans: character classes and mappings a program names at run time. */
export function wideClassImports(
  cpu: GuestMemory,
  errno: ErrnoAddress,
): Record<string, GuestImport> {
  const masks = new Map(CHARACTER_CLASSES);
  return {
    _wctype: (a) => (masks.get(readString(cpu, a(0))) ?? 0) >>> 0,
    _iswctype: (a) => Number((runeFlags(a(0) | 0) & a(1)) !== 0),
    _wctrans: (a) => {
      const mapping = MAPPINGS.get(readString(cpu, a(0)));
      if (mapping === undefined) write32(cpu, errno(), Errno.Invalid);
      return mapping ?? 0;
    },
    _towctrans: (a) => {
      const character = a(0) | 0;
      if (a(1) === Mapping.ToLower) return asciiLower(character);
      if (a(1) === Mapping.ToUpper) return asciiUpper(character);
      write32(cpu, errno(), Errno.Invalid);
      return character;
    },
  };
}
