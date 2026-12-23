import { box, fixed, halves, words } from "./boxes";

/** Bytes that begin every sample description: six that are zero, and the data reference. */
const START = halves(0, 0, 0, 1);
export const SAMPLE_BITS = 16;

interface SoundShape {
  readonly rate: number;
  readonly channels: number;
}
/** A sound sample description. */
export const soundEntry = (
  name: string,
  { rate, channels }: SoundShape,
  ...boxes: readonly Uint8Array[]
): Uint8Array =>
  box(name, START, words(0, 0), halves(channels, SAMPLE_BITS, 0, 0), words(fixed(rate)), ...boxes);
/** Little-endian 16-bit samples, as QuickTime files hold them. */
export const pcmEntry = (shape: SoundShape): Uint8Array => soundEntry("sowt", shape);
