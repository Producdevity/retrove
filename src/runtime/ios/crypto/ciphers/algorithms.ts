import { Aes } from "./aes";
import { Blowfish } from "./blowfish";
import type { BlockCipher, StreamCipher } from "./bytes";
import { Cast } from "./cast";
import { Des, TripleDes } from "./des";
import { Rc4 } from "./rc4";

export const Algorithm = {
  AES: 0,
  DES: 1,
  TripleDES: 2,
  CAST: 3,
  RC4: 4,
  RC2: 5,
  Blowfish: 6,
} as const;

const AES_BLOCK = 16;
const DES_BLOCK = 8;
const KeyBytes = {
  AES128: 16,
  AES192: 24,
  AES256: 32,
  DES: 8,
  TripleDES: 24,
  MinCast: 5,
  MaxCast: 16,
  MinRc4: 1,
  MaxRc4: 512,
  MinBlowfish: 8,
  MaxBlowfish: 56,
} as const;
/** Minimum context sizes from CommonCryptor.h; Blowfish is the size of its subkeys and boxes. */
const ContextBytes = {
  AES: 404,
  DES: 240,
  TripleDES: 496,
  CAST: 240,
  RC4: 1072,
  Blowfish: 4168,
} as const;

export interface BlockAlgorithm {
  readonly kind: "block";
  readonly blockBytes: number;
  readonly contextBytes: number;
  accepts(keyBytes: number): boolean;
  create(key: Uint8Array): BlockCipher;
}
export interface StreamAlgorithm {
  readonly kind: "stream";
  readonly contextBytes: number;
  accepts(keyBytes: number): boolean;
  create(key: Uint8Array): StreamCipher;
}
export type AlgorithmSpec = BlockAlgorithm | StreamAlgorithm;

const range = (low: number, high: number) => (length: number) => length >= low && length <= high;

const specs = new Map<number, AlgorithmSpec>([
  [
    Algorithm.AES,
    {
      kind: "block",
      blockBytes: AES_BLOCK,
      contextBytes: ContextBytes.AES,
      accepts: (length) =>
        length === KeyBytes.AES128 || length === KeyBytes.AES192 || length === KeyBytes.AES256,
      create: (key) => new Aes(key),
    },
  ],
  [
    Algorithm.DES,
    {
      kind: "block",
      blockBytes: DES_BLOCK,
      contextBytes: ContextBytes.DES,
      accepts: (length) => length === KeyBytes.DES,
      create: (key) => new Des(key),
    },
  ],
  [
    Algorithm.TripleDES,
    {
      kind: "block",
      blockBytes: DES_BLOCK,
      contextBytes: ContextBytes.TripleDES,
      accepts: (length) => length === KeyBytes.TripleDES,
      create: (key) => new TripleDes(key),
    },
  ],
  [
    Algorithm.CAST,
    {
      kind: "block",
      blockBytes: DES_BLOCK,
      contextBytes: ContextBytes.CAST,
      accepts: range(KeyBytes.MinCast, KeyBytes.MaxCast),
      create: (key) => new Cast(key),
    },
  ],
  [
    Algorithm.Blowfish,
    {
      kind: "block",
      blockBytes: DES_BLOCK,
      contextBytes: ContextBytes.Blowfish,
      accepts: range(KeyBytes.MinBlowfish, KeyBytes.MaxBlowfish),
      create: (key) => new Blowfish(key),
    },
  ],
  [
    Algorithm.RC4,
    {
      kind: "stream",
      contextBytes: ContextBytes.RC4,
      accepts: range(KeyBytes.MinRc4, KeyBytes.MaxRc4),
      create: (key) => new Rc4(key),
    },
  ],
]);

export function algorithmSpec(algorithm: number): AlgorithmSpec | undefined {
  return specs.get(algorithm);
}
