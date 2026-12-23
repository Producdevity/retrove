import { codewords, isCorrectionLevel, versionFor } from "./codewords";
import { MASKS, Modules } from "./modules";
import { penaltyOf } from "./penalty";

/**
 * The rows of the smallest QR code for a message, true for dark modules; undefined when the
 * message is too long or the correction level is not L, M, Q or H.
 */
export function qrModules(
  message: Uint8Array,
  level: string,
): readonly (readonly boolean[])[] | undefined {
  if (!isCorrectionLevel(level)) return undefined;
  const version = versionFor(message.length, level);
  if (!version) return undefined;
  const modules = new Modules(version);
  modules.drawData(codewords(message, version, level));
  let best = 0,
    least = Infinity;
  const apply = (mask: number) => {
    modules.toggleMask(mask);
    modules.drawFormat(level, mask);
  };
  MASKS.forEach((_, mask) => {
    apply(mask);
    const penalty = penaltyOf(modules.rows);
    if (penalty < least) [best, least] = [mask, penalty];
    modules.toggleMask(mask);
  });
  apply(best);
  return modules.rows;
}
