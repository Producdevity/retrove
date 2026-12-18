/** UIAccessibilityTraits, a 64 bit mask. */
export const AccessibilityTrait = {
  None: 0n,
  Button: 1n,
  Link: 2n,
  Image: 4n,
  Selected: 8n,
  PlaysSound: 16n,
  KeyboardKey: 32n,
  StaticText: 64n,
  SummaryElement: 128n,
  NotEnabled: 256n,
  UpdatesFrequently: 512n,
  SearchField: 1024n,
  StartsMediaSession: 2048n,
  Adjustable: 4096n,
  AllowsDirectInteraction: 8192n,
  CausesPageTurn: 16384n,
  Header: 65536n,
} as const;

/** The exported UIAccessibilityTrait constants by symbol. */
export const ACCESSIBILITY_TRAIT_SYMBOLS: ReadonlyMap<string, bigint> = new Map(
  Object.entries(AccessibilityTrait).map(([name, value]) => [
    `_UIAccessibilityTrait${name}`,
    value,
  ]),
);

const WORD_BITS = 32n;
/** Joins the two words an ARM guest passes or returns for a 64 bit value. */
export const splitTraits = (low: number, high: number): bigint =>
  (BigInt(high >>> 0) << WORD_BITS) | BigInt(low >>> 0);
