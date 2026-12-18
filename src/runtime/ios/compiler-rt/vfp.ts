import artifact from "./vfp.json";
const PAGE_BYTES = 4096;
const READ_EXECUTE = 5;
const SYMBOL_PREFIX = "retrove_";
const SYMBOL_PREFIX_GUEST = "___";
/** Soft-float names whose core-register ABI matches a VFP helper; comparisons differ and are assembled separately. */
const SOFT_FLOAT_ALIASES = {
  addsf3: "addsf3vfp",
  subsf3: "subsf3vfp",
  mulsf3: "mulsf3vfp",
  divsf3: "divsf3vfp",
  adddf3: "adddf3vfp",
  subdf3: "subdf3vfp",
  muldf3: "muldf3vfp",
  divdf3: "divdf3vfp",
  unordsf2: "unordsf2vfp",
  unorddf2: "unorddf2vfp",
  floatsisf: "floatsisfvfp",
  floatunsisf: "floatunssisfvfp",
  fixsfsi: "fixsfsivfp",
  fixunssfsi: "fixunssfsivfp",
  floatsidf: "floatsidfvfp",
  floatunsidf: "floatunssidfvfp",
  extendsfdf2: "extendsfdf2vfp",
  fixdfsi: "fixdfsivfp",
  fixunsdfsi: "fixunsdfsivfp",
  truncdfsf2: "truncdfsf2vfp",
} as const;
interface Memory {
  write(pointer: number, bytes: Uint8Array): void;
  protect(pointer: number, size: number, permissions: number): void;
}
interface Heap {
  alloc(size: number, alignment: number): number;
}
export function vfpBuiltins(memory: Memory, heap: Heap): ReadonlyMap<string, number> {
  const code = Uint8Array.from(atob(artifact.code), (character) => character.charCodeAt(0));
  if (code.length > PAGE_BYTES) throw new Error("VFP compiler helpers exceed their code page.");
  const base = heap.alloc(PAGE_BYTES, PAGE_BYTES);
  if (!base) throw new Error("Unable to allocate VFP compiler helpers.");
  memory.write(base, code);
  memory.protect(base, PAGE_BYTES, READ_EXECUTE);
  const helpers = new Map(
    Object.entries(artifact.symbols).map(([name, offset]): [string, number] => [
      SYMBOL_PREFIX_GUEST + name.slice(SYMBOL_PREFIX.length),
      base + offset,
    ]),
  );
  for (const [alias, helper] of Object.entries(SOFT_FLOAT_ALIASES)) {
    const address = helpers.get(SYMBOL_PREFIX_GUEST + helper);
    if (address === undefined) throw new Error(`VFP helper ${helper} is missing.`);
    helpers.set(SYMBOL_PREFIX_GUEST + alias, address);
  }
  return helpers;
}
