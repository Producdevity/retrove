import type { GuestArguments } from "../objc/host";
import { createCryptor, modeFor, Option } from "./ciphers/cryptor";
import { CryptoStatus } from "./status";

export { CryptoStatus };
const Argument = {
  Operation: 0,
  Algorithm: 1,
  Options: 2,
  Key: 3,
  KeyLength: 4,
  IV: 5,
  Input: 6,
  InputLength: 7,
  Output: 8,
  Capacity: 9,
  Moved: 10,
} as const;
const MAX_CRYPTO_BYTES = 268_435_456;
interface CryptoHost {
  read(pointer: number, bytes: number): Uint8Array;
  write(pointer: number, bytes: Uint8Array): void;
  writeWord(pointer: number, value: number): void;
}

/** CCCrypt: one-shot create, update, final and release. */
export function crypt(host: CryptoHost) {
  return (args: GuestArguments): number => {
    const operation = args(Argument.Operation),
      algorithm = args(Argument.Algorithm),
      options = args(Argument.Options),
      keyPointer = args(Argument.Key),
      keyLength = args(Argument.KeyLength),
      ivPointer = args(Argument.IV),
      inputPointer = args(Argument.Input),
      length = args(Argument.InputLength),
      output = args(Argument.Output),
      capacity = args(Argument.Capacity),
      moved = args(Argument.Moved);
    if (!keyPointer || !output || (!inputPointer && length)) return CryptoStatus.Parameter;
    if (moved) host.writeWord(moved, 0);
    if (length > MAX_CRYPTO_BYTES) return CryptoStatus.Memory;
    const key = Uint8Array.from(host.read(keyPointer, keyLength));
    try {
      const cryptor = createCryptor({
        operation,
        mode: modeFor(algorithm, options),
        algorithm,
        padded: Boolean(options & Option.PKCS7),
        key,
        iv: (bytes) => (ivPointer ? Uint8Array.from(host.read(ivPointer, bytes)) : undefined),
      });
      if (typeof cryptor === "number") return cryptor;
      const required = cryptor.transform.outputLength(length, true);
      if (capacity < required) {
        if (moved) host.writeWord(moved, required);
        return CryptoStatus.BufferTooSmall;
      }
      const body = cryptor.transform.update(
        Uint8Array.from(length ? host.read(inputPointer, length) : []),
      );
      const closing = cryptor.transform.peekFinal();
      if (closing.status) return closing.status;
      const result = new Uint8Array(body.length + closing.output.length);
      result.set(body);
      result.set(closing.output, body.length);
      host.write(output, result);
      if (moved) host.writeWord(moved, result.length);
      return CryptoStatus.Success;
    } finally {
      key.fill(0);
    }
  };
}
