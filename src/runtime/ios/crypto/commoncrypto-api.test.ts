import { expect, test } from "vite-plus/test";
import { createCipheriv, createHash, pbkdf2Sync } from "node:crypto";
import { commonCrypto } from "./commoncrypto";
import { commonCryptoData } from "./data";
import { keyDerivationImports } from "./key-derivation";
import { CryptoStatus } from "./status";

const PAGE = 0x20000;
const SCRATCH = 0x8000;

function fixture() {
  const memory = new Uint8Array(PAGE),
    view = new DataView(memory.buffer);
  let next = 0x10000;
  const freed: number[] = [];
  const cpu = {
    read: (pointer: number, length: number) => memory.slice(pointer, pointer + length),
    write: (pointer: number, bytes: Uint8Array) => memory.set(bytes, pointer),
  };
  const api = commonCrypto(cpu, {
    alloc: (bytes: number) => {
      const address = next;
      next += bytes;
      return address;
    },
    free: (pointer: number) => void freed.push(pointer),
  });
  return {
    memory,
    view,
    freed,
    call: (name: string, ...args: number[]) => api[name]?.((index) => args[index] ?? 0),
    put: (address: number, bytes: Uint8Array) => memory.set(bytes, address),
    get: (address: number, length: number) => Buffer.from(memory.slice(address, address + length)),
  };
}

const text = (value: string) => new TextEncoder().encode(value);

test("MD2 and MD4 one-shot digests match their published vectors", () => {
  const x = fixture();
  x.put(SCRATCH, text("abc"));
  x.call("_CC_MD2", SCRATCH, 3, 0x400);
  expect(x.get(0x400, 16).toString("hex")).toBe("da853b0d3f88d99b30283a69e6ded6bb");
  x.call("_CC_MD4", SCRATCH, 3, 0x400);
  expect(x.get(0x400, 16).toString("hex")).toBe("a448017aaf21d8525fc10ae87aa6729d");
  x.call("_CC_MD2", SCRATCH, 0, 0x400);
  expect(x.get(0x400, 16).toString("hex")).toBe("8350e5a3e24c153df2275c9f80692773");
  x.call("_CC_MD4", SCRATCH, 0, 0x400);
  expect(x.get(0x400, 16).toString("hex")).toBe("31d6cfe0d16ae931b73c59d7e0c089c0");
});

test("incremental digests resume from the guest context, including a copied one", () => {
  const sizes: Record<string, number> = {
    MD2: 148,
    MD4: 92,
    MD5: 92,
    SHA1: 96,
    SHA224: 104,
    SHA256: 104,
    SHA384: 208,
    SHA512: 208,
  };
  const payload = Buffer.from(Array.from({ length: 70_011 }, (_, i) => i * 31));
  for (const [name, size] of Object.entries(sizes)) {
    const x = fixture(),
      context = 0x200,
      copy = 0x800,
      split = 1000;
    x.put(SCRATCH, payload);
    expect(x.call(`_CC_${name}_Init`, context)).toBe(1);
    expect(x.call(`_CC_${name}_Update`, context, SCRATCH, split)).toBe(1);
    x.memory.copyWithin(copy, context, context + size);
    expect(x.call(`_CC_${name}_Update`, context, SCRATCH + split, payload.length - split)).toBe(1);
    expect(x.call(`_CC_${name}_Final`, 0x1000, context)).toBe(1);
    x.call(`_CC_${name}`, SCRATCH, payload.length, 0x2000);
    const whole = x.get(0x2000, 16);
    expect(x.get(0x1000, 16), name).toEqual(whole);
    x.call(`_CC_${name}_Final`, 0x1800, copy);
    const prefix = Buffer.from(payload.subarray(0, split));
    x.put(0x1c000, prefix);
    x.call(`_CC_${name}`, 0x1c000, split, 0x2000);
    expect(x.get(0x1800, 16), name).toEqual(x.get(0x2000, 16));
  }
});

test("digest contexts keep the CommonDigest.h layout", () => {
  const x = fixture();
  x.put(SCRATCH, text("0123456789"));
  x.call("_CC_MD5_Init", 0x200);
  x.call("_CC_MD5_Update", 0x200, SCRATCH, 10);
  expect(x.view.getUint32(0x200 + 16, true)).toBe(80);
  expect(x.view.getUint32(0x200 + 88, true)).toBe(10);
  expect(x.get(0x200 + 24, 10).toString()).toBe("0123456789");
  x.call("_CC_SHA1_Init", 0x300);
  expect(x.view.getUint32(0x300, true)).toBe(0x67452301);
  x.call("_CC_SHA256_Init", 0x400);
  x.call("_CC_SHA256_Update", 0x400, SCRATCH, 10);
  expect(x.view.getUint32(0x400, true)).toBe(10);
  expect(x.view.getUint32(0x400 + 8, true)).toBe(0x6a09e667);
  for (const [name, algorithm] of [
    ["SHA1", "sha1"],
    ["SHA224", "sha224"],
    ["SHA384", "sha384"],
  ] as const) {
    x.call(`_CC_${name}_Init`, 0x600);
    x.call(`_CC_${name}_Update`, 0x600, SCRATCH, 10);
    x.call(`_CC_${name}_Final`, 0x900, 0x600);
    expect(x.get(0x900, 20), name).toEqual(
      createHash(algorithm).update("0123456789").digest().subarray(0, 20),
    );
  }
});

