import { inspectAudioFile } from "../../audio/files/audio-file";
import { LINEAR_PCM, readDescription, tag } from "../../audio/files/audio-file-format";
import { SoundKey } from "../avfoundation/settings/keys";

const BIG_ENDIAN = 2;
const FLOAT = 1;

/** What AVAudioPlayer says about the format of its file, as the entries of a dictionary. */
export async function playerSettings(
  bytes: Uint8Array,
  sound: { readonly sampleRate: number; readonly numberOfChannels: number },
): Promise<Record<string, number | boolean>> {
  const usual = { [SoundKey.Rate]: sound.sampleRate, [SoundKey.Channels]: sound.numberOfChannels },
    record = await inspectAudioFile(
      (offset, length) => Promise.resolve(bytes.slice(offset, offset + length)),
      bytes.length,
    ).catch(() => undefined),
    description = record?.props.get(tag("dfmt"));
  // The browser decodes files that this runtime cannot take apart.
  if (!description) return usual;
  const { format, rate, channels, bits, flags } = readDescription(description),
    known = { [SoundKey.Format]: format, [SoundKey.Rate]: rate, [SoundKey.Channels]: channels };
  if (format !== LINEAR_PCM) return known;
  return {
    ...known,
    [SoundKey.Bits]: bits,
    [SoundKey.BigEndian]: !!(flags & BIG_ENDIAN),
    [SoundKey.Float]: !!(flags & FLOAT),
  };
}
