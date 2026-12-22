/** The functions of native/mpeg-audio. Every instance decodes one stream. */
export interface MpegAudio {
  readonly memory: WebAssembly.Memory;
  /** The address of room for `size` bytes, or 0. */
  input(size: number): number;
  /** The address of the decoded samples: floats, with the channels interleaved. */
  output(): number;
  /** Channels of the packet decoded last. */
  channels(): number;
  /** 1 when the AAC packet decoded last has data for spectral band replication. */
  replicated(): number;
  openMp3(): void;
  /** Takes the AudioSpecificConfig in the input, and returns 0 if it cannot decode that. */
  openAac(size: number, replicateBands: number): number;
  /**
   * Frames of the packet in the input, or 0 if it cannot be decoded. Below 0 the packet has spoilt
   * the decoder, which has to be opened again.
   */
  decode(size: number): number;
}
/** Rejects when the module cannot be downloaded or started. */
export default function createMpegAudio(): Promise<MpegAudio>;
