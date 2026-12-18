const PAGE_BYTES = 4096;
const READ_EXECUTE = 5;
const WORD_BYTES = 4;

interface FenvCpu {
  write(address: number, bytes: Uint8Array): void;
  protect(address: number, size: number, permissions: number): void;
}
interface FenvHeap {
  alloc(size: number, alignment: number): number;
}

/** Floating-point environment calls as stackless ARM leaves operating on the guest FPSCR. */
const FENV = {
  _fegetround: {
    VmrsR0Fpscr: 0xeef10a10, // vmrs r0, fpscr
    AndR0R0Hc00000: 0xe2000503, // and r0, r0, #0xc00000
    Return: 0xe12fff1e, // bx lr
  },
  _fesetround: {
    // Returns 1 when the mode has bits outside the rounding field.
    BicsR1R0Hc00000: 0xe3d01503, // bics r1, r0, #0xc00000
    MovneR01: 0x13a00001, // movne r0, #1
    BxneLr: 0x112fff1e, // bxne lr
    VmrsR1Fpscr: 0xeef11a10, // vmrs r1, fpscr
    BicR1R1Hc00000: 0xe3c11503, // bic r1, r1, #0xc00000
    OrrR1R1R0: 0xe1811000, // orr r1, r1, r0
    VmsrFpscrR1: 0xeee11a10, // vmsr fpscr, r1
    MoveZero: 0xe3a00000, // mov r0, #0
    Return: 0xe12fff1e, // bx lr
  },
  _fetestexcept: {
    VmrsR1Fpscr: 0xeef11a10, // vmrs r1, fpscr
    AndR0R0R1: 0xe0000001, // and r0, r0, r1
    AndR0R0H9f: 0xe200009f, // and r0, r0, #0x9f
    Return: 0xe12fff1e, // bx lr
  },
  _feclearexcept: {
    AndR0R0H9f: 0xe200009f, // and r0, r0, #0x9f
    VmrsR1Fpscr: 0xeef11a10, // vmrs r1, fpscr
    BicR1R1R0: 0xe1c11000, // bic r1, r1, r0
    VmsrFpscrR1: 0xeee11a10, // vmsr fpscr, r1
    MoveZero: 0xe3a00000, // mov r0, #0
    Return: 0xe12fff1e, // bx lr
  },
  _feraiseexcept: {
    AndR0R0H9f: 0xe200009f, // and r0, r0, #0x9f
    VmrsR1Fpscr: 0xeef11a10, // vmrs r1, fpscr
    OrrR1R1R0: 0xe1811000, // orr r1, r1, r0
    VmsrFpscrR1: 0xeee11a10, // vmsr fpscr, r1
    MoveZero: 0xe3a00000, // mov r0, #0
    Return: 0xe12fff1e, // bx lr
  },
  _fegetexceptflag: {
    VmrsR2Fpscr: 0xeef12a10, // vmrs r2, fpscr
    AndR2R2R1: 0xe0022001, // and r2, r2, r1
    AndR2R2H9f: 0xe202209f, // and r2, r2, #0x9f
    StrhR2R0: 0xe1c020b0, // strh r2, [r0]
    MoveZero: 0xe3a00000, // mov r0, #0
    Return: 0xe12fff1e, // bx lr
  },
  _fesetexceptflag: {
    LdrhR2R0: 0xe1d020b0, // ldrh r2, [r0]
    AndR1R1H9f: 0xe201109f, // and r1, r1, #0x9f
    AndR2R2R1: 0xe0022001, // and r2, r2, r1
    VmrsR3Fpscr: 0xeef13a10, // vmrs r3, fpscr
    BicR3R3R1: 0xe1c33001, // bic r3, r3, r1
    OrrR3R3R2: 0xe1833002, // orr r3, r3, r2
    VmsrFpscrR3: 0xeee13a10, // vmsr fpscr, r3
    MoveZero: 0xe3a00000, // mov r0, #0
    Return: 0xe12fff1e, // bx lr
  },
  _fegetenv: {
    VmrsR1Fpscr: 0xeef11a10, // vmrs r1, fpscr
    MovR20: 0xe3a02000, // mov r2, #0
    StrR1R0: 0xe5801000, // str r1, [r0]
    StrR2R04: 0xe5802004, // str r2, [r0, #4]
    StrR2R08: 0xe5802008, // str r2, [r0, #8]
    StrR2R012: 0xe580200c, // str r2, [r0, #12]
    MoveZero: 0xe3a00000, // mov r0, #0
    Return: 0xe12fff1e, // bx lr
  },
  _fesetenv: {
    LdrR1R0: 0xe5901000, // ldr r1, [r0]
    VmsrFpscrR1: 0xeee11a10, // vmsr fpscr, r1
    MoveZero: 0xe3a00000, // mov r0, #0
    Return: 0xe12fff1e, // bx lr
  },
  _feholdexcept: {
    // Saves the environment, clears the exception flags and disables traps.
    VmrsR1Fpscr: 0xeef11a10, // vmrs r1, fpscr
    MovR20: 0xe3a02000, // mov r2, #0
    StrR1R0: 0xe5801000, // str r1, [r0]
    StrR2R04: 0xe5802004, // str r2, [r0, #4]
    StrR2R08: 0xe5802008, // str r2, [r0, #8]
    StrR2R012: 0xe580200c, // str r2, [r0, #12]
    BicR1R1H9f: 0xe3c1109f, // bic r1, r1, #0x9f
    BicR1R1H1f00: 0xe3c11c1f, // bic r1, r1, #0x1f00
    BicR1R1H8000: 0xe3c11902, // bic r1, r1, #0x8000
    VmsrFpscrR1: 0xeee11a10, // vmsr fpscr, r1
    MoveZero: 0xe3a00000, // mov r0, #0
    Return: 0xe12fff1e, // bx lr
  },
  _feupdateenv: {
    VmrsR1Fpscr: 0xeef11a10, // vmrs r1, fpscr
    AndR1R1H9f: 0xe201109f, // and r1, r1, #0x9f
    LdrR2R0: 0xe5902000, // ldr r2, [r0]
    OrrR2R2R1: 0xe1822001, // orr r2, r2, r1
    VmsrFpscrR2: 0xeee12a10, // vmsr fpscr, r2
    MoveZero: 0xe3a00000, // mov r0, #0
    Return: 0xe12fff1e, // bx lr
  },
} as const;

