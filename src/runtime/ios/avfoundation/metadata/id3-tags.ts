import { ID3_HEADER_BYTES } from "../../../audio/files/stream/stream-header";
import { bytesView, fourText } from "../../../audio/files/audio-file-format";
import { KeySpace } from "./tags";
import type { Tag, TagValue } from "./tags";

const SYNCHSAFE_BASE = 0x80;
const WORD_BYTES = 4;
const Header = { Version: 3, Flags: 5 } as const;
const HeaderFlag = { Unsynchronised: 0x80, Extended: 0x40 } as const;
const SYNCHSAFE_VERSION = 4;
const ExtendedSize = { Counted: 4 } as const;
const Frame = { Size: 4, SizeBytes: 4, Flags: 9, Bytes: 10 } as const;
const OldFrame = { Size: 3, SizeBytes: 3, Bytes: 6 } as const;
const OLD_VERSION = 2;
/** Bits of a frame's second flag byte, which moved between versions 2.3 and 2.4. */
const FrameFlag = {
  older: { packed: 0xc0, unsynchronised: 0, length: 0 },
  newer: { packed: 0x0c, unsynchronised: 0x02, length: 0x01 },
} as const;
const LANGUAGE_BYTES = 3;
const BYTE_VALUES = 256;
/** Sound starts with this byte, so a zero follows it in a tag. */
const SYNC_BYTE = 0xff;
const ENCODINGS = ["windows-1252", "utf-16", "utf-16be", "utf-8"] as const;
const FRAME_NAME = /^[A-Z][A-Z0-9]{2,3}$/;
/** Version 2.2 names its frames with three letters. */
const OLD_NAMES: Readonly<Record<string, string>> = {
  TT1: "TIT1",
  TT2: "TIT2",
  TT3: "TIT3",
  TP1: "TPE1",
  TP2: "TPE2",
  TP3: "TPE3",
  TAL: "TALB",
  TCM: "TCOM",
  TCO: "TCON",
  TCR: "TCOP",
  TRK: "TRCK",
  TPA: "TPOS",
  TYE: "TYER",
  TBP: "TBPM",
  TEN: "TENC",
  TSS: "TSSE",
  TLE: "TLEN",
  TPB: "TPUB",
  COM: "COMM",
  ULT: "USLT",
  PIC: "APIC",
};

const synchsafe = (bytes: Uint8Array): number =>
  bytes.reduce((size, byte) => size * SYNCHSAFE_BASE + (byte % SYNCHSAFE_BASE), 0);
/** Takes out the zeros that keep the bytes of a tag from looking like sound. */
const resynchronised = (bytes: Uint8Array): Uint8Array =>
  bytes.filter((byte, index) => byte !== 0 || bytes[index - 1] !== SYNC_BYTE);

/** Reads the parts of a frame that end in zero. */
class FrameText {
  readonly #decoder: TextDecoder;
  readonly #wide: boolean;
  #at = 1;
  constructor(private readonly body: Uint8Array) {
    const encoding = ENCODINGS[body[0] ?? 0] ?? ENCODINGS[0];
    this.#wide = encoding.startsWith("utf-16");
    this.#decoder = new TextDecoder(encoding);
  }
  skip(bytes: number): Uint8Array {
    const from = this.#at;
    this.#at += bytes;
    return this.body.subarray(from, this.#at);
  }
  latin(): string {
    const end = this.body.indexOf(0, this.#at),
      text = this.body.subarray(this.#at, end < 0 ? undefined : end);
    this.#at = end < 0 ? this.body.length : end + 1;
    return new TextDecoder(ENCODINGS[0]).decode(text);
  }
  /** The text up to the next zero character. */
  next(): string {
    const step = Number(this.#wide) + 1;
    let end = this.#at;
    while (
      end + step <= this.body.length &&
      this.body.subarray(end, end + step).some((byte) => byte !== 0)
    )
      end += step;
    const text = this.#decoder.decode(this.body.subarray(this.#at, end));
    this.#at = end + step;
    return text;
  }
  rest(): Uint8Array {
    return this.body.subarray(this.#at);
  }
}

function frameTag(name: string, body: Uint8Array, old: boolean): Omit<Tag, "keySpace"> {
  const text = new FrameText(body),
    language = () => fourText(text.skip(LANGUAGE_BYTES), 0);
  if (name === "APIC") {
    const MIME = old
        ? `image/${fourText(text.skip(LANGUAGE_BYTES), 0).toLowerCase()}`
        : text.latin(),
      [pictureType = 0] = text.skip(1),
      identifier = text.next();
    return { key: name, value: { MIME, identifier, pictureType, data: text.rest().slice() } };
  }
  if (name === "COMM" || name === "USLT") {
    const spoken = language();
    text.next();
    return { key: name, language: spoken, value: text.next() };
  }
  if (name === "TXXX" || name === "WXXX") {
    text.next();
    return { key: name, value: name === "TXXX" ? text.next() : text.latin() };
  }
  const value: TagValue = name.startsWith("T")
    ? text.next()
    : name.startsWith("W")
      ? new TextDecoder(ENCODINGS[0]).decode(body).replace(/\0.*$/s, "")
      : body.slice();
  return { key: name, value };
}

/** The frames of an ID3v2 tag, which `bytes` starts with. */
export function readId3(bytes: Uint8Array): Tag[] {
  const version = bytes[Header.Version] ?? 0,
    flags = bytes[Header.Flags] ?? 0,
    old = version === OLD_VERSION,
    safe = version === SYNCHSAFE_VERSION,
    layout = old ? OldFrame : Frame,
    whole = bytes.subarray(ID3_HEADER_BYTES),
    content = flags & HeaderFlag.Unsynchronised && !safe ? resynchronised(whole) : whole,
    tags: Tag[] = [];
  let at = 0;
  if (flags & HeaderFlag.Extended && !old && content.length > WORD_BYTES)
    at = safe
      ? synchsafe(content.subarray(0, WORD_BYTES))
      : bytesView(content).getUint32(0) + ExtendedSize.Counted;
  while (at + layout.Bytes <= content.length) {
    const spelled = fourText(content, at).slice(0, layout.Size),
      sized = content.subarray(at + layout.Size, at + layout.Size + layout.SizeBytes),
      size = safe ? synchsafe(sized) : sized.reduce((total, byte) => total * BYTE_VALUES + byte, 0),
      start = at + layout.Bytes;
    if (!FRAME_NAME.test(spelled) || start + size > content.length) break;
    const body = frameBody(content.subarray(start, start + size), {
      version,
      flags: old ? 0 : (content[at + Frame.Flags] ?? 0),
    });
    const name = old ? OLD_NAMES[spelled] : spelled;
    if (body?.length && name) tags.push({ keySpace: KeySpace.ID3, ...frameTag(name, body, old) });
    at = start + size;
  }
  return tags;
}
/** The content of a frame; undefined where it is compressed or encrypted. */
function frameBody(
  body: Uint8Array,
  { version, flags }: { readonly version: number; readonly flags: number },
): Uint8Array | undefined {
  const bits = version === SYNCHSAFE_VERSION ? FrameFlag.newer : FrameFlag.older;
  if (flags & bits.packed) return undefined;
  const plain = flags & bits.length ? body.subarray(WORD_BYTES) : body;
  return flags & bits.unsynchronised ? resynchronised(plain) : plain;
}
