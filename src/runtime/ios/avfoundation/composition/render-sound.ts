import { encodeFrames, pcmLayout } from "../../../audio/converter/format";
import { LINEAR_PCM, streamDescription } from "../../../audio/files/audio-file-format";
import type { MovieFile, TrackShape } from "../container/writing/movie-file";
import { pcmEntry, SAMPLE_BITS } from "../container/writing/sound-entry";
import type { SoundMixer } from "../sound/mixer";

const BITS_PER_BYTE = 8;
const SIGNED_PACKED = 12;
/** Frames mixed at a time, after which the page gets a turn. */
const MIX_FRAMES = 0x8000;

/** The end of what a mixer has to say, and the format to say it in. */
export interface SoundOutput {
  readonly mixer: SoundMixer;
  readonly rate: number;
  readonly channels: number;
  readonly frames: number;
}

/** Encodes frames as little-endian 16-bit samples. */
export function smallPcm(rate: number, channels: number): (samples: Float64Array) => Uint8Array {
  const frameBytes = (channels * SAMPLE_BITS) / BITS_PER_BYTE,
    layout = pcmLayout(
      streamDescription({
        format: LINEAR_PCM,
        rate,
        flags: SIGNED_PACKED,
        packetBytes: frameBytes,
        packetFrames: 1,
        frameBytes,
        channels,
        bits: SAMPLE_BITS,
      }),
    );
  return (samples) => (layout && encodeFrames(layout, samples)[0]) ?? new Uint8Array();
}

/** Mixes sound into an uncompressed track of a movie file. */
export async function addSound(
  file: MovieFile,
  { mixer, rate, channels, frames }: SoundOutput,
  shape: Pick<TrackShape, "language"> = {},
): Promise<void> {
  const track = file.addTrack({ ...shape, handler: "soun", timescale: rate }),
    description = track.describe(pcmEntry({ rate, channels })),
    encode = smallPcm(rate, channels);
  for (let start = 0; start < frames; start += MIX_FRAMES) {
    const count = Math.min(MIX_FRAMES, frames - start),
      bytes = Uint8Array.from(encode(await mixer.read(start, count)));
    track.add({
      // A Blob keeps long sound out of the memory of the page's scripts.
      data: new Blob([bytes]),
      count,
      bytes: bytes.length,
      duration: 1,
      shift: 0,
      key: true,
      description,
    });
  }
}
