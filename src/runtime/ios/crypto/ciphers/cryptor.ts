import { CryptoStatus } from "../status";
import { Algorithm, algorithmSpec, type AlgorithmSpec } from "./algorithms";
import { BlockMode, BlockModes } from "./block-modes";
import { StreamCipherTransform, StreamMode, StreamModes } from "./stream-modes";
import type { Transform } from "./transform";

export const Operation = { Encrypt: 0, Decrypt: 1 } as const;
export const Mode = { ...BlockMode, ...StreamMode, RC4: 9 } as const;
export const Option = { PKCS7: 1, ECB: 2 } as const;

export interface CryptorRequest {
  readonly operation: number;
  readonly mode: number;
  readonly algorithm: number;
  readonly padded: boolean;
  readonly key: Uint8Array;
  /** Supplies the caller's initial value for a block of this size, if one was given. */
  readonly iv: (blockBytes: number) => Uint8Array | undefined;
}

export interface Cryptor {
  readonly spec: AlgorithmSpec;
  readonly transform: Transform;
  /** Zero for stream ciphers. */
  readonly blockBytes: number;
}

const MODES: ReadonlySet<number> = new Set([
  Mode.ECB,
  Mode.CBC,
  Mode.CFB,
  Mode.CTR,
  Mode.OFB,
  Mode.CFB8,
]);

/** The mode CCCryptorCreate derives from its options word. */
export function modeFor(algorithm: number, options: number): number {
  if (algorithm === Algorithm.RC4) return Mode.RC4;
  return options & Option.ECB ? Mode.ECB : Mode.CBC;
}

export function createCryptor(request: CryptorRequest): Cryptor | number {
  const { operation, mode, algorithm, padded, key, iv } = request;
  if (operation !== Operation.Encrypt && operation !== Operation.Decrypt)
    return CryptoStatus.Parameter;
  if (algorithm === Algorithm.RC2) return CryptoStatus.Unimplemented;
  const spec = algorithmSpec(algorithm);
  if (!spec || !spec.accepts(key.length)) return CryptoStatus.Parameter;
  if (spec.kind === "stream") {
    if (mode !== Mode.RC4) return CryptoStatus.Parameter;
    return { spec, transform: new StreamCipherTransform(() => spec.create(key)), blockBytes: 0 };
  }
  if (mode === Mode.RC4) return CryptoStatus.Parameter;
  if (!MODES.has(mode)) return CryptoStatus.Unimplemented;
  const cipher = spec.create(key),
    start = new Uint8Array(spec.blockBytes);
  const supplied = iv(spec.blockBytes);
  if (supplied) start.set(supplied.subarray(0, spec.blockBytes));
  const decrypt = operation === Operation.Decrypt;
  const transform =
    mode === Mode.ECB || mode === Mode.CBC
      ? new BlockModes(cipher, decrypt, mode, padded, start)
      : new StreamModes(cipher, decrypt, mode, start);
  return { spec, transform, blockBytes: spec.blockBytes };
}
