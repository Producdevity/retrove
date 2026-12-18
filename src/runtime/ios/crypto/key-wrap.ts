import type { GuestArguments } from "../objc/host";
import { Aes } from "./ciphers/aes";
import { CryptoStatus } from "./status";

type Import = (args: GuestArguments) => number;
const HALF_BLOCK = 8;
const BLOCK_BYTES = 16;
const MIN_KEY_BYTES = 16;
const KekBytes = { AES128: 16, AES192: 24, AES256: 32 } as const;
const KEK_BYTES: ReadonlySet<number> = new Set(Object.values(KekBytes));
const WORD_BITS = 32;
const IV_BYTE = 0xa6;
const ROUNDS = 6;
/** The default initial value of RFC 3394. */
export const RFC3394_IV = new Uint8Array(HALF_BLOCK).fill(IV_BYTE);
const Wrap = {
  Algorithm: 0,
  IV: 1,
  IVLength: 2,
  KEK: 3,
  KEKLength: 4,
  Input: 5,
  InputLength: 6,
  Output: 7,
  OutputLength: 8,
} as const;
const Size = { Algorithm: 0, Length: 1 } as const;
const BYTE_MASK = 0xff;
const BYTE_BITS = 8;

function xorCounter(block: Uint8Array, counter: number): void {
  for (let i = 0; i < HALF_BLOCK; i++) {
    const shift = BYTE_BITS * (HALF_BLOCK - 1 - i);
    block[i] = (block[i] ?? 0) ^ (shift < WORD_BITS ? (counter >>> shift) & BYTE_MASK : 0);
  }
}

export function wrapKey(kek: Uint8Array, iv: Uint8Array, plain: Uint8Array): Uint8Array {
  const cipher = new Aes(kek),
    count = plain.length / HALF_BLOCK,
    result = new Uint8Array(plain.length + HALF_BLOCK);
  result.set(iv);
  result.set(plain, HALF_BLOCK);
  const block = new Uint8Array(BLOCK_BYTES);
  for (let round = 0; round < ROUNDS; round++)
    for (let i = 1; i <= count; i++) {
      block.set(result.subarray(0, HALF_BLOCK));
      block.set(result.subarray(i * HALF_BLOCK, (i + 1) * HALF_BLOCK), HALF_BLOCK);
      cipher.encryptBlock(block);
      xorCounter(block, count * round + i);
      result.set(block.subarray(0, HALF_BLOCK));
      result.set(block.subarray(HALF_BLOCK), i * HALF_BLOCK);
    }
  return result;
}

/** Returns undefined when the integrity check value does not match. */
export function unwrapKey(
  kek: Uint8Array,
  iv: Uint8Array,
  wrapped: Uint8Array,
): Uint8Array | undefined {
  const cipher = new Aes(kek),
    count = wrapped.length / HALF_BLOCK - 1,
    work = wrapped.slice();
  const block = new Uint8Array(BLOCK_BYTES);
  for (let round = ROUNDS - 1; round >= 0; round--)
    for (let i = count; i >= 1; i--) {
      block.set(work.subarray(0, HALF_BLOCK));
      xorCounter(block, count * round + i);
      block.set(work.subarray(i * HALF_BLOCK, (i + 1) * HALF_BLOCK), HALF_BLOCK);
      cipher.decryptBlock(block);
      work.set(block.subarray(0, HALF_BLOCK));
      work.set(block.subarray(HALF_BLOCK), i * HALF_BLOCK);
    }
  return work.subarray(0, HALF_BLOCK).every((byte, i) => byte === iv[i])
    ? work.slice(HALF_BLOCK)
    : undefined;
}

interface Memory {
  read(pointer: number, bytes: number): Uint8Array;
  write(pointer: number, bytes: Uint8Array): void;
  readWord(pointer: number): number;
  writeWord(pointer: number, value: number): void;
}

/** CCSymmetricKeyWrap, CCSymmetricKeyUnwrap and the two size queries (RFC 3394 AES key wrap). */
export function keyWrapImports(memory: Memory): Record<string, Import> {
  function parameters(a: GuestArguments): { kek: Uint8Array; iv: Uint8Array } | undefined {
    const kekLength = a(Wrap.KEKLength),
      ivPointer = a(Wrap.IV);
    if (!a(Wrap.KEK) || !KEK_BYTES.has(kekLength)) return undefined;
    if (ivPointer && a(Wrap.IVLength) !== HALF_BLOCK) return undefined;
    return {
      kek: Uint8Array.from(memory.read(a(Wrap.KEK), kekLength)),
      iv: ivPointer ? Uint8Array.from(memory.read(ivPointer, HALF_BLOCK)) : RFC3394_IV,
    };
  }
  return {
    _CCSymmetricKeyWrap: (a) => {
      const setup = parameters(a),
        length = a(Wrap.InputLength),
        output = a(Wrap.Output),
        lengthPointer = a(Wrap.OutputLength);
      if (
        !setup ||
        !a(Wrap.Input) ||
        !output ||
        !lengthPointer ||
        length < MIN_KEY_BYTES ||
        length % HALF_BLOCK
      )
        return CryptoStatus.Parameter;
      if (memory.readWord(lengthPointer) < length + HALF_BLOCK) {
        memory.writeWord(lengthPointer, 0);
        return CryptoStatus.Parameter;
      }
      const wrapped = wrapKey(setup.kek, setup.iv, memory.read(a(Wrap.Input), length));
      memory.write(output, wrapped);
      memory.writeWord(lengthPointer, wrapped.length);
      return CryptoStatus.Success;
    },
    _CCSymmetricKeyUnwrap: (a) => {
      const setup = parameters(a),
        length = a(Wrap.InputLength),
        output = a(Wrap.Output),
        lengthPointer = a(Wrap.OutputLength);
      if (!setup || !a(Wrap.Input) || !output || !lengthPointer) return CryptoStatus.Parameter;
      if (length < MIN_KEY_BYTES + HALF_BLOCK || length % HALF_BLOCK) return CryptoStatus.Decode;
      if (memory.readWord(lengthPointer) < length - HALF_BLOCK) {
        memory.writeWord(lengthPointer, 0);
        return CryptoStatus.Parameter;
      }
      const raw = unwrapKey(setup.kek, setup.iv, memory.read(a(Wrap.Input), length));
      if (!raw) return CryptoStatus.Decode;
      memory.write(output, raw);
      memory.writeWord(lengthPointer, raw.length);
      return CryptoStatus.Success;
    },
    _CCSymmetricWrappedSize: (a) => a(Size.Length) + HALF_BLOCK,
    _CCSymmetricUnwrappedSize: (a) => Math.max(a(Size.Length) - HALF_BLOCK, 0),
  };
}
