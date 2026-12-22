import createMpegAudio, { type MpegAudio } from "../../../../web/vendor/mpeg-audio.mjs";
import { tag } from "../files/audio-file-format";
import { adtsFrame } from "../files/stream/frames";
import { parseAacConfig, specificConfigBytes } from "./aac-config";

export const MP3 = tag(".mp3");
export const AAC = tag("aac ");
export const HE_AAC = tag("aach");
/** The packet formats that openPacketDecoder can decode. */
export const MPEG_FORMATS: readonly number[] = [AAC, HE_AAC, MP3];

const AAC_PACKET_FRAMES = 1024;
const SHORT_AAC_PACKET_FRAMES = 960;
const REPLICATED = 2;
const MP3_PACKET_FRAMES = 1152;
const HALF_MP3_PACKET_FRAMES = 576;
const MPEG1_MIN_RATE = 32000;
/** Band replication doubles the rate of the AAC-LC layer, to at most 48 kHz. */
const MAX_REPLICATED_CORE_RATE = 24000;
const MP3_MAX_CHANNELS = 2;
/** Decoders kept for the next stream, because browsers are slow to give up WebAssembly memory. */
const MAX_IDLE = 4;

export interface PacketFormat {
  readonly id: number;
  readonly rate: number;
  readonly channels: number;
}
/** Decodes the packets of one stream in order. */
export interface PacketDecoder {
  readonly channels: number;
  readonly packetFrames: number;
  /**
   * The interleaved samples of the next packet. One that is damaged, or that needs an earlier
   * packet the decoder has not seen, is silent for as long as it would have played.
   */
  decode(packet: Uint8Array): Float32Array;
  /** Takes the stream's magic cookie. False means that the stream cannot be decoded. */
  configure(cookie: Uint8Array): boolean;
  /** Forgets the packets before the next one. */
  reset(): void;
  /** Ends the use of the decoder. */
  close(): void;
}

const idle: MpegAudio[] = [];
async function acquire(): Promise<MpegAudio | undefined> {
  try {
    return idle.pop() ?? (await createMpegAudio());
  } catch {
    return undefined;
  }
}
function release(module: MpegAudio): void {
  if (idle.length < MAX_IDLE) idle.push(module);
}
/** Copies bytes to the module's input. */
function put(module: MpegAudio, bytes: Uint8Array): boolean {
  const at = module.input(bytes.length);
  if (at) new Uint8Array(module.memory.buffer, at, bytes.length).set(bytes);
  return at !== 0;
}

/** Raw AAC data never starts with an ADTS sync word, so a packet that does has a header. */
function withoutHeader(packet: Uint8Array): Uint8Array {
  const frame = adtsFrame(packet, 0);
  return frame?.bytes === packet.length ? packet.subarray(frame.headerBytes) : packet;
}

class MpegDecoder implements PacketDecoder {
  readonly channels: number;
  packetFrames: number;
  #module: MpegAudio | undefined;
  #config: Uint8Array | undefined;
  constructor(
    module: MpegAudio,
    private readonly format: PacketFormat,
  ) {
    this.#module = module;
    this.channels = format.channels;
    this.packetFrames =
      format.id === HE_AAC
        ? AAC_PACKET_FRAMES * REPLICATED
        : format.id === AAC
          ? AAC_PACKET_FRAMES
          : format.rate < MPEG1_MIN_RATE
            ? HALF_MP3_PACKET_FRAMES
            : MP3_PACKET_FRAMES;
  }

  /** Starts with a config made from the format, which packets without a cookie follow. */
  start(): boolean {
    const { id, rate, channels } = this.format;
    if (id === MP3) return channels <= MP3_MAX_CHANNELS && this.#open();
    const core = id === HE_AAC ? rate / REPLICATED : rate;
    return this.#openAac({ rate: core, channels, short: false });
  }
  configure(cookie: Uint8Array): boolean {
    if (this.format.id === MP3 || !cookie.length) return true;
    const config = parseAacConfig(cookie);
    return config !== null && this.#openAac(config);
  }
  #openAac(config: { rate: number; channels: number; short: boolean }): boolean {
    const replicated = this.format.id === HE_AAC,
      bytes = specificConfigBytes({
        ...config,
        replicatedRate: replicated ? config.rate * REPLICATED : undefined,
      });
    if (!bytes) return false;
    this.#config = bytes;
    this.packetFrames =
      (config.short ? SHORT_AAC_PACKET_FRAMES : AAC_PACKET_FRAMES) * (replicated ? REPLICATED : 1);
    return this.#open();
  }
  #open(): boolean {
    const module = this.#module,
      config = this.#config;
    if (!module) return false;
    if (!config) {
      module.openMp3();
      return true;
    }
    return (
      put(module, config) && module.openAac(config.length, Number(this.format.id === HE_AAC)) !== 0
    );
  }
  reset(): void {
    this.#open();
  }

  decode(packet: Uint8Array): Float32Array {
    const { channels, packetFrames } = this,
      output = new Float32Array(packetFrames * channels),
      module = this.#module,
      data = this.#config ? withoutHeader(packet) : packet;
    if (!module || !data.length || !put(module, data)) return output;
    const frames = Math.min(this.#run(module, data.length), packetFrames),
      decoded = module.channels();
    if (frames < 0) this.#open();
    if (frames <= 0) return output;
    const samples = new Float32Array(module.memory.buffer, module.output(), frames * decoded);
    if (decoded === channels) output.set(samples);
    else
      for (let frame = 0; frame < frames; frame++)
        for (let channel = 0; channel < channels; channel++)
          output[frame * channels + channel] =
            samples[frame * decoded + Math.min(channel, decoded - 1)] ?? 0;
    return output;
  }
  /** The frames in the module's output. A module that traps is given up, as its state is unknown. */
  #run(module: MpegAudio, bytes: number): number {
    try {
      return module.decode(bytes);
    } catch {
      this.#module = undefined;
      return 0;
    }
  }
  close(): void {
    if (this.#module) release(this.#module);
    this.#module = undefined;
  }
}

/**
 * Whether the first packets of an AAC stream have data for spectral band replication, which an ADTS
 * header does not tell. The rate and channels are those of the AAC-LC layer.
 */
export async function replicatesBands(
  rate: number,
  channels: number,
  packets: readonly Uint8Array[],
): Promise<boolean> {
  const config = specificConfigBytes({ rate, channels, short: false, replicatedRate: undefined });
  if (rate > MAX_REPLICATED_CORE_RATE || !config) return false;
  const module = await acquire();
  if (!module) return false;
  let found = false;
  try {
    found =
      put(module, config) &&
      module.openAac(config.length, 1) !== 0 &&
      packets.some(
        (packet) =>
          put(module, packet) && module.decode(packet.length) > 0 && module.replicated() !== 0,
      );
  } catch {
    return false;
  }
  release(module);
  return found;
}

/** A decoder for a stream, or null when it cannot be decoded here. */
export async function openPacketDecoder(
  format: PacketFormat,
  cookie?: Uint8Array,
): Promise<PacketDecoder | null> {
  if (!MPEG_FORMATS.includes(format.id)) return null;
  const module = await acquire();
  if (!module) return null;
  const decoder = new MpegDecoder(module, format);
  // A cookie can describe a stream whose rate has no code of its own, so it goes first.
  if (cookie?.length ? decoder.configure(cookie) : decoder.start()) return decoder;
  decoder.close();
  return null;
}
