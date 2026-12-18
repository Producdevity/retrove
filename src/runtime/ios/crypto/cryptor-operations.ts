import type { GuestArguments } from "../objc/host";
import type { CryptorHost, Entry } from "./cryptor-imports";
import { CryptoStatus } from "./status";

type Import = (args: GuestArguments) => number;
const Process = { Reference: 0, Input: 1, Length: 2, Output: 3, Capacity: 4, Moved: 5 } as const;
const Close = { Reference: 0, Output: 1, Capacity: 2, Moved: 3 } as const;
const Size = { Reference: 0, Input: 1, Final: 2 } as const;
const Reset = { Reference: 0, IV: 1 } as const;

/** CCCryptorUpdate, Final, GetOutputLength and Reset over live cryptors. */
export function cryptorOperations(
  host: Pick<CryptorHost, "read" | "write" | "writeWord">,
  live: ReadonlyMap<number, Entry>,
): Record<string, Import> {
  const update: Import = (a) => {
    const cryptor = live.get(a(Process.Reference))?.cryptor,
      length = a(Process.Length),
      moved = a(Process.Moved);
    if (!cryptor || (length && !a(Process.Input))) return CryptoStatus.Parameter;
    const produced = cryptor.transform.updateLength(length);
    if (moved) host.writeWord(moved, 0);
    if (a(Process.Capacity) < produced) {
      if (moved) host.writeWord(moved, produced);
      return CryptoStatus.BufferTooSmall;
    }
    if (produced && !a(Process.Output)) return CryptoStatus.Parameter;
    const output = cryptor.transform.update(
      Uint8Array.from(length ? host.read(a(Process.Input), length) : []),
    );
    if (output.length) host.write(a(Process.Output), output);
    if (moved) host.writeWord(moved, output.length);
    return CryptoStatus.Success;
  };

  const finish: Import = (a) => {
    const cryptor = live.get(a(Close.Reference))?.cryptor,
      moved = a(Close.Moved);
    if (!cryptor) return CryptoStatus.Parameter;
    if (moved) host.writeWord(moved, 0);
    const closing = cryptor.transform.peekFinal();
    if (closing.status) return closing.status;
    if (a(Close.Capacity) < closing.output.length) {
      if (moved) host.writeWord(moved, closing.output.length);
      return CryptoStatus.BufferTooSmall;
    }
    if (closing.output.length) host.write(a(Close.Output), closing.output);
    if (moved) host.writeWord(moved, closing.output.length);
    cryptor.transform.settle();
    return CryptoStatus.Success;
  };

  const outputLength: Import = (a) =>
    live
      .get(a(Size.Reference))
      ?.cryptor.transform.outputLength(a(Size.Input), Boolean(a(Size.Final))) ?? 0;

  const reset: Import = (a) => {
    const cryptor = live.get(a(Reset.Reference))?.cryptor,
      iv = a(Reset.IV);
    if (!cryptor) return CryptoStatus.Parameter;
    const start = new Uint8Array(cryptor.blockBytes);
    if (iv) start.set(host.read(iv, cryptor.blockBytes));
    cryptor.transform.reset(start);
    return CryptoStatus.Success;
  };

  return {
    _CCCryptorUpdate: update,
    _CCCryptorFinal: finish,
    _CCCryptorGetOutputLength: outputLength,
    _CCCryptorReset: reset,
  };
}
