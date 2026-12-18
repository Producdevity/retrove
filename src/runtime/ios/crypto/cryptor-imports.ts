import type { GuestArguments } from "../objc/host";
import { createCryptor, modeFor, Option, type Cryptor } from "./ciphers/cryptor";
import { cryptorOperations } from "./cryptor-operations";
import { CryptoStatus } from "./status";

type Import = (args: GuestArguments) => number;
const REFERENCE_BYTES = 16;
const Padding = { None: 0, PKCS7: 1 } as const;
const Create = {
  Operation: 0,
  Algorithm: 1,
  Options: 2,
  Key: 3,
  KeyLength: 4,
  IV: 5,
  Reference: 6,
} as const;
const FromData = { Data: 6, DataLength: 7, Reference: 8, Used: 9 } as const;
const WithMode = {
  Operation: 0,
  Mode: 1,
  Algorithm: 2,
  Padding: 3,
  IV: 4,
  Key: 5,
  KeyLength: 6,
  Reference: 11,
} as const;
const Release = { Reference: 0 } as const;
const MAX_KEY_BYTES = 512;

export interface CryptorHost {
  read(pointer: number, bytes: number): Uint8Array;
  write(pointer: number, bytes: Uint8Array): void;
  writeWord(pointer: number, value: number): void;
  allocate(bytes: number): number;
  free(pointer: number): void;
}

export interface Entry {
  readonly cryptor: Cryptor;
  /** Bytes of caller-supplied storage that release clears; zero when the runtime allocated it. */
  readonly borrowed: number;
}

interface Parameters {
  readonly operation: number;
  readonly mode: number;
  readonly algorithm: number;
  readonly padded: boolean;
  readonly key: number;
  readonly keyLength: number;
  readonly iv: number;
}

function build(host: CryptorHost, parameters: Parameters): Cryptor | number {
  const { operation, mode, algorithm, padded, key: keyPointer, keyLength, iv } = parameters;
  if (!keyPointer || keyLength > MAX_KEY_BYTES) return CryptoStatus.Parameter;
  const key = Uint8Array.from(host.read(keyPointer, keyLength));
  try {
    return createCryptor({
      operation,
      mode,
      algorithm,
      padded,
      key,
      iv: (bytes) => (iv ? Uint8Array.from(host.read(iv, bytes)) : undefined),
    });
  } finally {
    key.fill(0);
  }
}

/** CCCryptor create, update, final, reset and release over the references the guest holds. */
export function cryptorImports(host: CryptorHost): Record<string, Import> {
  const live = new Map<number, Entry>();

  function fromOptions(a: GuestArguments): Parameters {
    const options = a(Create.Options);
    return {
      operation: a(Create.Operation),
      mode: modeFor(a(Create.Algorithm), options),
      algorithm: a(Create.Algorithm),
      padded: Boolean(options & Option.PKCS7),
      key: a(Create.Key),
      keyLength: a(Create.KeyLength),
      iv: a(Create.IV),
    };
  }

  function register(parameters: Parameters, reference: number): number {
    if (!reference) return CryptoStatus.Parameter;
    const cryptor = build(host, parameters);
    if (typeof cryptor === "number") return cryptor;
    const address = host.allocate(REFERENCE_BYTES);
    if (!address) return CryptoStatus.Memory;
    live.set(address, { cryptor, borrowed: 0 });
    host.writeWord(reference, address);
    return CryptoStatus.Success;
  }

  const create: Import = (a) => register(fromOptions(a), a(Create.Reference));

  const createWithMode: Import = (a) => {
    const padding = a(WithMode.Padding);
    if (padding !== Padding.None && padding !== Padding.PKCS7) return CryptoStatus.Parameter;
    return register(
      {
        operation: a(WithMode.Operation),
        mode: a(WithMode.Mode),
        algorithm: a(WithMode.Algorithm),
        padded: padding === Padding.PKCS7,
        key: a(WithMode.Key),
        keyLength: a(WithMode.KeyLength),
        iv: a(WithMode.IV),
      },
      a(WithMode.Reference),
    );
  };

  const createFromData: Import = (a) => {
    const reference = a(FromData.Reference),
      data = a(FromData.Data),
      used = a(FromData.Used);
    if (!reference || !data) return CryptoStatus.Parameter;
    const cryptor = build(host, fromOptions(a));
    if (typeof cryptor === "number") return cryptor;
    const needed = cryptor.spec.contextBytes;
    if (used) host.writeWord(used, needed);
    if (a(FromData.DataLength) < needed) return CryptoStatus.BufferTooSmall;
    live.set(data, { cryptor, borrowed: needed });
    host.writeWord(reference, data);
    return CryptoStatus.Success;
  };

  const release: Import = (a) => {
    const reference = a(Release.Reference),
      entry = live.get(reference);
    if (!entry) return CryptoStatus.Parameter;
    live.delete(reference);
    if (entry.borrowed) host.write(reference, new Uint8Array(entry.borrowed));
    else host.free(reference);
    return CryptoStatus.Success;
  };

  return {
    ...cryptorOperations(host, live),
    _CCCryptorCreate: create,
    _CCCryptorCreateWithMode: createWithMode,
    _CCCryptorCreateFromData: createFromData,
    _CCCryptorRelease: release,
  };
}
