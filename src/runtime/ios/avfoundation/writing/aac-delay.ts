import { AAC, openPacketDecoder } from "../../../audio/codecs/mpeg-decoder";
import type { AacSettings } from "../settings/sound-settings";
import { AacEncoder } from "./aac-encoder";
import type { AacPacket } from "./aac-encoder";

/** Where the click of the trial is, well inside the sound around it. */
const CLICK_AT = 4096;
const TRIAL_FRAMES = 12_288;
const known = new Map<string, Promise<number>>();

/** The place of the loudest frame in what the packets decode to. */
async function loudest(
  packets: readonly AacPacket[],
  { rate, channels }: AacSettings,
): Promise<number | undefined> {
  const config = packets.find((packet) => packet.config)?.config,
    decoder = await openPacketDecoder({ id: AAC, rate, channels }, config);
  if (!decoder) return undefined;
  let [found, level, frame] = [0, 0, 0];
  try {
    for (const { bytes } of packets) {
      const samples = decoder.decode(bytes);
      for (let index = 0; index < samples.length; index += decoder.channels, frame++) {
        const value = Math.abs(samples[index] ?? 0);
        if (value > level) [found, level] = [frame, value];
      }
    }
  } finally {
    decoder.close();
  }
  return level ? found : undefined;
}
async function measure(settings: AacSettings): Promise<number> {
  const packets: AacPacket[] = [],
    encoder = await AacEncoder.open(settings, (packet) => packets.push(packet)),
    trial = new Float64Array(TRIAL_FRAMES * settings.channels);
  trial.fill(1, CLICK_AT * settings.channels, (CLICK_AT + 1) * settings.channels);
  await encoder.encode(trial);
  await encoder.finish();
  const found = await loudest(packets, settings);
  return found === undefined ? 0 : Math.max(0, found - CLICK_AT);
}

/**
 * How many frames the browser's AAC encoder puts before the sound, which it does not say. A trial
 * with one click shows it.
 */
export function encoderDelay(settings: AacSettings): Promise<number> {
  const key = `${settings.rate}/${settings.channels}/${settings.bitRate}`;
  let delay = known.get(key);
  if (!delay) {
    delay = measure(settings);
    known.set(key, delay);
    delay.catch(() => known.delete(key));
  }
  return delay;
}
