import { CpsrBase } from "../translation/guest-cpsr";
import { geFromCpsr, geToCpsr } from "../translation/guest-ge";
import { itFromCpsr, itToCpsr } from "../translation/guest-it";
import { qFromCpsr, qToCpsr } from "../translation/guest-q";
import type { StateLayout } from "../translation/layout";

const WORD_BYTES = 4;
const FLAG_COUNT = 4;
const FLAG_TOP_BIT = 31;
const PC = 15;
/** Checks a register's number, which guest code or its libraries may have made up. */
export function guestRegister(register: number): number {
  if (!Number.isInteger(register) || register < 0 || register > PC)
    throw new RangeError("Expected register r0–r15");
  return register;
}
/** Core, flag and VFP registers occupy the first 512 bytes of the state block. */
const STATE_SPAN = 512;
const Cpsr = { User: 0x10, Thumb: 0x20, NonFlags: CpsrBase } as const;
/** Apple's ARMv7 runtime starts scalar floating point in RunFast mode (default NaN, flush to zero). */
const FPSCR_RUN_FAST = 0x0300_0000;
/** The words of D0 to D31; the FPSCR follows them wherever Darwin keeps VFP state. */
export const VFP_WORDS = 64;
const FP_FLAGS = 0xf000_0000;

export interface SavedState {
  readonly bytes: Uint8Array;
  pc: number;
  cpsrBase: number;
}

/** Guest registers kept only in the translator's state block; translated code reads them in place. */
export class GuestState {
  /** Guest PC with the Thumb bit. */
  pc = 0;
  #cpsrBase: number = Cpsr.User;
  /** The state block's registers as bytes. */
  #live: Uint8Array = new Uint8Array();
  /** Saved states nobody needs any more: a new array for each costs more than the copy. */
  readonly #free: SavedState[] = [];
  constructor(
    private readonly layout: () => StateLayout,
    private readonly view: () => DataView,
  ) {
    view().setUint32(layout().fpscr, FPSCR_RUN_FAST, true);
  }
  #flags(offset: number): number {
    const view = this.view();
    let flags = 0;
    for (let flag = 0; flag < FLAG_COUNT; flag++)
      flags |= view.getUint32(offset + WORD_BYTES * flag, true) << (FLAG_TOP_BIT - flag);
    return flags >>> 0;
  }
  #setFlags(offset: number, value: number): void {
    const view = this.view();
    for (let flag = 0; flag < FLAG_COUNT; flag++)
      view.setUint32(offset + WORD_BYTES * flag, (value >>> (FLAG_TOP_BIT - flag)) & 1, true);
  }
  get(register: number): number {
    if (register === PC) return (this.pc & ~1) >>> 0;
    return this.view().getUint32(this.layout().registers + WORD_BYTES * register, true);
  }
  set(register: number, value: number): void {
    if (register === PC) this.pc = value >>> 0;
    else this.view().setUint32(this.layout().registers + WORD_BYTES * register, value >>> 0, true);
  }
  get cpsr(): number {
    const thumb = this.pc & 1 ? Cpsr.Thumb : 0;
    const view = this.view(),
      layout = this.layout();
    const status =
      geToCpsr(view.getUint32(layout.ge, true)) |
      qToCpsr(view.getUint32(layout.q, true)) |
      itToCpsr(view.getUint32(layout.it, true));
    return ((this.#cpsrBase & ~Cpsr.Thumb) | thumb | status | this.#flags(layout.flags)) >>> 0;
  }
  set cpsr(value: number) {
    const view = this.view();
    this.#cpsrBase = value & Cpsr.NonFlags;
    view.setUint32(this.layout().ge, geFromCpsr(value), true);
    view.setUint32(this.layout().q, qFromCpsr(value), true);
    this.it = itFromCpsr(value);
    this.#setFlags(this.layout().flags, value);
    this.pc = ((this.pc & ~1) | (value & Cpsr.Thumb ? 1 : 0)) >>> 0;
  }
  /** The IT state the next instruction runs in; see `guest-it.ts`. */
  get it(): number {
    return this.view().getUint32(this.layout().it, true);
  }
  set it(value: number) {
    this.view().setUint32(this.layout().it, value, true);
  }
  /** Forgets the IT block the stopped code is in. */
  leaveBlock(): void {
    this.it = 0;
  }
  get vfp(): Uint32Array {
    const view = this.view(),
      L = this.layout(),
      words = new Uint32Array(VFP_WORDS + 1);
    for (let word = 0; word < VFP_WORDS; word++)
      words[word] = view.getUint32(L.vfp + WORD_BYTES * word, true);
    words[VFP_WORDS] = ((view.getUint32(L.fpscr, true) & ~FP_FLAGS) | this.#flags(L.fpFlags)) >>> 0;
    return words;
  }
  writeVfp(words: Uint32Array): void {
    const view = this.view(),
      L = this.layout(),
      fpscr = words[VFP_WORDS] ?? 0;
    for (let word = 0; word < VFP_WORDS; word++)
      view.setUint32(L.vfp + WORD_BYTES * word, words[word] ?? 0, true);
    view.setUint32(L.fpscr, fpscr, true);
    this.#setFlags(L.fpFlags, fpscr);
  }
  get threadPointer(): number {
    return this.view().getUint32(this.layout().tls, true);
  }
  set threadPointer(address: number) {
    this.view().setUint32(this.layout().tls, address >>> 0, true);
  }
  get #bytes(): Uint8Array {
    const { buffer } = this.view(),
      base = this.layout().registers;
    if (this.#live.buffer !== buffer || this.#live.byteOffset !== base)
      this.#live = new Uint8Array(buffer, base, STATE_SPAN);
    return this.#live;
  }
  save(): SavedState {
    const saved = this.#free.pop() ?? { bytes: new Uint8Array(STATE_SPAN), pc: 0, cpsrBase: 0 };
    saved.bytes.set(this.#bytes);
    saved.pc = this.pc;
    saved.cpsrBase = this.#cpsrBase;
    return saved;
  }
  /** Takes a saved state that is not restored again. */
  release(saved: SavedState): void {
    this.#free.push(saved);
  }
  /** Takes the registers of another thread's state block (an execution worker's) at `base`. */
  adopt(base: number, pc: number): void {
    const view = this.view(),
      L = this.layout();
    new Uint8Array(view.buffer).copyWithin(L.registers, base, base + STATE_SPAN);
    view.setUint32(L.exclusiveAddress, 0, true);
    this.pc = pc >>> 0;
    this.#cpsrBase = Cpsr.User;
  }
  /** Copies the registers to another thread's state block at `base`. */
  copyTo(base: number): void {
    const own = this.layout().registers;
    new Uint8Array(this.view().buffer).copyWithin(base, own, own + STATE_SPAN);
  }
  /** A thread switch clears the exclusive monitor, as the kernel does with CLREX. */
  restore(saved: SavedState): void {
    this.#bytes.set(saved.bytes);
    this.view().setUint32(this.layout().exclusiveAddress, 0, true);
    this.pc = saved.pc;
    this.#cpsrBase = saved.cpsrBase;
  }
}
