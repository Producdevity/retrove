import { md5, sha1 } from "../../../../../web/vendor/noble-hashes/legacy.js";
import type { MerkleHash } from "../../../../../web/vendor/noble-hashes/hash";
import { sha224, sha256, sha384, sha512 } from "../../../../../web/vendor/noble-hashes/sha2.js";
import { WORD_BYTES } from "../ciphers/bytes";
import { Md2, md2, BLOCK_BYTES as MD2_BLOCK } from "./md2";
import { md4 } from "./md4";

const BITS_PER_BYTE = 8;
const PAIR = 2;
const RADIX = 0x1_0000_0000;

interface Layout {
  readonly size: number;
  /** Where the state words start, and how many numbers get() returns. */
  readonly state: number;
  readonly words: number;
  /** Eight-byte state words hold a high and a low half, low first. */
  readonly wide: boolean;
  readonly count: number;
  readonly countInBits: boolean;
  readonly buffer: number;
  /** Offset of the pending-byte count, or -1 when the layout has none. */
  readonly pending: number;
}

/** The CommonDigest.h context structures; SHA-224 and SHA-384 reuse the 256 and 512 ones. */
const Layouts = {
  Md: {
    size: 92,
    state: 0,
    words: 4,
    wide: false,
    count: 16,
    countInBits: true,
    buffer: 24,
    pending: 88,
  },
  Sha1: {
    size: 96,
    state: 0,
    words: 5,
    wide: false,
    count: 20,
    countInBits: true,
    buffer: 28,
    pending: 92,
  },
  Sha256: {
    size: 104,
    state: 8,
    words: 8,
    wide: false,
    count: 0,
    countInBits: false,
    buffer: 40,
    pending: -1,
  },
  Sha512: {
    size: 208,
    state: 16,
    words: 16,
    wide: true,
    count: 0,
    countInBits: false,
    buffer: 80,
    pending: -1,
  },
} as const satisfies Record<string, Layout>;
const Md2Layout = { Num: 0, Data: 4, Checksum: 20, State: 84, Size: 148 } as const;

interface Digestible {
  update(data: Uint8Array): unknown;
  digest(): Uint8Array;
}

/** A hash algorithm whose running state lives in a guest context structure. */
export interface Kind {
  readonly name: string;
  readonly contextBytes: number;
  readonly outputBytes: number;
  initial(): Uint8Array;
  absorb(context: Uint8Array, data: Uint8Array): Uint8Array;
  finalize(context: Uint8Array): Uint8Array;
}

function kind<H extends Digestible>(
  name: string,
  contextBytes: number,
  hasher: { readonly outputLen: number; create(): H },
  codec: { save(hash: H): Uint8Array; load(context: Uint8Array): H },
): Kind {
  return {
    name,
    contextBytes,
    outputBytes: hasher.outputLen,
    initial: () => codec.save(hasher.create()),
    absorb: (context, data) => {
      const hash = codec.load(context);
      hash.update(data);
      return codec.save(hash);
    },
    finalize: (context) => codec.load(context).digest(),
  };
}

function merkleCodec(layout: Layout, make: () => MerkleHash) {
  return {
    save(hash: MerkleHash): Uint8Array {
      const bytes = new Uint8Array(layout.size),
        view = new DataView(bytes.buffer),
        scaled = layout.countInBits ? hash.length * BITS_PER_BYTE : hash.length;
      view.setUint32(layout.count, scaled >>> 0, true);
      view.setUint32(layout.count + WORD_BYTES, Math.floor(scaled / RADIX), true);
      const words = hash.get();
      if (layout.wide)
        for (let i = 0; i < words.length; i += PAIR) {
          view.setUint32(layout.state + i * WORD_BYTES, words[i + 1] ?? 0, true);
          view.setUint32(layout.state + (i + 1) * WORD_BYTES, words[i] ?? 0, true);
        }
      else words.forEach((word, i) => view.setUint32(layout.state + i * WORD_BYTES, word, true));
      bytes.set(hash.buffer.subarray(0, hash.pos), layout.buffer);
      if (layout.pending >= 0) view.setUint32(layout.pending, hash.pos, true);
      return bytes;
    },
    load(context: Uint8Array): MerkleHash {
      const view = new DataView(context.buffer, context.byteOffset, context.byteLength),
        hash = make(),
        words: number[] = [];
      for (let i = 0; i < layout.words; i += layout.wide ? PAIR : 1) {
        const first = view.getUint32(layout.state + i * WORD_BYTES, true);
        if (layout.wide)
          words.push(view.getUint32(layout.state + (i + 1) * WORD_BYTES, true), first);
        else words.push(first);
      }
      hash.set(...words);
      const scaled =
        view.getUint32(layout.count, true) +
        view.getUint32(layout.count + WORD_BYTES, true) * RADIX;
      hash.length = layout.countInBits ? scaled / BITS_PER_BYTE : scaled;
      hash.pos = hash.length % hash.blockLen;
      hash.buffer.set(context.subarray(layout.buffer, layout.buffer + hash.pos));
      return hash;
    },
  };
}

const md2Codec = {
  save(hash: Md2): Uint8Array {
    const bytes = new Uint8Array(Md2Layout.Size),
      view = new DataView(bytes.buffer);
    view.setUint32(Md2Layout.Num, hash.pos, true);
    bytes.set(hash.buffer.subarray(0, hash.pos), Md2Layout.Data);
    for (let i = 0; i < MD2_BLOCK; i++) {
      view.setUint32(Md2Layout.Checksum + i * WORD_BYTES, hash.checksum[i] ?? 0, true);
      view.setUint32(Md2Layout.State + i * WORD_BYTES, hash.state[i] ?? 0, true);
    }
    return bytes;
  },
  load(context: Uint8Array): Md2 {
    const view = new DataView(context.buffer, context.byteOffset, context.byteLength),
      hash = new Md2();
    hash.pos = view.getUint32(Md2Layout.Num, true);
    hash.buffer.set(context.subarray(Md2Layout.Data, Md2Layout.Data + hash.pos));
    for (let i = 0; i < MD2_BLOCK; i++) {
      hash.checksum[i] = view.getUint32(Md2Layout.Checksum + i * WORD_BYTES, true);
      hash.state[i] = view.getUint32(Md2Layout.State + i * WORD_BYTES, true);
    }
    return hash;
  },
};

function merkleKind(
  name: string,
  layout: Layout,
  hasher: { readonly outputLen: number; create(): MerkleHash },
): Kind {
  return kind(
    name,
    layout.size,
    hasher,
    merkleCodec(layout, () => hasher.create()),
  );
}

export const kinds: readonly Kind[] = [
  kind("MD2", Md2Layout.Size, md2, md2Codec),
  merkleKind("MD4", Layouts.Md, md4),
  merkleKind("MD5", Layouts.Md, md5),
  merkleKind("SHA1", Layouts.Sha1, sha1),
  merkleKind("SHA224", Layouts.Sha256, sha224),
  merkleKind("SHA256", Layouts.Sha256, sha256),
  merkleKind("SHA384", Layouts.Sha512, sha384),
  merkleKind("SHA512", Layouts.Sha512, sha512),
];
