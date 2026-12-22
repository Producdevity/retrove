import { HE_AAC, MP3, type PacketDecoder } from "../../codecs/mpeg-decoder";
import type { AudioFileRecord } from "../types";
import { packetOffset, readPacketList } from "./packet-bytes";

/** Packets read at a time, less than a second of audio, so that no read takes long. */
const BATCH_PACKETS = 32;
/** An AAC packet overlaps with the one before it. */
const AAC_LEAD = 1;
/** Band replication also needs its settings, which only some packets repeat. */
const REPLICATION_LEAD = 24;
/** An MP3 packet overlaps with the one before it, whose filters still ring from the one before that. */
const MP3_LEAD = 2;
/** How far back an MP3 packet reaches for its data, and what of a packet is not data. */
const Mpeg1 = { ReservoirBytes: 511, HeaderBytes: 38 } as const;
const Mpeg2 = { ReservoirBytes: 255, HeaderBytes: 23 } as const;
const MPEG1_FRAMES = 1152;
const MAX_LEAD = 64;

/** Packets to decode before packet `index` so that it sounds as if all were decoded. */
function leadPackets(
  file: AudioFileRecord,
  index: number,
  format: number,
  packetFrames: number,
): number {
  if (format !== MP3) return Math.min(index, format === HE_AAC ? REPLICATION_LEAD : AAC_LEAD);
  const { ReservoirBytes, HeaderBytes } = packetFrames === MPEG1_FRAMES ? Mpeg1 : Mpeg2;
  let lead = MP3_LEAD;
  for (let held = 0; held < ReservoirBytes && lead < Math.min(index, MAX_LEAD); lead++) {
    const at = index - 1 - lead;
    held += Math.max(0, packetOffset(file, at + 1) - packetOffset(file, at) - HeaderBytes);
  }
  return Math.min(index, lead);
}

/**
 * The samples of a file's packets by frame, where they are in Core Audio. It keeps those around the
 * last read, and no others.
 */
export class PacketWindow {
  #parts: Float32Array[] = [];
  /** The packet that the first part came from. */
  #first = 0;
  constructor(
    private readonly file: AudioFileRecord,
    private readonly decoder: PacketDecoder,
    private readonly format: number,
  ) {}

  /** Interleaved samples from `start`. There is silence after the last packet. */
  async read(start: number, count: number): Promise<Float32Array> {
    const { channels, packetFrames } = this.decoder,
      output = new Float32Array(count * channels);
    for (let done = 0; done < count;) {
      const frame = start + done + this.decoder.delay,
        part = await this.#packet(Math.floor(frame / packetFrames)),
        from = frame % packetFrames,
        length = Math.min(count - done, packetFrames - from);
      output.set(part.subarray(from * channels, (from + length) * channels), done * channels);
      done += length;
    }
    return output;
  }

  async #packet(index: number): Promise<Float32Array> {
    if (index > this.file.count) return new Float32Array();
    const next = this.#first + this.#parts.length;
    if (index < this.#first || index > next) await this.#restart(index);
    else if (index === next) await this.#decode(index, BATCH_PACKETS, 0);
    return this.#parts[index - this.#first] ?? new Float32Array();
  }
  async #restart(index: number): Promise<void> {
    const lead = leadPackets(this.file, index, this.format, this.decoder.packetFrames);
    this.decoder.reset();
    this.#parts = [];
    await this.#decode(index - lead, lead + BATCH_PACKETS, lead);
  }
  /** What the decoder held back at the end of the file, then silence. */
  #tail(): Float32Array {
    const part = new Float32Array(this.decoder.packetFrames * this.decoder.channels);
    part.set(this.decoder.flush());
    return part;
  }
  /** Decodes packets from `first`, which must follow the last one, and drops the first `lead`. */
  async #decode(first: number, count: number, lead: number): Promise<void> {
    const packets = await readPacketList(
        this.file,
        first,
        Math.min(count, this.file.count - first),
      ),
      last = this.#parts.at(-1);
    const decoded = packets.map((packet) => this.decoder.decode(packet));
    if (first + count >= this.file.count) decoded.push(this.#tail());
    const parts = decoded.slice(lead);
    // Reads overlap by a few frames when the client's rate differs from the file's.
    this.#parts = last && !lead ? [last, ...parts] : parts;
    this.#first = first + lead - (last && !lead ? 1 : 0);
  }
}
