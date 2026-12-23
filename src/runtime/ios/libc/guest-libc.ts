import artifact from "./guest-libc.json";
const PAGE_BYTES = 4096;
const READ_EXECUTE = 5;
interface GuestMemory {
  write(address: number, bytes: Uint8Array): void;
  protect(address: number, size: number, permissions: number): void;
}
interface GuestHeap {
  alloc(size: number, alignment: number): number;
}
export function guestLibc(
  cpu: GuestMemory,
  heap: GuestHeap,
  fallbacks: {
    readonly memcpy: number;
    readonly memset: number;
    readonly divide: number;
    readonly qsort: number;
  },
): ReadonlyMap<string, number> {
  const code = Uint8Array.from(atob(artifact.code), (character) => character.charCodeAt(0));
  const words = new DataView(code.buffer),
    { symbols } = artifact;
  words.setUint32(symbols.retrove_memcpy_fallback, fallbacks.memcpy, true);
  words.setUint32(symbols.retrove_memset_fallback, fallbacks.memset, true);
  words.setUint32(symbols.retrove_divide_fallback, fallbacks.divide, true);
  words.setUint32(symbols.retrove_qsort_fallback, fallbacks.qsort, true);
  const base = heap.alloc(PAGE_BYTES, PAGE_BYTES);
  if (!base) throw new Error("Unable to allocate ARM library helpers.");
  cpu.write(base, code);
  cpu.protect(base, PAGE_BYTES, READ_EXECUTE);
  return new Map([
    ["___toupper", base + symbols.retrove_toupper],
    ["_wcslen", base + symbols.retrove_wcslen],
    ["_wcscpy", base + symbols.retrove_wcscpy],
    ["_wcscmp", base + symbols.retrove_wcscmp],
    ["_memcpy", base + symbols.retrove_memcpy],
    ["___umodsi3", base + symbols.retrove_umod],
    ["___udivsi3", base + symbols.retrove_udiv],
    ["___modsi3", base + symbols.retrove_mod],
    ["___divsi3", base + symbols.retrove_div],
    ["___divmodsi4", base + symbols.retrove_divmod],
    ["_strcmp", base + symbols.retrove_strcmp],
    ["_memset", base + symbols.retrove_memset],
    ["_bzero", base + symbols.retrove_bzero],
    ["_memcmp", base + symbols.retrove_memcmp],
    ["_OSAtomicAdd32Barrier", base + symbols.retrove_atomic_add],
    ["_qsort", base + symbols.retrove_qsort],
  ]);
}
