import type { GuestArguments } from "../objc/host";
import { crypt } from "./crypt";
import { cryptorImports } from "./cryptor-imports";
import { digestContextImports } from "./digest-imports";
import { hmacMemory } from "./hmac-memory";
import { keyDerivationImports } from "./key-derivation";
import { keyWrapImports } from "./key-wrap";
import { singleShotDigests } from "./single-shot";
import { md2 } from "./digests/md2";
import { md4 } from "./digests/md4";
import { read32, write32, type GuestMemory, type Heap } from "../../memory/guest-memory";
import { md5, sha1 } from "../../../../web/vendor/noble-hashes/legacy.js";
import { sha224, sha256, sha384, sha512 } from "../../../../web/vendor/noble-hashes/sha2.js";

const hashes = { md2, md4, md5, sha1, sha224, sha256, sha384, sha512 };
const Argument = { First: 0, Second: 1, Third: 2, Fourth: 3, Fifth: 4, Sixth: 5 } as const;

export function commonCrypto(
  cpu: GuestMemory,
  heap: Pick<Heap, "alloc" | "free">,
): Record<string, (a: GuestArguments) => number | void> {
  const { feed, initialize, store, read, finish } = hmacMemory(cpu);
  const memory = {
    read: (pointer: number, bytes: number) => cpu.read(pointer, bytes),
    write: (pointer: number, bytes: Uint8Array) => cpu.write(pointer, bytes),
  };
  const word = {
    readWord: (pointer: number) => read32(cpu, pointer),
    writeWord: (pointer: number, value: number) => write32(cpu, pointer, value),
  };
  return {
    ...singleShotDigests({
      ...memory,
      allocate: (bytes) => heap.alloc(bytes),
      create: (name) => hashes[name].create(),
    }),
    ...digestContextImports(memory),
    ...cryptorImports({
      ...memory,
      ...word,
      allocate: (bytes) => heap.alloc(bytes),
      free: (p) => heap.free(p),
    }),
    ...keyDerivationImports(memory),
    ...keyWrapImports({ ...memory, ...word }),
    _CCCrypt: crypt({ ...memory, writeWord: word.writeWord }),
    _CCHmac: (a) => {
      const state = initialize(a(Argument.First), a(Argument.Second), a(Argument.Third));
      feed(state.inner, a(Argument.Fourth), a(Argument.Fifth));
      finish(state, a(Argument.Sixth));
    },
    _CCHmacInit: (a) =>
      store(
        a(Argument.First),
        initialize(a(Argument.Second), a(Argument.Third), a(Argument.Fourth)),
      ),
    _CCHmacUpdate: (a) => {
      const state = read(a(Argument.First));
      feed(state.inner, a(Argument.Second), a(Argument.Third));
      store(a(Argument.First), state);
    },
    _CCHmacFinal: (a) => finish(read(a(Argument.First)), a(Argument.Second)),
  };
}
