/** A tiny ARMv7 (ARM state) assembler for generated guest programs: enough to build test executables in JS. */
const AL = 0xe, NE = 0x1, EQ = 0x0;
export const Cond = {AL, NE, EQ, CS: 2, CC: 3};
const reg = r => { if (!Number.isInteger(r) || r < 0 || r > 15) throw new Error(`bad register ${r}`); return r; };
const imm8 = v => { if (!Number.isInteger(v) || v < 0 || v > 255) throw new Error(`immediate ${v} needs movw`); return v; };
const imm12 = v => { if (!Number.isInteger(v) || v < 0 || v > 4095) throw new Error(`offset ${v} out of range`); return v; };
const mask = list => list.reduce((m, r) => m | (1 << reg(r)), 0);

export class Assembler {
  constructor(base) {
    this.base = base;
    this.words = [];
    this.labels = new Map();
    this.fixups = [];
  }
  get pc() { return this.base + 4 * this.words.length; }
  label(name) {
    if (this.labels.has(name)) throw new Error(`duplicate label ${name}`);
    this.labels.set(name, this.pc);
    return this;
  }
  word(value) { this.words.push(value >>> 0); return this; }
  push(...regs) { return this.word(0xe92d0000 | mask(regs)); }
  pop(...regs) { return this.word(0xe8bd0000 | mask(regs)); }
  movImm(rd, v) { return this.word(0xe3a00000 | reg(rd) << 12 | imm8(v)); }
  movw(rd, v) { return this.word(0xe3000000 | (v >>> 12 & 0xf) << 16 | reg(rd) << 12 | (v & 0xfff)); }
  movt(rd, v) { return this.word(0xe3400000 | (v >>> 12 & 0xf) << 16 | reg(rd) << 12 | (v & 0xfff)); }
  /** Any 32-bit constant. */
  li(rd, v) { this.movw(rd, v & 0xffff); if (v >>> 16) this.movt(rd, v >>> 16); return this; }
  mov(rd, rm) { return this.word(0xe1a00000 | reg(rd) << 12 | reg(rm)); }
  alu(opcode, rd, rn, rm, shift = 0) { return this.word(0xe0000000 | opcode << 21 | reg(rn) << 16 | reg(rd) << 12 | (shift & 31) << 7 | reg(rm)); }
  aluImm(opcode, rd, rn, v, setFlags = false) { return this.word(0xe2000000 | opcode << 21 | (setFlags ? 1 << 20 : 0) | reg(rn) << 16 | reg(rd) << 12 | imm8(v)); }
  add(rd, rn, rm, shift = 0) { return this.alu(4, rd, rn, rm, shift); }
  sub(rd, rn, rm) { return this.alu(2, rd, rn, rm); }
  eor(rd, rn, rm, shift = 0) { return this.alu(1, rd, rn, rm, shift); }
  orr(rd, rn, rm) { return this.alu(12, rd, rn, rm); }
  and(rd, rn, rm) { return this.alu(0, rd, rn, rm); }
  addImm(rd, rn, v) { return this.aluImm(4, rd, rn, v); }
  subImm(rd, rn, v) { return this.aluImm(2, rd, rn, v); }
  subsImm(rd, rn, v) { return this.aluImm(2, rd, rn, v, true); }
  eorImm(rd, rn, v) { return this.aluImm(1, rd, rn, v); }
  cmpImm(rn, v) { return this.word(0xe3500000 | reg(rn) << 16 | imm8(v)); }
  cmp(rn, rm) { return this.word(0xe1500000 | reg(rn) << 16 | reg(rm)); }
  mul(rd, rm, rs) { return this.word(0xe0000090 | reg(rd) << 16 | reg(rs) << 8 | reg(rm)); }
  ldr(rt, rn, offset = 0) { return this.word(0xe5900000 | reg(rn) << 16 | reg(rt) << 12 | imm12(offset)); }
  str(rt, rn, offset = 0) { return this.word(0xe5800000 | reg(rn) << 16 | reg(rt) << 12 | imm12(offset)); }
  /** ldr rt, [rn], #4 */
  ldrPost(rt, rn) { return this.word(0xe4900004 | reg(rn) << 16 | reg(rt) << 12); }
  /** ldr rt, [rn, rm, lsl #2] */
  ldrIndex(rt, rn, rm) { return this.word(0xe7900100 | reg(rn) << 16 | reg(rt) << 12 | reg(rm)); }
  /** str rt, [rn, rm, lsl #2] */
  strIndex(rt, rn, rm) { return this.word(0xe7800100 | reg(rn) << 16 | reg(rt) << 12 | reg(rm)); }
  blx(rm) { return this.word(0xe12fff30 | reg(rm)); }
  bxLr() { return this.word(0xe12fff1e); }
  branch(target, link = false, cond = AL) {
    this.fixups.push({at: this.words.length, target});
    return this.word(cond << 28 | (link ? 0x0b000000 : 0x0a000000));
  }
  b(target, cond = AL) { return this.branch(target, false, cond); }
  /** movw/movt of a label's address. */
  la(rd, target) {
    this.fixups.push({at: this.words.length, target, absolute: true});
    return this.movw(rd, 0).movt(rd, 0);
  }
  bl(target) { return this.branch(target, true); }
  /** The address of a label, once assembled. */
  address(name) {
    const at = this.labels.get(name);
    if (at === undefined) throw new Error(`unknown label ${name}`);
    return at;
  }
  /** Resolves branches; returns the code as little-endian bytes. */
  assemble() {
    for (const {at, target, absolute} of this.fixups) {
      if (absolute) {
        const value = this.address(target);
        this.words[at] = (this.words[at] | (value >>> 12 & 0xf) << 16 | value & 0xfff) >>> 0;
        this.words[at + 1] = (this.words[at + 1] | (value >>> 28 & 0xf) << 16 | value >>> 16 & 0xfff) >>> 0;
        continue;
      }
      const pc = this.base + 4 * at, offset = (this.address(target) - (pc + 8)) >> 2;
      this.words[at] = (this.words[at] | offset & 0xffffff) >>> 0;
    }
    const bytes = new Uint8Array(4 * this.words.length), view = new DataView(bytes.buffer);
    this.words.forEach((value, k) => view.setUint32(4 * k, value, true));
    return bytes;
  }
}