test("a cryptor streams AES-CBC with padding and reports sizes and errors", () => {
  const x = fixture(),
    key = Buffer.alloc(16, 3),
    iv = Buffer.alloc(16, 7),
    plain = Buffer.from("a message that spans several blocks!");
  x.put(0x100, key);
  x.put(0x200, iv);
  x.put(0x300, plain);
  expect(x.call("_CCCryptorCreate", 0, 0, 1, 0x100, 16, 0x200, 0x40)).toBe(0);
  const reference = x.view.getUint32(0x40, true);
  expect(x.call("_CCCryptorGetOutputLength", reference, plain.length, 1)).toBe(48);
  expect(x.call("_CCCryptorUpdate", reference, 0x300, 20, 0x1000, 8, 0x44)).toBe(
    CryptoStatus.BufferTooSmall,
  );
  expect(x.view.getUint32(0x44, true)).toBe(16);
  expect(x.call("_CCCryptorUpdate", reference, 0x300, 20, 0x1000, 16, 0x44)).toBe(0);
  expect(x.view.getUint32(0x44, true)).toBe(16);
  expect(
    x.call("_CCCryptorUpdate", reference, 0x300 + 20, plain.length - 20, 0x1010, 64, 0x44),
  ).toBe(0);
  const moved = x.view.getUint32(0x44, true);
  expect(x.call("_CCCryptorFinal", reference, 0x1010 + moved, 64, 0x48)).toBe(0);
  const total = 16 + moved + x.view.getUint32(0x48, true);
  const expected = createCipheriv("aes-128-cbc", key, iv);
  const sealed = Buffer.concat([expected.update(plain), expected.final()]);
  expect(x.get(0x1000, total)).toEqual(sealed);
  expect(x.call("_CCCryptorRelease", reference)).toBe(0);
  expect(x.freed).toEqual([reference]);
  expect(x.call("_CCCryptorRelease", reference)).toBe(CryptoStatus.Parameter);
});

test("cryptor reset restarts counter mode and from-data keeps the guest buffer", () => {
  const x = fixture();
  x.put(0x100, Buffer.alloc(16, 5));
  x.put(0x200, Buffer.alloc(16, 1));
  x.put(0x300, text("sixteen byte msg"));
  const counter = 4;
  expect(
    x.call("_CCCryptorCreateWithMode", 0, counter, 0, 0, 0x200, 0x100, 16, 0, 0, 0, 0, 0x40),
  ).toBe(0);
  const reference = x.view.getUint32(0x40, true);
  x.call("_CCCryptorUpdate", reference, 0x300, 16, 0x1000, 16, 0x44);
  x.call("_CCCryptorUpdate", reference, 0x300, 16, 0x1100, 16, 0x44);
  expect(x.get(0x1000, 16)).not.toEqual(x.get(0x1100, 16));
  expect(x.call("_CCCryptorReset", reference, 0x200)).toBe(0);
  x.call("_CCCryptorUpdate", reference, 0x300, 16, 0x1200, 16, 0x44);
  expect(x.get(0x1200, 16)).toEqual(x.get(0x1000, 16));
  const storage = 0x4000;
  x.put(0x500, Buffer.from("Key"));
  x.put(0x600, text("Plaintext"));
  const rc4 = 4;
  expect(
    x.call("_CCCryptorCreateFromData", 0, rc4, 0, 0x500, 3, 0, storage, 1072, 0x40, 0x4c),
  ).toBe(0);
  expect(x.view.getUint32(0x40, true)).toBe(storage);
  expect(x.view.getUint32(0x4c, true)).toBe(1072);
  x.call("_CCCryptorUpdate", storage, 0x600, 9, 0x1300, 9, 0x44);
  expect(x.get(0x1300, 9).toString("hex")).toBe("bbf316e8d940af0ad3");
  expect(x.call("_CCCryptorCreateFromData", 0, rc4, 0, 0x500, 3, 0, storage, 10, 0x40, 0x4c)).toBe(
    CryptoStatus.BufferTooSmall,
  );
  expect(x.call("_CCCryptorRelease", storage)).toBe(0);
  expect(x.freed).toEqual([]);
});

