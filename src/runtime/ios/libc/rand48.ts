import { read32, write32, type GuestMemory } from "../../memory/guest-memory";
import { doubleWide } from "./float-words";
import type { GuestHeap, GuestImport } from "./guest-imports";

const ZERO = 0n;
const ONE = 1n;
const STATE_BITS = 48n;
const STATE_MASK = (ONE << STATE_BITS) - ONE;
const SHORT_BITS = 16n;
const SHORT_MASK = 0xffffn;
const SHORT_BYTES = 2;
const STATE_SHORTS = 3;
const MULTIPLIER = 0x5deece66dn;
const ADDEND = 0xbn;
const DEFAULT_STATE = 0x1234abcd330en;
const SEED_LOW_SHORT = 0x330en;
const POSITIVE_SHIFT = 17n;
const SIGNED_SHIFT = 16n;
const INT32_BITS = 32;
const RADIX = 2;
const FRACTION_SCALE = RADIX ** Number(STATE_BITS);
const LCONG_SHORTS = 7;
const Lcong = { Multiplier: STATE_SHORTS, Addend: STATE_SHORTS * RADIX } as const;
const RAND_R_FALLBACK_SEED = 123459876;
const PARK_MILLER_MULTIPLIER = 16807;
const PARK_MILLER_MODULUS = 2147483647;

/** The POSIX 48-bit linear congruential generator behind drand48 and its relatives. */
class Rand48 {
  state = DEFAULT_STATE;
  multiplier = MULTIPLIER;
  addend = ADDEND;
  step(from: bigint): bigint {
    return (this.multiplier * from + this.addend) & STATE_MASK;
  }
  reset(): void {
    this.multiplier = MULTIPLIER;
    this.addend = ADDEND;
  }
}

function readShorts(cpu: GuestMemory, address: number, count: number): bigint[] {
  const bytes = cpu.read(address, count * SHORT_BYTES),
    view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
  return Array.from({ length: count }, (_, index) =>
    BigInt(view.getUint16(index * SHORT_BYTES, true)),
  );
}

function packShorts(shorts: readonly bigint[]): bigint {
  return shorts.reduce(
    (total, value, index) => total | (value << (SHORT_BITS * BigInt(index))),
    ZERO,
  );
}

function writeState(cpu: GuestMemory, address: number, state: bigint): void {
  const bytes = new Uint8Array(STATE_SHORTS * SHORT_BYTES),
    view = new DataView(bytes.buffer);
  for (let index = 0; index < STATE_SHORTS; index++)
    view.setUint16(
      index * SHORT_BYTES,
      Number((state >> (SHORT_BITS * BigInt(index))) & SHORT_MASK),
      true,
    );
  cpu.write(address, bytes);
}

export function rand48Imports(
  cpu: GuestMemory,
  heap: Pick<GuestHeap, "zero">,
): Record<string, GuestImport> {
  const generator = new Rand48();
  let previousSeed = 0;
  const shared =
    (draw: (state: bigint) => number | bigint): GuestImport =>
    () => {
      generator.state = generator.step(generator.state);
      return draw(generator.state);
    };
  const caller =
    (draw: (state: bigint) => number | bigint): GuestImport =>
    (a) => {
      const next = generator.step(packShorts(readShorts(cpu, a(0), STATE_SHORTS)));
      writeState(cpu, a(0), next);
      return draw(next);
    };
  const fraction = (state: bigint): bigint => doubleWide(Number(state) / FRACTION_SCALE);
  const positive = (state: bigint): number => Number(state >> POSITIVE_SHIFT);
  const signed = (state: bigint): number =>
    Number(BigInt.asIntN(INT32_BITS, state >> SIGNED_SHIFT));
  return {
    _drand48: shared(fraction),
    _lrand48: shared(positive),
    _mrand48: shared(signed),
    _erand48: caller(fraction),
    _nrand48: caller(positive),
    _jrand48: caller(signed),
    _srand48: (a) => {
      generator.state = (BigInt(a(0) >>> 0) << SHORT_BITS) | SEED_LOW_SHORT;
      generator.reset();
    },
    _seed48: (a) => {
      previousSeed ||= heap.zero(STATE_SHORTS * SHORT_BYTES);
      writeState(cpu, previousSeed, generator.state);
      generator.state = packShorts(readShorts(cpu, a(0), STATE_SHORTS));
      generator.reset();
      return previousSeed;
    },
    _lcong48: (a) => {
      const shorts = readShorts(cpu, a(0), LCONG_SHORTS);
      generator.state = packShorts(shorts.slice(0, Lcong.Multiplier));
      generator.multiplier = packShorts(shorts.slice(Lcong.Multiplier, Lcong.Addend));
      generator.addend = shorts[Lcong.Addend] ?? ADDEND;
    },
    _rand_r: (a) => {
      const seed = read32(cpu, a(0)),
        next = ((seed || RAND_R_FALLBACK_SEED) * PARK_MILLER_MULTIPLIER) % PARK_MILLER_MODULUS;
      write32(cpu, a(0), next);
      return next;
    },
  };
}
