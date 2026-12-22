import { CMTimeFlags, secondsOfTime } from "../core-media-time";
import { infinitySign, isNumeric, isValid } from "./arithmetic";
import type { TimeRange } from "./ranges";
import type { Time } from "./rational";

const DECIMALS = 3;

export function describeTime(time: Time): string {
  if (!isValid(time)) return "{INVALID}";
  const sign = infinitySign(time);
  if (sign) return sign > 0 ? "{+INFINITY}" : "{-INFINITY}";
  if (!isNumeric(time)) return "{INDEFINITE}";
  const rounded = time.flags & CMTimeFlags.HasBeenRounded ? ", rounded" : "";
  return `{${time.value}/${time.timescale} = ${secondsOfTime(time).toFixed(DECIMALS)}${rounded}}`;
}
export const describeRange = ({ start, duration }: TimeRange): string =>
  `{${describeTime(start)}, ${describeTime(duration)}}`;
