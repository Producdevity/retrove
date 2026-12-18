/** NSPointerFunctionsOptions: memory in the low byte, personality in the second, then the copy flag. */
export const PointerMemory = {
  Strong: 0,
  ZeroingWeak: 1,
  Opaque: 2,
  Malloc: 3,
  MachVirtual: 4,
  Weak: 5,
} as const;
export const PointerPersonality = {
  Object: 0x000,
  Opaque: 0x100,
  ObjectPointer: 0x200,
  CString: 0x300,
  Struct: 0x400,
  Integer: 0x500,
} as const;
export const MEMORY_MASK = 0xff;
export const PERSONALITY_MASK = 0xff00;
export const POINTER_COPY_IN = 0x1_0000;
export const NO_OPTIONS = 0;
/** NSPointerFunctions as the app configures it; the function slots hold guest function addresses. */
export interface PointerFunctionsState {
  options: number;
  hash: number;
  isEqual: number;
  size: number;
  describe: number;
  relinquish: number;
  acquire: number;
  usesStrongWriteBarrier: boolean;
  usesWeakReadAndWriteBarriers: boolean;
}
export function pointerFunctionsState(options: number): PointerFunctionsState {
  const weak = (options & MEMORY_MASK) === PointerMemory.Weak;
  return {
    options,
    hash: 0,
    isEqual: 0,
    size: 0,
    describe: 0,
    relinquish: 0,
    acquire: 0,
    usesStrongWriteBarrier: false,
    usesWeakReadAndWriteBarriers: weak,
  };
}
