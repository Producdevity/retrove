import type { ParagraphLayout, TabStop } from "./layout";
import { TextAlignment } from "../text-layout";

/** iOS puts the default stops 28 points apart. */
export const DEFAULT_TAB_INTERVAL = 28;
const HALF = 0.5;

/** The first stop past `position`. */
export function nextTabStop(
  paragraph: Pick<ParagraphLayout, "tabs" | "tabInterval"> | undefined,
  position: number,
): TabStop {
  const own = paragraph?.tabs?.find((stop) => stop.location > position);
  if (own) return own;
  const interval = paragraph?.tabInterval || DEFAULT_TAB_INTERVAL;
  return {
    location: (Math.floor(position / interval) + 1) * interval,
    alignment: TextAlignment.Left,
  };
}
/** How much of the text after a tab goes to the left of its stop. */
export function tabShare({ alignment }: TabStop): number {
  if (alignment === TextAlignment.Right) return 1;
  return alignment === TextAlignment.Center ? HALF : 0;
}