test("PBKDF2 matches node for every pseudo-random function and validates its arguments", () => {
  const x = fixture();
  x.put(0x100, text("password"));
  x.put(0x200, text("salt"));
  const hashes = ["sha1", "sha224", "sha256", "sha384", "sha512"];
  hashes.forEach((hash, index) => {
    expect(
      x.call("_CCKeyDerivationPBKDF", 2, 0x100, 8, 0x200, 4, index + 1, 1000, 0x1000, 40),
    ).toBe(0);
    expect(x.get(0x1000, 40), hash).toEqual(pbkdf2Sync("password", "salt", 1000, 40, hash));
  });
  const call = (algorithm: number, prf: number, rounds: number, length: number, password = 0x100) =>
    x.call("_CCKeyDerivationPBKDF", algorithm, password, 8, 0x200, 4, prf, rounds, 0x1000, length);
  expect(call(1, 1, 1000, 10)).toBe(CryptoStatus.Parameter);
  expect(call(2, 9, 1000, 10)).toBe(CryptoStatus.Parameter);
  expect(call(2, 1, 0, 10)).toBe(CryptoStatus.Parameter);
  expect(call(2, 1, 1, 0)).toBe(CryptoStatus.Parameter);
  expect(call(2, 1, 1, 10, 0)).toBe(CryptoStatus.Parameter);
});

test("PBKDF2 calibration scales with the measured speed and rejects bad arguments", () => {
  const clock = { time: 0 };
  const api = keyDerivationImports(
    { read: () => new Uint8Array(0), write: () => undefined },
    () => {
      clock.time += 4;
      return clock.time;
    },
  );
  const calibrate = (...args: number[]) => api._CCCalibratePBKDF?.((index) => args[index] ?? 0);
  expect(calibrate(2, 8, 16, 3, 32, 100)).toBe(50_000);
  expect(calibrate(2, 8, 16, 3, 32, 1)).toBe(10_000);
  expect(calibrate(2, 8, 133, 3, 32, 100)).toBe(0xffffffff);
  expect(calibrate(2, 8, 16, 9, 32, 100)).toBe(0xffffffff);
  expect(calibrate(2, 8, 16, 3, 0, 100)).toBe(0xffffffff);
});

test("RFC 3394 key wrap round-trips and rejects tampering", () => {
  const x = fixture();
  x.put(0x100, Buffer.from("000102030405060708090a0b0c0d0e0f", "hex"));
  x.put(0x200, Buffer.from("00112233445566778899aabbccddeeff", "hex"));
  x.view.setUint32(0x40, 64, true);
  expect(x.call("_CCSymmetricKeyWrap", 0, 0, 0, 0x100, 16, 0x200, 16, 0x300, 0x40)).toBe(0);
  expect(x.view.getUint32(0x40, true)).toBe(24);
  expect(x.get(0x300, 24).toString("hex")).toBe("1fa68b0a8112b447aef34bd8fb5a7b829d3e862371d2cfe5");
  x.view.setUint32(0x44, 64, true);
  expect(x.call("_CCSymmetricKeyUnwrap", 0, 0, 0, 0x100, 16, 0x300, 24, 0x400, 0x44)).toBe(0);
  expect(x.view.getUint32(0x44, true)).toBe(16);
  expect(x.get(0x400, 16)).toEqual(x.get(0x200, 16));
  x.memory[0x305] = (x.memory[0x305] ?? 0) ^ 1;
  x.view.setUint32(0x44, 64, true);
  expect(x.call("_CCSymmetricKeyUnwrap", 0, 0, 0, 0x100, 16, 0x300, 24, 0x400, 0x44)).toBe(
    CryptoStatus.Decode,
  );
  x.view.setUint32(0x40, 8, true);
  expect(x.call("_CCSymmetricKeyWrap", 0, 0, 0, 0x100, 16, 0x200, 16, 0x300, 0x40)).toBe(
    CryptoStatus.Parameter,
  );
  expect(x.call("_CCSymmetricKeyWrap", 0, 0, 0, 0x100, 15, 0x200, 16, 0x300, 0x40)).toBe(
    CryptoStatus.Parameter,
  );
  expect(x.call("_CCSymmetricWrappedSize", 0, 16)).toBe(24);
  expect(x.call("_CCSymmetricUnwrappedSize", 0, 24)).toBe(16);
  expect(x.call("_CCSymmetricUnwrappedSize", 0, 4)).toBe(0);
});

test("the default key wrap initial value is exported as guest data", () => {
  const x = fixture();
  const data = commonCryptoData(
    { read: (p, n) => x.memory.slice(p, p + n), write: (p, b) => x.memory.set(b, p) },
    { zero: (bytes: number) => ((x.memory[0] = 0), 0x100 + bytes * 0x100) },
  );
  expect(data.has("_CCrfc3394_iv")).toBe(true);
  expect(data.has("_CCrfc3394_ivLen")).toBe(true);
});
