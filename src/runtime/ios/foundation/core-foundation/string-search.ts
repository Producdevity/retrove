/** CFStringCompareFlags that change how text is located. */
export const SearchFlag = {
  CaseInsensitive: 1,
  Backwards: 4,
  Anchored: 8,
  DiacriticInsensitive: 128,
} as const;
const COMBINING_MARKS = /\p{M}/gu;

function fold(value: string, options: number): string {
  let result = value;
  if (options & SearchFlag.DiacriticInsensitive)
    result = result.normalize("NFD").replace(COMBINING_MARKS, "");
  return options & SearchFlag.CaseInsensitive ? result.toLowerCase() : result;
}

/** Where `needle` occurs in the `start`..`end` slice of `value` as a [location, length] pair. */
export function findText(
  value: string,
  needle: string,
  start: number,
  end: number,
  options: number,
): [number, number] | undefined {
  const target = fold(needle, options);
  if (!target) return undefined;
  const backwards = Boolean(options & SearchFlag.Backwards);
  const anchored = Boolean(options & SearchFlag.Anchored);
  const last = end - needle.length;
  if (last < start) return undefined;
  const candidates = anchored ? [backwards ? last : start] : [];
  if (!anchored)
    for (let at = start; at <= last; at++) candidates.push(backwards ? last - (at - start) : at);
  const hit = candidates.find(
    (at) => fold(value.slice(at, at + needle.length), options) === target,
  );
  return hit === undefined ? undefined : [hit, needle.length];
}

/** Every non-overlapping occurrence, scanning forward. */
export function findAll(
  value: string,
  needle: string,
  start: number,
  end: number,
  options: number,
): [number, number][] {
  const found: [number, number][] = [];
  let from = start;
  const forward = options & ~SearchFlag.Backwards & ~SearchFlag.Anchored;
  for (;;) {
    const match = findText(value, needle, from, end, forward);
    if (!match) return found;
    found.push(match);
    from = match[0] + match[1];
  }
}