/** Writes the leaves to one executable page and returns each entry point. */
export function fenvFunctions(cpu: FenvCpu, heap: FenvHeap): ReadonlyMap<string, number> {
  const base = heap.alloc(PAGE_BYTES, PAGE_BYTES);
  if (!base) throw new Error("Unable to allocate floating-point environment helpers.");
  const entries = new Map<string, number>();
  const code = new DataView(new ArrayBuffer(PAGE_BYTES));
  let offset = 0;
  for (const [name, words] of Object.entries(FENV)) {
    entries.set(name, base + offset);
    for (const word of Object.values(words)) {
      code.setUint32(offset, word, true);
      offset += WORD_BYTES;
    }
  }
  cpu.write(base, new Uint8Array(code.buffer, 0, offset));
  cpu.protect(base, PAGE_BYTES, READ_EXECUTE);
  return entries;
}

const ENV_BYTES = 16;
const FLUSH_TO_ZERO = 0x0100_0000;

interface DataHeap {
  zero(size: number): number;
}
interface DataCpu {
  write(address: number, bytes: Uint8Array): void;
}

/** The two predefined fenv_t objects Darwin exports: the default environment and one that flushes denormals. */
export function fenvData(cpu: DataCpu, heap: DataHeap): ReadonlyMap<string, number> {
  const flushing = heap.zero(ENV_BYTES);
  cpu.write(flushing, new Uint8Array(Uint32Array.of(FLUSH_TO_ZERO).buffer));
  return new Map([
    ["_FE_DFL_ENV", heap.zero(ENV_BYTES)],
    ["_FE_DFL_DISABLE_DENORMS_ENV", flushing],
  ]);
}
