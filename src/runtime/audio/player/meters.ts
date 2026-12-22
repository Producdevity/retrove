import { StreamedSound, type PlayerSound } from "./streamed-sound";

/** The level AVAudioPlayer reports for silence. */
export const SILENCE_DB = -160;
const WINDOW_SECONDS = 0.05;
const DB_PER_DECADE = 20;

export interface ChannelLevel {
  average: number;
  peak: number;
}

const decibels = (amplitude: number): number =>
  amplitude > 0 ? Math.max(SILENCE_DB, DB_PER_DECADE * Math.log10(amplitude)) : SILENCE_DB;

export const silentLevels = (channels: number): ChannelLevel[] =>
  Array.from({ length: channels }, () => ({ average: SILENCE_DB, peak: SILENCE_DB }));

/** RMS and peak, in dB full scale, of the short window of each channel that ends at `time`. */
export function measureLevels(buffer: PlayerSound, time: number, gain: number): ChannelLevel[] {
  const end = Math.min(buffer.length, Math.max(1, Math.round(time * buffer.sampleRate))),
    start = Math.max(0, end - Math.round(WINDOW_SECONDS * buffer.sampleRate));
  return Array.from({ length: buffer.numberOfChannels }, (_, channel) => {
    const samples =
      buffer instanceof StreamedSound
        ? buffer.samples(channel, start, end)
        : buffer.getChannelData(channel).subarray(start, end);
    let sum = 0,
      peak = 0;
    for (const sample of samples) {
      sum += sample * sample;
      peak = Math.max(peak, Math.abs(sample));
    }
    const rms = samples.length ? Math.sqrt(sum / samples.length) : 0;
    return { average: decibels(rms * gain), peak: decibels(peak * gain) };
  });
}
