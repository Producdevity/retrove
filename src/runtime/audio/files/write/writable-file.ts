import { bytesView, tag, u32 } from "../audio-file-format";
import type { StreamFormat } from "../audio-file-format";
import type { Container } from "../audio-file-inspect";
import { fileProperties } from "../audio-file-packets";
import type { PacketTable } from "../audio-file-packets";
import { AUDIO_READ_CHUNK_BYTES, AudioFileError, AudioFileStatus } from "../types";
import type { AudioFileRecord, FileChunks, FileWriter, PacketBytes } from "../types";
import { fileHeader, fileTrailer } from "./container";
import type { FileChunk } from "./container";
import { packetTableChunk } from "./packet-table-chunk";
import type { AudioStorage } from "./storage";

const NOT_OPTIMIZED = tag("optm");
const INVALID_PACKET = tag("pck?");
const INVALID_CHUNK = tag("chk?");
const BAD_PROPERTY = tag("pty?");
const BAD_SIZE = tag("!siz");
const COOKIE_CHUNK = tag("kuki");
const TABLE_CHUNK = tag("pakt");
const Property = { Cookie: tag("mgic"), Defer: tag("dszu"), Table: tag("pnfo") } as const;
const WORD_BYTES = 4;
const TableInfo = { Bytes: 16, Priming: 8, Remainder: 12 } as const;
/** Chunks this file writes itself, which user data must not replace. */
const OWN_CHUNKS = ["desc", "fmt ", "COMM", "FVER", "data", "SSND", "kuki", "pakt"].map(tag);

/**
 * An audio file that can grow. The header and the chunks after the sound data are written when
 * the file is flushed, and the sound data moves when a chunk in front of it needs the room.
 */
export class WritableFile implements AudioFileRecord, FileWriter {
  readonly packetBytes: number;
  readonly #storage: AudioStorage;
  readonly #container: Container;
  readonly #format: StreamFormat;
  #before: FileChunk[] = [];
  #after: FileChunk[] = [];
  /** Where the sound data is in the file now, or -1 before anything was written. */
  #placed = -1;
  #dataSize = 0;
  readonly #offsets: number[] | undefined;
  readonly #frames: number[] | undefined;
  /** Whether the packet table goes in front of the sound data, where a stream can use it. */
  #tableFirst = false;
  #priming = 0;
  #remainder = 0;
  #defer = 1;
  #dirty = true;

  constructor(storage: AudioStorage, container: Container, format: StreamFormat) {
    this.#storage = storage;
    this.#container = container;
    this.#format = format;
    this.packetBytes = format.packetBytes;
    if (!format.packetBytes || !format.packetFrames) this.#offsets = [0];
    if (!format.packetFrames) this.#frames = [];
  }

