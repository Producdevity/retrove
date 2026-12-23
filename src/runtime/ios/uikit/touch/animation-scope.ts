import type { installAnimationGroups } from "../animation/groups";

const CURVES = ["ease-in-out", "ease-in", "ease-out", "linear"] as const;
const CURVE_SHIFT = 16;
const CURVE_MASK = 3;

export async function withAnimation<T>(
  groups: ReturnType<typeof installAnimationGroups>,
  seconds: number,
  delay: number,
  options: number,
  changes: () => Promise<T>,
): Promise<T> {
  const timing = {
    duration: Math.max(0, seconds),
    delay: Math.max(0, delay),
    curve: CURVES[(options >>> CURVE_SHIFT) & CURVE_MASK] ?? CURVES[0],
    start: performance.now(),
  };
  return groups.within(timing, changes);
}
