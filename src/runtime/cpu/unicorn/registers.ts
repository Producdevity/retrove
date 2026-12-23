interface RegisterModule {
  readonly HEAPU32: Uint32Array;
  readonly ERR_OK: number;
  _malloc(bytes: number): number;
  _free(address: number): void;
  _uc_reg_read(engine: number, register: number, destination: number): number;
  _uc_reg_write(engine: number, register: number, source: number): number;
  strerror(status: number): string;
}
const WORD_BYTES = 4;
const DOUBLE_BYTES = 8;
/** Words of a double register. */
const PAIR = 2;
const UINT32_MAX = 0xffff_ffff;

export function uint32(value: number, label: string): number {
  if (!Number.isInteger(value) || value < 0 || value > UINT32_MAX)
    throw new RangeError(`${label} must be an unsigned 32-bit integer`);
  return value;
}
export class UnicornRegisters {
  readonly #module: RegisterModule;
  readonly #engine: number;
  readonly #cell: number;
  #closed = false;
  constructor(module: RegisterModule, engine: number) {
    this.#module = module;
    this.#engine = engine;
    this.#cell = module._malloc(DOUBLE_BYTES);
    if (!this.#cell) throw new Error("Unable to allocate the CPU register transfer cell.");
  }
  #check(status: number): void {
    if (status !== this.#module.ERR_OK)
      throw new Error(`Guest register access failed: ${this.#module.strerror(status)}`);
  }
  #requireOpen(): void {
    if (this.#closed) throw new Error("CPU register access is closed.");
  }
  read(register: number): number {
    this.#requireOpen();
    this.#check(this.#module._uc_reg_read(this.#engine, register, this.#cell));
    const value = this.#module.HEAPU32[this.#cell / WORD_BYTES];
    if (value === undefined) throw new Error("CPU register transfer cell is outside memory.");
    return value;
  }
  write(register: number, value: number): void {
    this.#requireOpen();
    this.#module.HEAPU32[this.#cell / WORD_BYTES] = value;
    this.#check(this.#module._uc_reg_write(this.#engine, register, this.#cell));
  }
  /** The low and high words of a 64-bit register. */
  readDouble(register: number): [number, number] {
    const low = this.read(register),
      high = this.#module.HEAPU32[this.#cell / WORD_BYTES + 1] ?? 0;
    return [low, high];
  }
  writeDouble(register: number, words: Uint32Array): void {
    this.#requireOpen();
    this.#module.HEAPU32.set(words, this.#cell / WORD_BYTES);
    this.#check(this.#module._uc_reg_write(this.#engine, register, this.#cell));
  }
  close(): void {
    if (this.#closed) return;
    this.#closed = true;
    this.#module._free(this.#cell);
  }
}
/** D0 to D31 as words, then the FPSCR. */
export class UnicornVfp {
  constructor(
    private readonly registers: UnicornRegisters,
    private readonly doubles: readonly number[],
    private readonly fpscr: number,
  ) {}
  read(): Uint32Array {
    const { registers, doubles, fpscr } = this;
    return Uint32Array.of(
      ...doubles.flatMap((id) => registers.readDouble(id)),
      registers.read(fpscr),
    );
  }
  write(words: Uint32Array): void {
    const { registers, doubles, fpscr } = this;
    doubles.forEach((id, n) => registers.writeDouble(id, words.subarray(PAIR * n, PAIR * (n + 1))));
    registers.write(fpscr, words[PAIR * doubles.length] ?? 0);
  }
}