  get dataAt(): number {
    return this.#placed < 0 ? this.#header().length : this.#placed;
  }
  get dataSize(): number {
    return this.#dataSize;
  }
  get count(): number {
    return this.#offsets ? this.#offsets.length - 1 : Math.floor(this.#dataSize / this.packetBytes);
  }
  get offsets(): readonly number[] | undefined {
    return this.#offsets;
  }
  get frames(): readonly number[] | undefined {
    return this.#frames;
  }
  get writer(): FileWriter {
    return this;
  }
  get chunks(): FileChunks {
    const named = (name: number) =>
      [...this.#before, ...this.#after].filter((chunk) => chunk.name === name);
    return {
      count: (name) => named(name).length,
      read: (name, index) => Promise.resolve(named(name)[index]?.data),
    };
  }
  get props(): ReadonlyMap<number, Uint8Array> {
    const offsets = this.#offsets ?? [],
      largest = (most: number, end: number, index: number) =>
        Math.max(most, end - (offsets[index - 1] ?? 0));
    const max = this.packetBytes || offsets.reduce(largest, 0),
      cookie = this.#before.find((chunk) => chunk.name === COOKIE_CHUNK)?.data;
    const props = fileProperties(
      this.#container,
      this.#format,
      this.#dataSize,
      this.dataAt,
      { count: this.count, max },
      this.#table(),
      cookie,
    );
    props.set(Property.Defer, u32(this.#defer));
    props.set(NOT_OPTIMIZED, u32(this.#after.length ? 0 : 1));
    return props;
  }

  #table(): PacketTable | undefined {
    if (!this.#offsets) return undefined;
    const total = this.#frames
      ? this.#frames.reduce((sum, frames) => sum + frames, 0)
      : this.count * this.#format.packetFrames;
    return {
      count: this.count,
      valid: BigInt(Math.max(0, total - this.#priming - this.#remainder)),
      priming: this.#priming,
      remainder: this.#remainder,
      at: 0,
      bytes: 0,
    };
  }
  #tableChunk(first: boolean): FileChunk[] {
    const table = first === this.#tableFirst ? this.#table() : undefined;
    return table && this.#offsets
      ? [
          {
            name: TABLE_CHUNK,
            data: packetTableChunk(table, this.#format, this.#offsets, this.#frames),
          },
        ]
      : [];
  }
  #trailer(): Uint8Array {
    return fileTrailer(
      this.#container,
      [...this.#after, ...this.#tableChunk(false)],
      this.#dataSize,
    );
  }
  #header(trailing = 0): Uint8Array {
    return fileHeader({
      container: this.#container,
      format: this.#format,
      before: [...this.#before, ...this.#tableChunk(true)],
      dataSize: this.#dataSize,
      packets: this.count,
      trailing,
    });
  }

  /** Moves the sound data to where the header now ends. */
  async #place(): Promise<void> {
    const from = this.#placed,
      to = this.#header().length;
    if (from >= 0 && from !== to)
      for (let done = 0; done < this.#dataSize;) {
        const size = Math.min(AUDIO_READ_CHUNK_BYTES, this.#dataSize - done),
          at = to > from ? this.#dataSize - done - size : done;
        await this.#storage.write(to + at, await this.#storage.read(from + at, size));
        done += size;
      }
    this.#placed = to;
  }

  async #append(offset: number, bytes: Uint8Array): Promise<void> {
    const end = offset + bytes.length;
    if (offset < 0 || offset > this.#dataSize) throw new AudioFileError(AudioFileStatus.Position);
    if (end > this.#dataSize && this.#after.length) throw new AudioFileError(NOT_OPTIMIZED);
    this.#dirty = true;
    await this.#place();
    await this.#storage.write(this.#placed + offset, bytes);
    this.#dataSize = Math.max(this.#dataSize, end);
    if (!this.#defer && !this.#offsets) await this.#storage.write(0, this.#header());
  }

  async writeBytes(offset: number, bytes: Uint8Array): Promise<void> {
    if (this.#offsets) throw new AudioFileError(AudioFileStatus.Operation);
    await this.#append(offset, bytes);
  }

  async writePackets(
    first: number,
    bytes: Uint8Array,
    packets: readonly PacketBytes[],
  ): Promise<void> {
    if (!this.#offsets) {
      await this.#append(first * this.packetBytes, bytes);
      return;
    }
    // Packets of different sizes can only be added at the end.
    if (first !== this.count) throw new AudioFileError(INVALID_PACKET);
    this.#tableFirst = false;
    await this.#append(this.#dataSize, bytes);
    for (const packet of packets) {
      this.#offsets.push((this.#offsets.at(-1) ?? 0) + packet.bytes);
      this.#frames?.push(packet.frames);
    }
  }

  async optimize(): Promise<void> {
    this.#before.push(...this.#after.splice(0));
    this.#tableFirst = !!this.#offsets;
    this.#dirty = true;
    await this.flush();
  }

  async flush(): Promise<void> {
    if (!this.#dirty) return;
    await this.#place();
    const trailer = this.#trailer(),
      header = this.#header(trailer.length);
    await this.#storage.write(0, header);
    await this.#storage.write(this.#placed + this.#dataSize, trailer);
    await this.#storage.resize(this.#placed + this.#dataSize + trailer.length);
    this.#dirty = false;
  }

  setProperty(id: number, value: Uint8Array): number {
    const view = bytesView(value);
    switch (id) {
      case Property.Defer:
        if (value.length !== WORD_BYTES) return BAD_SIZE;
        this.#defer = view.getUint32(0, true);
        return 0;
      case Property.Cookie:
        if (this.#container !== "caff") return BAD_PROPERTY;
        this.#before = this.#before.filter((chunk) => chunk.name !== COOKIE_CHUNK);
        this.#before.unshift({ name: COOKIE_CHUNK, data: value });
        break;
      case Property.Table:
        if (!this.#offsets) return BAD_PROPERTY;
        if (value.length !== TableInfo.Bytes) return BAD_SIZE;
        this.#priming = view.getInt32(TableInfo.Priming, true);
        this.#remainder = view.getInt32(TableInfo.Remainder, true);
        break;
      default:
        return this.props.has(id) ? AudioFileStatus.Operation : BAD_PROPERTY;
    }
    this.#dirty = true;
    return 0;
  }

  setChunk(name: number, index: number, data: Uint8Array | null): number {
    if (OWN_CHUNKS.includes(name)) return AudioFileStatus.Operation;
    const all = [...this.#before, ...this.#after].filter((chunk) => chunk.name === name),
      old = all[index];
    if (index > all.length || (!data && !old)) return INVALID_CHUNK;
    const change = (list: FileChunk[]) =>
      list.flatMap((chunk) => (chunk !== old ? [chunk] : data ? [{ name, data }] : []));
    this.#before = change(this.#before);
    this.#after = change(this.#after);
    // A new chunk goes behind sound data that is already there; AudioFileOptimize moves it.
    if (data && !old) (this.#dataSize ? this.#after : this.#before).push({ name, data });
    this.#dirty = true;
    return 0;
  }

  async read(offset: number, length: number): Promise<Uint8Array> {
    return this.#storage.read(offset, length);
  }
  close = async (): Promise<void> => {
    try {
      await this.flush();
    } finally {
      await this.#storage.close();
    }
  };
}
