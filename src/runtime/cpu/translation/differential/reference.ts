import {
  loadUnicorn,
  openEngine,
  type LoadedUnicorn,
  type UnicornEngine,
} from "../../unicorn/module";
import {
  CoreRegisters,
  CpsrFlags,
  DataBytes,
  DataStart,
  FpFlags,
  FpSaturationShift,
  type CpuState,
  type Outcome,
} from "./cpu-state";

const PAGE = 0x1000;
const READ_WRITE_EXECUTE = 7;
const CPACR_VFP_NEON = 0xf0_0000;
const FPEXC_ENABLE = 0x4000_0000;
const RUN_FAST = 0x0300_0000;
const USER_MODE = 0x10;
const Thumb = { Bit: 1, CpsrShift: 5 } as const;
const PC = 15;
const PER_DOUBLE = 2;
const NO_TIMEOUT = 0n;
const WORD_BYTES = 4;
const DOUBLE_BYTES = 8;
/** Unicorn's error for an instruction fetch from unmapped memory. */
const FETCH_UNMAPPED = 8;
const EmulationTypes = ["number", "i64", "i64", "i64", "number"] as const;
/** The PC of a case the CPU refused. */
export const REFUSED = -1;

/** Unicorn as the reference CPU: one case is a fixed number of instructions from a full state. */
export class ReferenceCpu {
  readonly #loaded: LoadedUnicorn;
  readonly #engine: UnicornEngine;
  readonly #handle: number;
  readonly #cell: number;
  private constructor(loaded: LoadedUnicorn) {
    this.#loaded = loaded;
    this.#engine = openEngine(loaded.uc);
    this.#handle = loaded.uc.getValue(this.#engine.handle_ptr, "*");
    this.#cell = loaded.uc._malloc(PAGE);
  }
  static async open(codeStart: number, codeBytes: number): Promise<ReferenceCpu> {
    const cpu = new ReferenceCpu(await loadUnicorn());
    const { uc } = cpu.#loaded;
    cpu.#engine.mem_map(codeStart, codeBytes, READ_WRITE_EXECUTE);
    cpu.#engine.mem_map(DataStart - PAGE, PAGE + PAGE + PAGE, READ_WRITE_EXECUTE);
    cpu.#set(uc.ARM_REG_C1_C0_2, cpu.#get(uc.ARM_REG_C1_C0_2) | CPACR_VFP_NEON);
    cpu.#set(uc.ARM_REG_FPEXC, FPEXC_ENABLE);
    return cpu;
  }
  #set(register: number, value: number): void {
    const { uc } = this.#loaded;
    uc.HEAPU32[this.#cell / WORD_BYTES] = value;
    if (uc._uc_reg_write(this.#handle, register, this.#cell) !== uc.ERR_OK)
      throw new Error("Unable to write a register of the reference CPU");
  }
  #get(register: number): number {
    const { uc } = this.#loaded;
    if (uc._uc_reg_read(this.#handle, register, this.#cell) !== uc.ERR_OK)
      throw new Error("Unable to read a register of the reference CPU");
    return uc.HEAPU32[this.#cell / WORD_BYTES] ?? 0;
  }
  write(address: number, bytes: Uint8Array): void {
    const { uc } = this.#loaded;
    for (let at = 0; at < bytes.length; at += PAGE) {
      const chunk = bytes.subarray(at, at + PAGE);
      uc.HEAPU8.set(chunk, this.#cell);
      uc._uc_mem_write(this.#handle, BigInt(address + at), this.#cell, BigInt(chunk.length));
    }
  }
  #enter({ core, lanes, data, cpsr, fpscr }: CpuState, thumb: boolean): void {
    const { uc, core: registers, doubles } = this.#loaded;
    this.#set(uc.ARM_REG_CPSR, cpsr | USER_MODE | (thumb ? 1 << Thumb.CpsrShift : 0));
    this.#set(uc.ARM_REG_FPSCR, fpscr | RUN_FAST);
    core.forEach((value, n) => this.#set(registers[n] ?? 0, value));
    const cell = this.#cell / WORD_BYTES;
    doubles.forEach((register, n) => {
      uc.HEAPU32[cell] = lanes[PER_DOUBLE * n] ?? 0;
      uc.HEAPU32[cell + 1] = lanes[PER_DOUBLE * n + 1] ?? 0;
      uc._uc_reg_write(this.#handle, register, this.#cell);
    });
    this.write(DataStart, data);
  }
  #leave(refused: boolean): Outcome {
    const { uc, core: registers, doubles } = this.#loaded;
    const lanes = new Uint32Array(doubles.length * (DOUBLE_BYTES / WORD_BYTES)),
      cell = this.#cell / WORD_BYTES;
    doubles.forEach((register, n) => {
      uc._uc_reg_read(this.#handle, register, this.#cell);
      lanes[PER_DOUBLE * n] = uc.HEAPU32[cell] ?? 0;
      lanes[PER_DOUBLE * n + 1] = uc.HEAPU32[cell + 1] ?? 0;
    });
    const cpsr = this.#get(uc.ARM_REG_CPSR),
      pc = this.#get(registers[PC] ?? 0) | ((cpsr >>> Thumb.CpsrShift) & Thumb.Bit);
    const core = Uint32Array.from({ length: CoreRegisters }, (_, n) =>
      this.#get(registers[n] ?? 0),
    );
    uc._uc_mem_read(this.#handle, BigInt(DataStart), this.#cell, BigInt(DataBytes));
    return {
      core,
      lanes,
      data: uc.HEAPU8.slice(this.#cell, this.#cell + DataBytes),
      cpsr: (cpsr & CpsrFlags) >>> 0,
      fpscr: (this.#get(uc.ARM_REG_FPSCR) & FpFlags) >>> 0,
      pc: refused ? REFUSED : pc >>> 0,
      saturated: ((this.#get(uc.ARM_REG_FPSCR) >>> FpSaturationShift) & 1) === 1,
    };
  }
  /**
   * Runs from `start` (bit 0 selects Thumb) to `end`, or `count` instructions unless it is 0; a refused case has a
   * PC of -1.
   */
  run(start: number, end: number, count: number, state: CpuState): Outcome {
    const thumb = (start & Thumb.Bit) === 1;
    this.#enter(state, thumb);
    const { uc } = this.#loaded;
    const result = uc.ccall("uc_emu_start", "number", EmulationTypes, [
      this.#handle,
      BigInt(start),
      BigInt(end),
      NO_TIMEOUT,
      count,
    ]);
    // A branch out of the mapped code has run when the fetch at its target fails.
    return this.#leave(result !== uc.ERR_OK && result !== FETCH_UNMAPPED);
  }
  close(): void {
    this.#loaded.uc._free(this.#cell);
    this.#engine.close();
  }
}
