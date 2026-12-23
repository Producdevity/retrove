/**
 * How reclaiming spreads its work; a tester sets it with `retrove.codeReclaimTuning`. By default it
 * is spread over frames; `once` does each step at once when the budget is passed, as before.
 */
export interface ReclaimTuning {
  /** Milliseconds of arming and dropping in any 16 ms; 0 does each step at once. */
  readonly frameMs: number;
  /** Rounds of arming that leave out a module put back in them; 0 arms every module each round. */
  readonly skipRounds: number;
  /** Share of the budget installed since the last round that starts the next round of arming. */
  readonly watch: number;
  /** Share of the budget live code passes before dropping starts. */
  readonly dropAt: number;
  /** Share of the budget dropping goes down to. */
  readonly keep: number;
  /**
   * Below the budget, only modules armed this long ago and not run since are dropped; 0 drops the
   * modules used least recently, whatever they are. Past the budget, those are dropped regardless.
   */
  readonly idleMs: number;
  /** Parts of the setting that were not used, so the report shows a mistyped setting. */
  readonly ignored: readonly string[];
}
type Field = Exclude<keyof ReclaimTuning, "ignored">;

/** Every step at once, when the budget is passed. */
export const ONCE_RECLAIM_TUNING: ReclaimTuning = {
  frameMs: 0,
  skipRounds: 0,
  watch: 0.25,
  dropAt: 1,
  keep: 0.75,
  idleMs: 0,
  ignored: [],
};
/**
 * Steps of at most 2 ms a frame; from 95% of the budget, drops modules unused for a second since
 * they were armed; leaves out of arming the modules in use.
 */
export const SPREAD_RECLAIM_TUNING: ReclaimTuning = {
  ...ONCE_RECLAIM_TUNING,
  frameMs: 2,
  skipRounds: 2,
  dropAt: 0.95,
  idleMs: 1000,
};
export const DEFAULT_RECLAIM_TUNING = SPREAD_RECLAIM_TUNING;
const PRESETS: ReadonlyMap<string, ReclaimTuning> = new Map([
  ["once", ONCE_RECLAIM_TUNING],
  ["spread", SPREAD_RECLAIM_TUNING],
]);
const FIELDS: readonly Field[] = ["frameMs", "skipRounds", "watch", "dropAt", "keep", "idleMs"];
const isField = (name: string): name is Field => FIELDS.some((field) => field === name);
const MAX_FRAME_MS = 16;
const MAX_SKIP_ROUNDS = 64;
const MAX_IDLE_MS = 60_000;
/** A name and a value. */
const PAIR = 2;

function valid(field: Field, value: number): boolean {
  if (!Number.isFinite(value)) return false;
  switch (field) {
    case "frameMs":
      return value >= 0 && value <= MAX_FRAME_MS;
    case "skipRounds":
      return Number.isInteger(value) && value >= 0 && value <= MAX_SKIP_ROUNDS;
    case "idleMs":
      return value >= 0 && value <= MAX_IDLE_MS;
    default:
      return value > 0 && value <= 1;
  }
}
/** The field and value of `name=value`, if it names a field with a valid value. */
function fieldOf(pair: string): [Field, number] | undefined {
  const pieces = pair.split("=").map((piece) => piece.trim()),
    [name = "", value = ""] = pieces,
    number = Number(value);
  return pieces.length === PAIR && isField(name) && value && valid(name, number)
    ? [name, number]
    : undefined;
}

/**
 * Reads a preset (`spread`, the default, or `once`) and `name=value` pairs that change it,
 * separated by commas, such as `once` or `frameMs=1,skipRounds=0`. `keep` must stay below
 * `dropAt`; otherwise it keeps the default ratio.
 */
export function parseReclaimTuning(text: string | null | undefined): ReclaimTuning {
  const parts = (text ?? "").split(",").map((part) => part.trim()),
    preset = parts.map((part) => PRESETS.get(part)).find((tuning) => tuning !== undefined),
    values: Record<Field, number> = { ...(preset ?? DEFAULT_RECLAIM_TUNING) },
    ignored: string[] = [];
  for (const pair of parts) {
    if (!pair || PRESETS.has(pair)) continue;
    const field = fieldOf(pair);
    if (field) values[field[0]] = field[1];
    else ignored.push(pair);
  }
  if (values.keep >= values.dropAt) {
    ignored.push(`keep=${values.keep}`);
    values.keep = (values.dropAt * DEFAULT_RECLAIM_TUNING.keep) / DEFAULT_RECLAIM_TUNING.dropAt;
  }
  return { ...values, ignored };
}

/** The tuning as the setting would spell it, with what was ignored. */
export function describeReclaimTuning(tuning: ReclaimTuning): string {
  const used = FIELDS.map((field) => `${field}=${tuning[field]}`).join(",");
  return tuning.ignored.length ? `${used}; ignored ${tuning.ignored.join(",")}` : used;
}
