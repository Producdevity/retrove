import { sha1 } from "../../../../web/vendor/noble-hashes/legacy.js";
import type { Hasher } from "../../../../web/vendor/noble-hashes/hash";
import { sha224, sha256, sha384, sha512 } from "../../../../web/vendor/noble-hashes/sha2.js";
import type { GuestArguments } from "../objc/host";
import { CryptoStatus } from "./status";

type Import = (args: GuestArguments) => number;
export const PBKDF2 = 2;
const PrfCode = { Sha1: 1, Sha224: 2, Sha256: 3, Sha384: 4, Sha512: 5 } as const;
const Prf = new Map<number, Hasher>([
  [PrfCode.Sha1, sha1],
  [PrfCode.Sha224, sha224],
  [PrfCode.Sha256, sha256],
  [PrfCode.Sha384, sha384],
  [PrfCode.Sha512, sha512],
]);
const INNER_PAD = 0x36;
const OUTER_PAD = 0x5c;
const COUNTER_BYTES = 4;
const MIN_ROUNDS = 10_000;
const MAX_SALT_BYTES = 132;
const PROBE_ROUNDS = 2_000;
const UINT_MAX = 0xffff_ffff;
const Derive = {
  Algorithm: 0,
  Password: 1,
  PasswordLength: 2,
  Salt: 3,
  SaltLength: 4,
  Prf: 5,
  Rounds: 6,
  Output: 7,
  OutputLength: 8,
} as const;
const Calibrate = {
  Algorithm: 0,
  PasswordLength: 1,
  SaltLength: 2,
  Prf: 3,
  OutputLength: 4,
  Milliseconds: 5,
} as const;

/** PBKDF2 over HMAC with a hash from the vendored set. */
export function pbkdf2(
  hasher: Hasher,
  password: Uint8Array,
  salt: Uint8Array,
  rounds: number,
  length: number,
): Uint8Array {
  const pad = new Uint8Array(hasher.blockLen);
  pad.set(password.length > pad.length ? hasher.create().update(password).digest() : password);
  const keyed = (mask: number) =>
    hasher.create().update(Uint8Array.from(pad, (byte) => byte ^ mask));
  const inner = keyed(INNER_PAD),
    outer = keyed(OUTER_PAD);
  const mac = (data: Uint8Array) =>
    outer.clone().update(inner.clone().update(data).digest()).digest();
  const output = new Uint8Array(length);
  for (let block = 1, offset = 0; offset < length; block++, offset += hasher.outputLen) {
    const seed = new Uint8Array(salt.length + COUNTER_BYTES);
    seed.set(salt);
    new DataView(seed.buffer).setUint32(salt.length, block);
    let word = mac(seed);
    const total = word.slice();
    for (let round = 1; round < rounds; round++) {
      word = mac(word);
      for (let i = 0; i < total.length; i++) total[i] = (total[i] ?? 0) ^ (word[i] ?? 0);
    }
    output.set(total.subarray(0, Math.min(total.length, length - offset)), offset);
  }
  return output;
}

interface Memory {
  read(pointer: number, bytes: number): Uint8Array;
  write(pointer: number, bytes: Uint8Array): void;
}

/** CCKeyDerivationPBKDF and CCCalibratePBKDF; calibration times this runtime's own PBKDF2. */
export function keyDerivationImports(
  memory: Memory,
  now: () => number = () => performance.now(),
): Record<string, Import> {
  return {
    _CCKeyDerivationPBKDF: (a) => {
      const hasher = Prf.get(a(Derive.Prf)),
        password = a(Derive.Password),
        salt = a(Derive.Salt),
        output = a(Derive.Output),
        rounds = a(Derive.Rounds),
        length = a(Derive.OutputLength);
      if (
        a(Derive.Algorithm) !== PBKDF2 ||
        !hasher ||
        !password ||
        !output ||
        (!salt && a(Derive.SaltLength)) ||
        !rounds ||
        !length
      )
        return CryptoStatus.Parameter;
      const saltBytes = salt ? memory.read(salt, a(Derive.SaltLength)) : new Uint8Array(0);
      memory.write(
        output,
        pbkdf2(hasher, memory.read(password, a(Derive.PasswordLength)), saltBytes, rounds, length),
      );
      return CryptoStatus.Success;
    },
    _CCCalibratePBKDF: (a) => {
      const hasher = Prf.get(a(Calibrate.Prf)),
        length = a(Calibrate.OutputLength);
      if (
        a(Calibrate.Algorithm) !== PBKDF2 ||
        !hasher ||
        !length ||
        a(Calibrate.SaltLength) > MAX_SALT_BYTES
      )
        return UINT_MAX;
      const start = now();
      pbkdf2(
        hasher,
        new Uint8Array(a(Calibrate.PasswordLength)),
        new Uint8Array(a(Calibrate.SaltLength)),
        PROBE_ROUNDS,
        length,
      );
      const rate = PROBE_ROUNDS / Math.max(now() - start, Number.EPSILON);
      const rounds = Math.floor(rate * a(Calibrate.Milliseconds));
      return Math.min(Math.max(rounds, MIN_ROUNDS), UINT_MAX - 1);
    },
  };
}
