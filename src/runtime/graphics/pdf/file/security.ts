import { md5 as md5Hasher } from "../../../../../web/vendor/noble-hashes/legacy.js";
import { Aes } from "../../../ios/crypto/ciphers/aes";
import { BlockMode, BlockModes } from "../../../ios/crypto/ciphers/block-modes";
import { Rc4 } from "../../../ios/crypto/ciphers/rc4";
import { textBytes } from "./characters";
import { joined } from "./join";
import type { Fields } from "./objects";

const PADDING = Uint8Array.from(
  "28bf4e5e4e758a4164004e56fffa01082e2e00b6d0683e802f0ca9fe6453697a".match(/../gu) ?? [],
  (hex) => Number(`0x${hex}`),
);
const ROUNDS = 50;
const KEYED_PASSES = 19;
const BITS_PER_BYTE = 8;
const SHORT_KEY = 5;
const LONG_KEY = 16;
const AES_BLOCK = 16;
const NUMBER_BYTES = 3;
const GENERATION_BYTES = 2;
const WORD_BYTES = 4;
const Revision = { First: 2, Hashed: 3, Metadata: 4 } as const;
const Version = { Longer: 2, CryptFilters: 4 } as const;
const md5 = (bytes: Uint8Array) => md5Hasher.create().update(bytes).digest();
const AES_SALT = textBytes("sAlT");
const NO_BYTES = new Uint8Array(0);
/** Bits of /P, as masks. */
export const Permission = { Print: 4, Copy: 16 } as const;
export const ALL_PERMISSIONS = -4;

interface Parameters {
  readonly revision: number;
  readonly keyBytes: number;
  readonly owner: Uint8Array;
  readonly user: Uint8Array;
  readonly permissions: number;
  readonly id: Uint8Array;
  readonly metadata: boolean;
  readonly strings: Method;
  readonly streams: Method;
}
type Method = "none" | "rc4" | "aes";

const rc4 = (key: Uint8Array, bytes: Uint8Array) => new Rc4(key).process(bytes);
const padded = (password: Uint8Array) => joined([password, PADDING]).slice(0, PADDING.length);
const little = (value: number, count: number) =>
  Uint8Array.from({ length: count }, (_, index) => value >> (index * BITS_PER_BYTE));
const xored = (key: Uint8Array, value: number) => key.map((byte) => byte ^ value);
const same = (first: Uint8Array, second: Uint8Array, count: number) =>
  first.length >= count &&
  second.length >= count &&
  first.subarray(0, count).every((byte, index) => byte === second[index]);
function hashed(bytes: Uint8Array, rounds: number, keep: number): Uint8Array {
  let digest = md5(bytes);
  for (let round = 0; round < rounds; round++) digest = md5(digest.subarray(0, keep));
  return digest.slice(0, keep);
}

function fileKey(password: Uint8Array, parameters: Parameters): Uint8Array {
  const { revision, keyBytes, owner, permissions, id, metadata } = parameters;
  const seal = revision >= Revision.Metadata && !metadata ? little(-1, WORD_BYTES) : NO_BYTES;
  return hashed(
    joined([padded(password), owner, little(permissions, WORD_BYTES), id, seal]),
    revision >= Revision.Hashed ? ROUNDS : 0,
    keyBytes,
  );
}
/** The /U entry a file key gives. */
function userEntry(key: Uint8Array, revision: number, id: Uint8Array): Uint8Array {
  if (revision < Revision.Hashed) return rc4(key, PADDING);
  let entry = rc4(key, md5(joined([PADDING, id])));
  for (let pass = 1; pass <= KEYED_PASSES; pass++) entry = rc4(xored(key, pass), entry);
  return joined([entry, new Uint8Array(PADDING.length - entry.length)]);
}
const ownerKey = (password: Uint8Array, revision: number, keyBytes: number) =>
  hashed(padded(password), revision >= Revision.Hashed ? ROUNDS : 0, keyBytes);
/** The user password, padded, that the owner password unlocks. */
function userFromOwner(password: Uint8Array, parameters: Parameters): Uint8Array {
  const { revision, keyBytes, owner } = parameters;
  const key = ownerKey(password, revision, keyBytes);
  if (revision < Revision.Hashed) return rc4(key, owner);
  let entry = owner;
  for (let pass = KEYED_PASSES; pass >= 0; pass--) entry = rc4(xored(key, pass), entry);
  return entry;
}

function filterMethod(encrypt: Fields, name: string): Method | undefined {
  const filter = encrypt.name(name) ?? "Identity";
  if (filter === "Identity") return "none";
  const method = encrypt.fields("CF")?.fields(filter)?.name("CFM") ?? "None";
  if (method === "None") return "none";
  return method === "V2" ? "rc4" : method === "AESV2" ? "aes" : undefined;
}
function readParameters(encrypt: Fields, id: Uint8Array): Parameters | undefined {
  const version = encrypt.number("V") ?? 0,
    revision = encrypt.number("R") ?? 0,
    filtered = version === Version.CryptFilters;
  if (encrypt.name("Filter") !== "Standard" || version < 1 || version > Version.CryptFilters)
    return undefined;
  if (revision < Revision.First || revision > Revision.Metadata) return undefined;
  const owner = encrypt.bytes("O"),
    user = encrypt.bytes("U"),
    strings = filtered ? filterMethod(encrypt, "StrF") : "rc4",
    streams = filtered ? filterMethod(encrypt, "StmF") : "rc4";
  if (!owner || !user || !strings || !streams) return undefined;
  const length = encrypt.number("Length") ?? SHORT_KEY * BITS_PER_BYTE;
  const keyBytes = filtered
    ? LONG_KEY
    : version >= Version.Longer
      ? Math.min(LONG_KEY, Math.max(SHORT_KEY, Math.floor(length / BITS_PER_BYTE)))
      : SHORT_KEY;
  return {
    ...{ revision, keyBytes, id, strings, streams },
    owner: owner.subarray(0, PADDING.length),
    user,
    permissions: (encrypt.number("P") ?? ALL_PERMISSIONS) | 0,
    metadata: encrypt.entry("EncryptMetadata") === undefined || encrypt.flag("EncryptMetadata"),
  };
}

/** The standard security handler with RC4 and 128-bit AES. */
export class Security {
  private key: Uint8Array | undefined;
  private constructor(
    /** Undefined when the file uses a scheme that cannot be unlocked here. */
    private readonly parameters: Parameters | undefined,
  ) {}
  static read(encrypt: Fields, id: Uint8Array): Security {
    const security = new Security(readParameters(encrypt, id));
    security.unlock(NO_BYTES);
    return security;
  }
  /** Security for a new file, with 128-bit RC4 unless a shorter key is asked for. */
  static create(
    passwords: { readonly user: Uint8Array; readonly owner: Uint8Array },
    permissions: number,
    id: Uint8Array,
    keyBytes: number,
  ): Security {
    const revision = Revision.Hashed,
      key = ownerKey(passwords.owner, revision, keyBytes);
    let owner = rc4(key, padded(passwords.user));
    for (let pass = 1; pass <= KEYED_PASSES; pass++) owner = rc4(xored(key, pass), owner);
    const partial: Parameters = {
      ...{ revision, keyBytes, owner, permissions, id },
      user: NO_BYTES,
      metadata: true,
      strings: "rc4",
      streams: "rc4",
    };
    const user = userEntry(fileKey(passwords.user, partial), revision, id);
    const security = new Security({ ...partial, user });
    security.unlock(passwords.user);
    return security;
  }
  get entries(): { readonly owner: Uint8Array; readonly user: Uint8Array } {
    return { owner: this.parameters?.owner ?? NO_BYTES, user: this.parameters?.user ?? NO_BYTES };
  }
  get unlocked(): boolean {
    return this.key !== undefined;
  }
  allows(permission: number): boolean {
    return Boolean((this.parameters?.permissions ?? 0) & permission);
  }
  /** Tries a password as the user's and then as the owner's. */
  unlock(password: Uint8Array): boolean {
    const { parameters } = this;
    if (!parameters) return false;
    if (this.key) return true;
    const count = parameters.revision < Revision.Hashed ? PADDING.length : AES_BLOCK;
    for (const candidate of [password, userFromOwner(password, parameters)]) {
      const key = fileKey(candidate, parameters);
      if (!same(userEntry(key, parameters.revision, parameters.id), parameters.user, count))
        continue;
      this.key = key;
      return true;
    }
    return false;
  }
  /** Decrypts what belongs to an object; RC4 encrypts the same way. */
  decrypt(
    number: number,
    generation: number,
    bytes: Uint8Array,
    use: "strings" | "streams",
  ): Uint8Array {
    const method = this.parameters?.[use] ?? "none";
    if (!this.key || method === "none") return bytes;
    const seed = joined([
      this.key,
      little(number, NUMBER_BYTES),
      little(generation, GENERATION_BYTES),
      method === "aes" ? AES_SALT : NO_BYTES,
    ]);
    const key = md5(seed).slice(
      0,
      Math.min(LONG_KEY, this.key.length + NUMBER_BYTES + GENERATION_BYTES),
    );
    if (method === "rc4") return rc4(key, bytes);
    const whole = bytes.length - (bytes.length % AES_BLOCK);
    if (whole <= AES_BLOCK) return NO_BYTES;
    const modes = new BlockModes(
      new Aes(key),
      true,
      BlockMode.CBC,
      false,
      bytes.slice(0, AES_BLOCK),
    );
    const plain = modes.update(bytes.slice(AES_BLOCK, whole));
    const extra = plain.at(-1) ?? 0;
    return extra <= AES_BLOCK ? plain.subarray(0, plain.length - extra) : plain;
  }
}
